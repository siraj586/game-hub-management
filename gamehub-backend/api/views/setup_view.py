from decimal import Decimal
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from rest_framework import serializers
from rest_framework.views import APIView
from rest_framework.response import Response
from api.currency import convert_money, get_base_currency, get_currency_settings
from api.models import (
    FeatureFlag,
    ResourceType,
    ResourceUnit,
    InventoryCategory,
    InventoryItem,
    Session,
    AuditLog,
)
from api.models.resource_model import (
    filter_pricing_tiers_for_category,
    infer_device_category,
    normalize_device_category,
    normalize_device_color,
    normalize_pricing_tiers,
)
from .permissions_view import IsOwner


class BulkSetupView(APIView):
    permission_classes = [IsOwner]

    @transaction.atomic
    def post(self, request):
        feature_flags = request.data.get("feature_flags", [])
        resource_types = request.data.get("resource_types", [])
        resource_units = request.data.get("resource_units", [])
        inventory_categories = request.data.get("inventory_categories", [])
        inventory_items = request.data.get("inventory_items", [])

        # ─── Feature Flags ───────────────────────────────────────────────────
        incoming_flag_keys = {item["key"] for item in feature_flags}
        FeatureFlag.objects.exclude(
            key__in=("backup_sync_folder", "auto_backup_schedule")
        ).delete()
        for item in feature_flags:
            FeatureFlag.objects.update_or_create(
                key=item["key"],
                defaults={
                    "enabled": item.get("enabled", True),
                    "config": item.get("config", {}),
                },
            )
        _ = incoming_flag_keys

        # ─── Resource Types ───────────────────────────────────────────────────
        type_map = {}
        for item in resource_types:
            existing_type = ResourceType.objects.filter(code=item["code"]).first()
            old_p = Decimal(str(existing_type.base_price)) if existing_type else None
            old_tiers = existing_type.get_pricing_tiers() if existing_type else []
            metadata = dict(item.get("metadata") or {})
            if "pricing_tiers" in item or "pricing_tiers" in metadata:
                raw_tiers = (
                    item["pricing_tiers"]
                    if "pricing_tiers" in item
                    else metadata.get("pricing_tiers")
                )
                try:
                    metadata["pricing_tiers"] = normalize_pricing_tiers(raw_tiers)
                except DjangoValidationError as exc:
                    raise serializers.ValidationError({"resource_types": exc.message})
            elif existing_type and "pricing_tiers" in (existing_type.metadata or {}):
                metadata["pricing_tiers"] = existing_type.get_pricing_tiers()

            if "color" in item or "color" in metadata:
                raw_color = item["color"] if "color" in item else metadata.get("color")
                try:
                    normalized_color = normalize_device_color(raw_color)
                except DjangoValidationError as exc:
                    raise serializers.ValidationError({"resource_types": exc.message})
                if normalized_color:
                    metadata["color"] = normalized_color
                else:
                    metadata.pop("color", None)
            elif existing_type and existing_type.get_color():
                metadata["color"] = existing_type.get_color()

            if "category" in item or "category" in metadata:
                raw_cat = item["category"] if "category" in item else metadata.get("category")
                try:
                    normalized_cat = normalize_device_category(raw_cat)
                except DjangoValidationError as exc:
                    raise serializers.ValidationError({"resource_types": exc.message})
                if normalized_cat:
                    metadata["category"] = normalized_cat
                else:
                    metadata.pop("category", None)
            elif existing_type and (existing_type.metadata or {}).get("category"):
                metadata["category"] = existing_type.get_category()

            resolved_category = metadata.get("category") or infer_device_category(
                item["code"], item.get("name", item["code"])
            )
            if "pricing_tiers" in metadata:
                metadata["pricing_tiers"] = filter_pricing_tiers_for_category(
                    metadata["pricing_tiers"], resolved_category
                )

            obj, created = ResourceType.objects.update_or_create(
                code=item["code"],
                defaults={
                    "name": item.get("name", item["code"]),
                    "prefix": item.get("prefix", item["code"][:3].upper()),
                    "pricing_strategy": item.get(
                        "pricing_strategy", ResourceType.PRICING_HOURLY
                    ),
                    "base_price": item.get("base_price", 0),
                    "metadata": metadata,
                    "is_active": item.get("is_active", True),
                },
            )
            if not created and "base_price" in item:
                new_p = Decimal(str(item["base_price"]))
                if old_p != new_p:
                    AuditLog.objects.create(
                        user=request.user,
                        action_type=AuditLog.ACTION_UPDATE,
                        resource_type="Device Pricing",
                        resource_name=obj.name,
                        description=f"System update: Base price changed from {old_p} to {new_p}",
                        metadata={
                            "resource_type_id": obj.id,
                            "old_price": str(old_p),
                            "new_price": str(new_p),
                            "source": "bulk_setup",
                        },
                    )
            new_tiers = obj.get_pricing_tiers()
            if not created and old_tiers != new_tiers:
                AuditLog.objects.create(
                    user=request.user,
                    action_type=AuditLog.ACTION_UPDATE,
                    resource_type="Device Pricing",
                    resource_name=obj.name,
                    description="System update: Updated pricing tiers.",
                    metadata={
                        "resource_type_id": obj.id,
                        "old_tiers": old_tiers,
                        "new_tiers": new_tiers,
                        "source": "bulk_setup",
                    },
                )
            type_map[obj.code] = obj

        incoming_type_codes = [item["code"] for item in resource_types]
        ResourceType.objects.exclude(code__in=incoming_type_codes).update(is_active=False)

        # ─── Resource Units ───────────────────────────────────────────────────
        seen_unit_codes = set()
        for item in resource_units:
            code = str(item.get("code") or "").strip()
            if not code:
                raise serializers.ValidationError({"resource_units": "Every station must have a code."})
            if code in seen_unit_codes:
                raise serializers.ValidationError(
                    {"resource_units": f"Duplicate station code '{code}'. Make sure each device type uses a unique prefix."}
                )
            seen_unit_codes.add(code)

        incoming_unit_codes = [str(item["code"]).strip() for item in resource_units]
        units_to_deactivate = ResourceUnit.objects.exclude(code__in=incoming_unit_codes).filter(is_active=True)
        active_blocking = list(
            Session.objects.filter(resource_unit__in=units_to_deactivate, end_time__isnull=True)
            .values_list("resource_unit__code", flat=True)
            .distinct()
        )
        if active_blocking:
            raise serializers.ValidationError(
                {
                    "resource_units": (
                        f"Cannot remove stations with active running sessions: {', '.join(active_blocking)}. "
                        "End those sessions first."
                    )
                }
            )

        for item in resource_units:
            resource_type = type_map[item["resource_type_code"]]
            code = str(item["code"]).strip()
            existing_unit = ResourceUnit.objects.filter(code=code).first()
            ResourceUnit.objects.update_or_create(
                code=code,
                defaults={
                    "resource_type": resource_type,
                    "display_name": item.get("display_name", ""),
                    "status": item.get(
                        "status",
                        existing_unit.status if existing_unit else ResourceUnit.STATUS_ACTIVE,
                    ),
                    "metadata": item.get("metadata", {}),
                    "is_active": item.get("is_active", True),
                }
            )

        ResourceUnit.objects.exclude(code__in=incoming_unit_codes).update(is_active=False)

        # ─── Inventory ────────────────────────────────────────────────────────
        sync_inventory = request.data.get("sync_inventory", True)
        if sync_inventory and (inventory_categories or inventory_items):
            category_map = {}
            for item in inventory_categories:
                category, _ = InventoryCategory.objects.update_or_create(
                    code=item["code"],
                    defaults={"name": item["name"]}
                )
                category_map[category.code] = category

            incoming_item_names = [item["name"] for item in inventory_items]
            currency_settings = get_currency_settings()
            base_currency = get_base_currency(currency_settings)
            for item in inventory_items:
                cat_code = item.get("category_code") or "CAFE"
                category = category_map.get(cat_code)
                if not category:
                    category = InventoryCategory.objects.filter(code=cat_code).first()
                    if not category:
                        category, _ = InventoryCategory.objects.get_or_create(
                            code=cat_code,
                            defaults={"name": cat_code.replace("_", " ").title()},
                        )
                    category_map[category.code] = category
                existing_item = InventoryItem.objects.filter(
                    category=category, name=item["name"]
                ).first()
                old_p = Decimal(str(existing_item.sale_price)) if existing_item else None
                sale_currency = (item.get("sale_price_currency") or base_currency).strip().upper()
                cost_currency = (item.get("cost_price_currency") or base_currency).strip().upper()
                try:
                    sale_price_base = convert_money(
                        item.get("sale_price", 0),
                        sale_currency,
                        base_currency,
                        settings=currency_settings,
                    )
                    cost_price_base = convert_money(
                        item.get("cost_price", 0),
                        cost_currency,
                        base_currency,
                        settings=currency_settings,
                    )
                except DjangoValidationError as exc:
                    raise serializers.ValidationError({"inventory_items": exc.message})

                obj, created = InventoryItem.objects.update_or_create(
                    category=category,
                    name=item["name"],
                    defaults={
                        "sku": item.get("sku", ""),
                        "sale_price": sale_price_base,
                        "cost_price": cost_price_base,
                        "original_price_currency": sale_currency,
                        "original_price_amount": item.get("sale_price", 0),
                        "original_cost_currency": cost_currency,
                        "original_cost_amount": item.get("cost_price", 0),
                        "quantity_in_stock": item.get("quantity_in_stock", 0),
                        "minimum_stock_level": item.get("minimum_stock_level", 0),
                        "track_stock": bool(item.get("track_stock", True)),
                        "is_active": item.get("is_active", True),
                        "metadata": item.get("metadata", {}),
                    }
                )
                if not created and "sale_price" in item:
                    new_p = Decimal(str(item["sale_price"]))
                    if old_p != new_p:
                        AuditLog.objects.create(
                            user=request.user,
                            action_type=AuditLog.ACTION_UPDATE,
                            resource_type="Inventory Pricing",
                            resource_name=obj.name,
                            description=f"System update: Price changed from {old_p} to {new_p}",
                            metadata={
                                "inventory_item_id": obj.id,
                                "old_price": str(old_p),
                                "new_price": str(new_p),
                                "source": "bulk_setup",
                            },
                        )

            InventoryItem.objects.filter(category__in=category_map.values()).exclude(
                name__in=incoming_item_names
            ).update(is_active=False)

        return Response({"message": "Bulk setup synced successfully"})
