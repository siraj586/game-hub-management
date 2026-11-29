from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from api.models import ResourceType, ResourceUnit
from api.models.resource_model import normalize_device_color, normalize_pricing_tiers


class ResourceTypeSerializer(serializers.ModelSerializer):
    pricing_tiers = serializers.ListField(
        child=serializers.DictField(), required=False
    )
    color = serializers.CharField(required=False, allow_blank=True, allow_null=True)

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

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["pricing_tiers"] = instance.get_pricing_tiers()
        data["color"] = instance.get_color()
        return data

    def create(self, validated_data):
        tiers = validated_data.pop("pricing_tiers", None)
        color = validated_data.pop("color", None)
        if tiers is not None or color is not None:
            meta = dict(validated_data.get("metadata") or {})
            if tiers is not None:
                meta["pricing_tiers"] = tiers
            if color is not None:
                if color:
                    meta["color"] = color
                else:
                    meta.pop("color", None)
            validated_data["metadata"] = meta
        return super().create(validated_data)

    def update(self, instance, validated_data):
        tiers = validated_data.pop("pricing_tiers", None)
        color = validated_data.pop("color", None)
        if tiers is not None or color is not None:
            meta = dict(validated_data.get("metadata", instance.metadata) or {})
            if tiers is not None:
                meta["pricing_tiers"] = tiers
            if color is not None:
                if color:
                    meta["color"] = color
                else:
                    meta.pop("color", None)
            validated_data["metadata"] = meta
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
