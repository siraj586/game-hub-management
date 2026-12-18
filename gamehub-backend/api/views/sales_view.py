from decimal import Decimal, InvalidOperation

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils.dateparse import parse_date
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from api.business_day import business_today, day_bounds

from api.currency import (
    amount_in_payment_currency,
    convert_money,
    frozen_rate_for_currency,
    get_base_currency,
    round_money,
)
from api.models import AuditLog, InventoryItem, Sale, SaleItem
from api.pagination import StandardResultsSetPagination
from api.serializers import SaleSerializer
from .permissions_view import (
    CanCreateStandaloneSale,
    CanRefundSale,
    CanViewSales,
    IsOwner,
    PermissionByActionMixin,
    has_staff_permission,
)


class SaleViewSet(PermissionByActionMixin, viewsets.ModelViewSet):
    serializer_class = SaleSerializer
    permission_classes = [CanCreateStandaloneSale]
    queryset = Sale.objects.all()
    pagination_class = StandardResultsSetPagination
    permission_action_map = {
        "list": [CanViewSales],
        "retrieve": [CanViewSales],
        "create": [CanCreateStandaloneSale],
        "update": [IsOwner],
        "partial_update": [IsOwner],
        "destroy": [IsOwner],
        "refund": [CanRefundSale],
    }

    def get_queryset(self):
        # Refund rows are shown inside the sale they belong to, never on their own.
        queryset = (
            Sale.objects.filter(refund_of__isnull=True)
            .select_related("user")
            .prefetch_related(
                "items__inventory_item",
                "items__refund_lines",
                "refunds__user",
                "refunds__items__inventory_item",
                "refunds__items__refund_lines",
            )
        )
        if self.action == "list":
            raw_date = (self.request.query_params.get("date") or "").strip()
            if raw_date:
                day = business_today() if raw_date == "today" else parse_date(raw_date)
                if not day:
                    raise serializers.ValidationError({"date": "Use YYYY-MM-DD or 'today'."})
                start, end = day_bounds(day)
                queryset = queryset.filter(timestamp__gte=start, timestamp__lt=end)
        return queryset

    def _parse_quantity(self, value, item_name):
        try:
            quantity = int(value)
        except (TypeError, ValueError):
            raise serializers.ValidationError(
                {"items": f"Quantity for {item_name} must be a whole number."}
            )
        if quantity <= 0:
            raise serializers.ValidationError(
                {"items": f"Quantity for {item_name} must be greater than zero."}
            )
        return quantity

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        items_data = request.data.get("items", [])

        if not items_data:
            raise serializers.ValidationError({"items": "At least one item is required."})

        # Phase 1: payment_currency is required — reject before touching the DB
        payment_currency = request.data.get("paymentCurrency")
        if not payment_currency or not str(payment_currency).strip():
            raise serializers.ValidationError(
                {"paymentCurrency": "Payment currency is required."}
            )
        payment_currency = str(payment_currency).strip().upper()

        from api.models.core_model import CurrencySettings
        settings = CurrencySettings.get_solo()
        base_currency = get_base_currency(settings)
        # Phase 2: always freeze a rate — never NULL; 1 for base currency, configured rate for comparison
        exchange_rate = frozen_rate_for_currency(payment_currency, settings)

        total_price = Decimal("0.00")
        total_cost = Decimal("0.00")
        audit_items = []

        sale = Sale.objects.create(
            user=request.user,
            payment_currency=payment_currency,
            paid_amount=Decimal("0.00"),  # updated after items are totalled
            exchange_rate=exchange_rate,
        )

        for item in items_data:
            item_id = item.get("id")
            note = str(item.get("note") or "").strip()[:200]
            is_custom = bool(item.get("isCustom")) or item_id in (None, "")

            if is_custom:
                if not has_staff_permission(request.user, "can_add_custom_item"):
                    raise PermissionDenied(
                        "You do not have permission to sell custom-priced items."
                    )
                custom_name = str(item.get("name") or "").strip()
                if not custom_name:
                    raise serializers.ValidationError(
                        {"items": "Custom item name is required."}
                    )
                quantity = self._parse_quantity(item.get("quantity", 1), custom_name)
                raw_price = item.get("price")
                if raw_price in (None, ""):
                    raise serializers.ValidationError(
                        {"items": f"Price is required for {custom_name}."}
                    )
                try:
                    unit_price = Decimal(str(raw_price))
                except (InvalidOperation, ValueError):
                    raise serializers.ValidationError(
                        {"items": f"Price for {custom_name} must be a valid amount."}
                    )
                if unit_price < 0:
                    raise serializers.ValidationError(
                        {"items": f"Price for {custom_name} cannot be negative."}
                    )
                raw_cost = item.get("costPrice", item.get("cost_price", 0))
                if raw_cost in (None, ""):
                    unit_cost = Decimal("0.00")
                else:
                    try:
                        unit_cost = Decimal(str(raw_cost))
                    except (InvalidOperation, ValueError):
                        raise serializers.ValidationError(
                            {"items": f"Cost for {custom_name} must be a valid amount."}
                        )
                    if unit_cost < 0:
                        raise serializers.ValidationError(
                            {"items": f"Cost for {custom_name} cannot be negative."}
                        )
                item_currency = (item.get("priceCurrency") or base_currency).strip().upper()
                if item_currency != base_currency:
                    try:
                        unit_price = convert_money(unit_price, item_currency, base_currency, settings=settings)
                        unit_cost = convert_money(unit_cost, item_currency, base_currency, settings=settings)
                    except DjangoValidationError as exc:
                        raise serializers.ValidationError({"items": exc.message})

                item_price = unit_price * quantity
                item_cost = unit_cost * quantity
                sale_item = SaleItem.objects.create(
                    sale=sale,
                    inventory_item=None,
                    item_name=custom_name,
                    quantity=quantity,
                    unit_price=unit_price,
                    unit_cost=unit_cost,
                    total_price=item_price,
                    is_made_to_order=(unit_cost == Decimal("0.00")),
                    note=note,
                )
                audit_items.append(
                    {
                        "inventory_item_id": None,
                        "sale_item_id": sale_item.id,
                        "name": custom_name,
                        "is_custom": True,
                        "note": note,
                        "quantity": quantity,
                        "unit_price": str(unit_price),
                        "unit_cost": str(unit_cost),
                        "stock_after": None,
                    }
                )
                total_price += item_price
                total_cost += item_cost
                continue

            try:
                inventory_item = InventoryItem.objects.select_for_update().get(
                    id=item_id, is_active=True
                )
            except InventoryItem.DoesNotExist:
                raise serializers.ValidationError(
                    {"items": f"Inventory item with ID {item_id} does not exist."}
                )

            quantity = self._parse_quantity(
                item.get("quantity", 1), inventory_item.name
            )

            if inventory_item.track_stock:
                if inventory_item.quantity_in_stock < quantity:
                    raise serializers.ValidationError(
                        {
                            "items": (
                                f"Insufficient stock for {inventory_item.name} "
                                f"(Available: {inventory_item.quantity_in_stock}, "
                                f"Requested: {quantity})"
                            )
                        }
                    )

                inventory_item.quantity_in_stock -= quantity
                inventory_item.save(update_fields=["quantity_in_stock"])

            unit_cost_val = inventory_item.cost_price if inventory_item.track_stock else Decimal("0.00")
            item_price = inventory_item.sale_price * quantity
            item_cost = unit_cost_val * quantity

            sale_item = SaleItem.objects.create(
                sale=sale,
                inventory_item=inventory_item,
                item_name=inventory_item.name,
                quantity=quantity,
                unit_price=inventory_item.sale_price,
                unit_cost=unit_cost_val,
                total_price=item_price,
                is_made_to_order=(not inventory_item.track_stock),
                note=note,
            )
            audit_items.append(
                {
                    "inventory_item_id": inventory_item.id,
                    "sale_item_id": sale_item.id,
                    "name": inventory_item.name,
                    "is_custom": False,
                    "note": note,
                    "track_stock": inventory_item.track_stock,
                    "quantity": quantity,
                    "unit_price": str(inventory_item.sale_price),
                    "stock_after": (
                        inventory_item.quantity_in_stock
                        if inventory_item.track_stock
                        else None
                    ),
                }
            )
            total_price += item_price
            total_cost += item_cost

        sale.total_price = max(Decimal("0.00"), total_price)
        sale.total_cost = max(Decimal("0.00"), total_cost)
        # Phase 6: server computes paid_amount from frozen rate — never trust client value
        sale.paid_amount = amount_in_payment_currency(
            sale.total_price, payment_currency, exchange_rate, settings
        )
        sale.save(update_fields=["total_price", "total_cost", "paid_amount"])

        # Build human-readable sold items text, e.g. "2x Coffee and 1x Water" or "Coffee"
        def _natural_join(parts):
            if not parts:
                return ""
            if len(parts) == 1:
                return parts[0]
            if len(parts) == 2:
                return f"{parts[0]} and {parts[1]}"
            return f"{', '.join(parts[:-1])} and {parts[-1]}"

        parts = []
        for it in audit_items:
            try:
                q = int(it.get("quantity", 1))
            except Exception:
                q = 1
            name = it.get("name") or it.get("item_name") or "item"
            if q <= 1:
                parts.append(f"{name}")
            else:
                parts.append(f"{q}x {name}")

        sold_items_text = _natural_join(parts)
        description_text = (
            f"{request.user.username} sold {sold_items_text}" if sold_items_text else "Created standalone POS sale."
        )

        AuditLog.objects.create(
            user=request.user,
            action_type=AuditLog.ACTION_CREATE,
            resource_type="Standalone Sale",
            resource_name=f"Sale #{sale.id}",
            description=description_text,
            metadata={
                "sale_id": sale.id,
                "items": audit_items,
                "total_price": str(sale.total_price),
                "total_cost": str(sale.total_cost),
            },
        )

        serializer = self.get_serializer(sale)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        return Response(
            {"error": "Edit sales by cancelling the sale and creating a corrected one."},
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    def partial_update(self, request, *args, **kwargs):
        return self.update(request, *args, **kwargs)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def refund(self, request, pk=None):
        """Give back some or all items of a sale.

        Body: {"items": [{"saleItemId": 1, "quantity": 1, "restock": true}], "reason": ""}
        The refund is recorded today as a negative sale linked to the original.
        """
        sale = self.get_object()
        # Lock the sale so two refunds at once cannot return the same item twice.
        Sale.objects.select_for_update().filter(pk=sale.pk).first()
        lines = {line.id: line for line in sale.items.select_related("inventory_item")}
        already = {line_id: 0 for line_id in lines}
        for refund_line in SaleItem.objects.filter(refunded_item__sale=sale):
            already[refund_line.refunded_item_id] += refund_line.quantity

        requested = request.data.get("items") or []
        if not isinstance(requested, list) or not requested:
            raise serializers.ValidationError({"items": "Choose at least one item to refund."})
        reason = str(request.data.get("reason") or "").strip()[:200]

        plan = []
        seen = set()
        for entry in requested:
            try:
                line_id = int(entry.get("saleItemId"))
            except (TypeError, ValueError, AttributeError):
                raise serializers.ValidationError({"items": "Each item needs a valid saleItemId."})
            line = lines.get(line_id)
            if line is None:
                raise serializers.ValidationError({"items": f"Item {line_id} is not part of this sale."})
            if line_id in seen:
                raise serializers.ValidationError({"items": f"{line.item_name} is listed twice."})
            seen.add(line_id)
            quantity = self._parse_quantity(entry.get("quantity", 1), line.item_name)
            remaining = line.quantity - already[line_id]
            if quantity > remaining:
                raise serializers.ValidationError(
                    {"items": f"Only {remaining} of {line.item_name} can still be refunded."}
                )
            can_restock = bool(line.inventory_item and line.inventory_item.track_stock)
            restock = can_restock and bool(entry.get("restock", True))
            plan.append((line, quantity, restock))

        refund = Sale.objects.create(
            user=request.user,
            refund_of=sale,
            reason=reason,
            payment_currency=sale.payment_currency,
            exchange_rate=sale.exchange_rate,
            paid_amount=Decimal("0.00"),
        )
        total_price = Decimal("0.00")
        total_cost = Decimal("0.00")
        audit_items = []
        for line, quantity, restock in plan:
            # A returned item that is not restocked is a loss: its cost stays.
            unit_cost = -line.unit_cost if restock else Decimal("0.00")
            SaleItem.objects.create(
                sale=refund,
                inventory_item=line.inventory_item,
                item_name=line.item_name,
                quantity=quantity,
                unit_price=-line.unit_price,
                unit_cost=unit_cost,
                total_price=-line.unit_price * quantity,
                is_made_to_order=line.is_made_to_order,
                refunded_item=line,
                restocked=restock,
            )
            stock_after = None
            if restock:
                item = InventoryItem.objects.select_for_update().get(id=line.inventory_item_id)
                item.quantity_in_stock += quantity
                item.save(update_fields=["quantity_in_stock"])
                stock_after = item.quantity_in_stock
            total_price -= line.unit_price * quantity
            total_cost += unit_cost * quantity
            already[line.id] += quantity
            audit_items.append(
                {
                    "sale_item_id": line.id,
                    "name": line.item_name,
                    "quantity": quantity,
                    "restocked": restock,
                    "stock_after": stock_after,
                }
            )

        refunded_before = sum(
            (r.paid_amount for r in sale.refunds.exclude(pk=refund.pk)), Decimal("0.00")
        )
        if all(already[line_id] >= line.quantity for line_id, line in lines.items()):
            # Last refund hands back exactly what is left, so nothing is lost to rounding.
            paid = -(sale.paid_amount + refunded_before)
        elif sale.total_price > 0:
            paid = -round_money(sale.paid_amount * (-total_price) / sale.total_price)
        else:
            paid = Decimal("0.00")
        refund.total_price = total_price
        refund.total_cost = total_cost
        refund.paid_amount = paid
        refund.save(update_fields=["total_price", "total_cost", "paid_amount"])

        summary = ", ".join(
            f"{qty}x {line.item_name}" if qty > 1 else line.item_name for line, qty, _ in plan
        )
        AuditLog.objects.create(
            user=request.user,
            action_type=AuditLog.ACTION_UPDATE,
            resource_type="Standalone Sale",
            resource_name=f"Sale #{sale.id}",
            description=(
                f"{request.user.username} refunded {summary} "
                f"({-paid} {sale.payment_currency})."
            ),
            metadata={
                "sale_id": sale.id,
                "refund_id": refund.id,
                "items": audit_items,
                "refunded_paid_amount": str(-paid),
                "payment_currency": sale.payment_currency,
                "reason": reason,
            },
        )
        return Response(self.get_serializer(self.get_queryset().get(pk=sale.pk)).data)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        sale = self.get_object()
        if sale.refunds.exists():
            return Response(
                {"error": "This sale has refunds and can no longer be deleted."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        restored_items = []
        for sale_item in sale.items.select_related("inventory_item").all():
            if not sale_item.inventory_item:
                continue
            inventory_item = InventoryItem.objects.select_for_update().get(
                id=sale_item.inventory_item_id
            )
            if not inventory_item.track_stock:
                continue
            inventory_item.quantity_in_stock += sale_item.quantity
            inventory_item.save(update_fields=["quantity_in_stock"])
            restored_items.append(
                {
                    "inventory_item_id": inventory_item.id,
                    "sale_item_id": sale_item.id,
                    "quantity": sale_item.quantity,
                    "stock_after": inventory_item.quantity_in_stock,
                }
            )

        AuditLog.objects.create(
            user=request.user,
            action_type=AuditLog.ACTION_DELETE,
            resource_type="Standalone Sale",
            resource_name=f"Sale #{sale.id}",
            description="Deleted standalone POS sale and restored stock.",
            metadata={
                "sale_id": sale.id,
                "restored_items": restored_items,
                "old_value": {
                    "total_price": str(sale.total_price),
                    "total_cost": str(sale.total_cost),
                },
            },
        )
        sale.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
