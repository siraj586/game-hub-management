from rest_framework import serializers
from api.currency import convert_money, round_money
from api.models import (
    CurrencySettings,
    FeatureFlag,
    MonthlyExpense,
    MonthlyExpenseSettings,
    Sale,
    Session,
)


class FeatureFlagSerializer(serializers.ModelSerializer):
    class Meta:
        model = FeatureFlag
        fields = "__all__"


class CurrencySettingsSerializer(serializers.ModelSerializer):
    base_currency_code = serializers.ChoiceField(
        choices=CurrencySettings.BASE_CURRENCY_CHOICES,
        required=False,
    )
    comparison_currency_code = serializers.SerializerMethodField()
    can_change_base_currency = serializers.SerializerMethodField()

    class Meta:
        model = CurrencySettings
        fields = [
            "id",
            "base_currency_code",
            "comparison_currency_code",
            "can_change_base_currency",
            "local_currency_enabled",
            "local_currency_code",
            "local_currency_name",
            "local_units_per_usd",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "comparison_currency_code",
            "can_change_base_currency",
            "updated_at",
        ]

    def get_comparison_currency_code(self, obj):
        return obj.comparison_currency_code

    def get_can_change_base_currency(self, obj):
        return not (Session.objects.exists() or Sale.objects.exists())

    def validate(self, attrs):
        current_base = getattr(
            self.instance, "base_currency_code", CurrencySettings.BASE_CURRENCY_USD
        )
        requested_base = attrs.get("base_currency_code")
        if requested_base is not None:
            requested_base = requested_base.strip().upper()
            attrs["base_currency_code"] = requested_base
            if self.instance and requested_base != current_base:
                if Session.objects.exists() or Sale.objects.exists():
                    raise serializers.ValidationError(
                        {
                            "base_currency_code": (
                                "Cannot change base currency after sessions or sales have been recorded."
                            )
                        }
                    )
        effective_base = requested_base or current_base

        enabled = attrs.get(
            "local_currency_enabled",
            getattr(self.instance, "local_currency_enabled", False),
        )
        code = attrs.get(
            "local_currency_code", getattr(self.instance, "local_currency_code", "")
        )
        name = attrs.get(
            "local_currency_name", getattr(self.instance, "local_currency_name", "")
        )
        rate = attrs.get(
            "local_units_per_usd", getattr(self.instance, "local_units_per_usd", None)
        )

        if code:
            code = code.strip().upper()
            attrs["local_currency_code"] = code

        if enabled:
            if effective_base == CurrencySettings.BASE_CURRENCY_SYP:
                if not code or code == CurrencySettings.BASE_CURRENCY_SYP:
                    code = CurrencySettings.BASE_CURRENCY_USD
                    attrs["local_currency_code"] = code
                if not name or name.strip().lower() in ("syrian pound", "ليرة سورية"):
                    name = "US Dollar"
                    attrs["local_currency_name"] = name
            else:
                if not code:
                    raise serializers.ValidationError(
                        {
                            "local_currency_code": "Comparison currency code is required when enabled."
                        }
                    )
                if code == effective_base:
                    raise serializers.ValidationError(
                        {
                            "local_currency_code": f"Comparison currency must be different from {effective_base}."
                        }
                    )
                if not name:
                    if code == CurrencySettings.BASE_CURRENCY_SYP:
                        name = "Syrian Pound"
                        attrs["local_currency_name"] = name
                    else:
                        raise serializers.ValidationError(
                            {
                                "local_currency_name": "Comparison currency name is required when enabled."
                            }
                        )

            if rate is None:
                raise serializers.ValidationError(
                    {
                        "local_units_per_usd": "Exchange rate is required when comparison currency is enabled."
                    }
                )
            if rate <= 0:
                raise serializers.ValidationError(
                    {"local_units_per_usd": "Exchange rate must be greater than 0."}
                )
        else:
            if (
                effective_base == CurrencySettings.BASE_CURRENCY_SYP
                and code == CurrencySettings.BASE_CURRENCY_SYP
            ):
                attrs["local_currency_code"] = CurrencySettings.BASE_CURRENCY_USD
                attrs["local_currency_name"] = "US Dollar"
            if rate is not None and rate <= 0:
                raise serializers.ValidationError(
                    {"local_units_per_usd": "Exchange rate must be greater than 0."}
                )

        return attrs


class MoneyConversionSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=18, decimal_places=2)
    from_currency = serializers.CharField(max_length=3)
    to_currency = serializers.CharField(max_length=3)
    converted_amount = serializers.SerializerMethodField()

    def validate(self, attrs):
        settings = self.context.get("currency_settings")
        try:
            convert_money(
                attrs["amount"],
                attrs["from_currency"],
                attrs["to_currency"],
                settings=settings,
            )
        except Exception as exc:
            raise serializers.ValidationError({"amount": str(exc)})
        return attrs

    def get_converted_amount(self, obj):
        settings = self.context.get("currency_settings")
        return round_money(
            convert_money(
                obj["amount"],
                obj["from_currency"],
                obj["to_currency"],
                settings=settings,
            )
        )


class MonthlyExpenseSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = MonthlyExpenseSettings
        fields = [
            "id",
            "electricity",
            "internet",
            "rent",
            "salaries",
            "maintenance",
            "other",
            "updated_at",
        ]
        read_only_fields = ["id", "updated_at"]


class MonthlyExpenseSerializer(serializers.ModelSerializer):
    total = serializers.DecimalField(
        max_digits=18, decimal_places=2, read_only=True
    )

    class Meta:
        model = MonthlyExpense
        fields = [
            "id",
            "month",
            "electricity",
            "internet",
            "rent",
            "salaries",
            "maintenance",
            "other",
            "notes",
            "total",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "total", "created_at", "updated_at"]
        extra_kwargs = {
            "month": {"validators": []},
        }

    def validate_month(self, value):
        return value.replace(day=1)

    def validate(self, attrs):
        for field in [
            "electricity",
            "internet",
            "rent",
            "salaries",
            "maintenance",
            "other",
        ]:
            if attrs.get(field, 0) < 0:
                raise serializers.ValidationError({field: "Expense cannot be negative."})
        return attrs
