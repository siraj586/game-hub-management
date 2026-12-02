from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from api.models import ResourceType, ResourceUnit
from api.models.resource_model import (
    filter_pricing_tiers_for_category,
    infer_device_category,
    normalize_device_category,
    normalize_device_color,
    normalize_pricing_tiers,
)


class ResourceTypeSerializer(serializers.ModelSerializer):
    pricing_tiers = serializers.ListField(
        child=serializers.DictField(), required=False
    )
    color = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    category = serializers.CharField(required=False, allow_blank=True, allow_null=True)

    class Meta:
        model = ResourceType
        fields = [
            "id",
            "name",
            "code",
            "prefix",
            "pricing_strategy",
            "base_price",
            "metadata",
            "pricing_tiers",
            "color",
            "category",
            "is_active",
        ]

    def validate_pricing_tiers(self, value):
        try:
            return normalize_pricing_tiers(value)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.message)

    def validate_color(self, value):
        try:
            return normalize_device_color(value)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.message)

    def validate_category(self, value):
        try:
            return normalize_device_category(value)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.message)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["pricing_tiers"] = instance.get_pricing_tiers()
        data["color"] = instance.get_color()
        data["category"] = instance.get_category()
        return data

    def _apply_meta_fields(self, meta, tiers, color, category, code="", name=""):
        if color is not None:
            if color:
                meta["color"] = color
            else:
                meta.pop("color", None)
        if category is not None:
            if category:
                meta["category"] = category
            else:
                meta.pop("category", None)
        resolved_category = meta.get("category") or infer_device_category(code, name)
        if tiers is not None:
            meta["pricing_tiers"] = filter_pricing_tiers_for_category(tiers, resolved_category)
        elif "pricing_tiers" in meta:
            meta["pricing_tiers"] = filter_pricing_tiers_for_category(meta["pricing_tiers"], resolved_category)
        return meta

    def create(self, validated_data):
        tiers = validated_data.pop("pricing_tiers", None)
        color = validated_data.pop("color", None)
        category = validated_data.pop("category", None)
        if tiers is not None or color is not None or category is not None:
            meta = dict(validated_data.get("metadata") or {})
            validated_data["metadata"] = self._apply_meta_fields(
                meta,
                tiers,
                color,
                category,
                code=validated_data.get("code", ""),
                name=validated_data.get("name", ""),
            )
        return super().create(validated_data)

    def update(self, instance, validated_data):
        tiers = validated_data.pop("pricing_tiers", None)
        color = validated_data.pop("color", None)
        category = validated_data.pop("category", None)
        if tiers is not None or color is not None or category is not None:
            meta = dict(validated_data.get("metadata", instance.metadata) or {})
            validated_data["metadata"] = self._apply_meta_fields(
                meta,
                tiers,
                color,
                category,
                code=validated_data.get("code", instance.code),
                name=validated_data.get("name", instance.name),
            )
        return super().update(instance, validated_data)

class ResourceUnitSerializer(serializers.ModelSerializer):
    resource_type_name = serializers.CharField(
        source="resource_type.name", read_only=True
    )
    is_stopped = serializers.SerializerMethodField()
    status_label = serializers.SerializerMethodField()

    class Meta:
        model = ResourceUnit
        fields = [
            "id",
            "resource_type",
            "resource_type_name",
            "code",
            "display_name",
            "status",
            "is_stopped",
            "status_label",
            "metadata",
            "is_active",
        ]

    def get_is_stopped(self, obj):
        return obj.status != ResourceUnit.STATUS_ACTIVE

    def get_status_label(self, obj):
        return "Working" if obj.status == ResourceUnit.STATUS_ACTIVE else "Stopped"
