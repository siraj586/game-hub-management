from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from api.models import ResourceType, ResourceUnit
from api.models.resource_model import (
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

    def _apply_meta_fields(self, meta, tiers, color, category):
        if tiers is not None:
            meta["pricing_tiers"] = tiers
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
        return meta

    def create(self, validated_data):
        tiers = validated_data.pop("pricing_tiers", None)
        color = validated_data.pop("color", None)
        category = validated_data.pop("category", None)
        if tiers is not None or color is not None or category is not None:
            meta = dict(validated_data.get("metadata") or {})
            validated_data["metadata"] = self._apply_meta_fields(meta, tiers, color, category)
        return super().create(validated_data)

    def update(self, instance, validated_data):
        tiers = validated_data.pop("pricing_tiers", None)
        color = validated_data.pop("color", None)
        category = validated_data.pop("category", None)
        if tiers is not None or color is not None or category is not None:
            meta = dict(validated_data.get("metadata", instance.metadata) or {})
            validated_data["metadata"] = self._apply_meta_fields(meta, tiers, color, category)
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
