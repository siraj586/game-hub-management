from rest_framework import serializers
from api.models import Sale, SaleItem


class SaleItemSerializer(serializers.ModelSerializer):
    refunded_quantity = serializers.SerializerMethodField()
    can_restock = serializers.SerializerMethodField()

    class Meta:
        model = SaleItem
        fields = "__all__"

    def get_refunded_quantity(self, obj):
        return obj.refunded_quantity()

    def get_can_restock(self, obj):
        # Only stock-tracked catalogue items can go back on the shelf.
        return bool(obj.inventory_item and obj.inventory_item.track_stock)


class SaleRefundSerializer(serializers.ModelSerializer):
    items = SaleItemSerializer(many=True, read_only=True)
    username = serializers.CharField(source="user.username", read_only=True)

    class Meta:
        model = Sale
        fields = [
            "id",
            "items",
            "username",
            "timestamp",
            "total_price",
            "total_cost",
            "payment_currency",
            "paid_amount",
            "reason",
        ]


class SaleSerializer(serializers.ModelSerializer):
    items = SaleItemSerializer(many=True, read_only=True)
    refunds = SaleRefundSerializer(many=True, read_only=True)
    username = serializers.CharField(source="user.username", read_only=True)
    payment_method = serializers.SerializerMethodField()
    refunded_amount = serializers.SerializerMethodField()
    refunded_paid_amount = serializers.SerializerMethodField()
    is_fully_refunded = serializers.SerializerMethodField()

    class Meta:
        model = Sale
        fields = [
            "id",
            "items",
            "refunds",
            "username",
            "timestamp",
            "total_price",
            "total_cost",
            "payment_currency",
            "paid_amount",
            "payment_method",
            "refunded_amount",
            "refunded_paid_amount",
            "is_fully_refunded",
        ]

    def get_payment_method(self, obj):
        return "CASH"

    def get_refunded_amount(self, obj):
        """Base-currency amount given back so far (positive number)."""
        return str(0 - sum((refund.total_price for refund in obj.refunds.all()), 0))

    def get_refunded_paid_amount(self, obj):
        """Amount handed back so far, in the currency the customer paid."""
        return str(0 - sum((refund.paid_amount for refund in obj.refunds.all()), 0))

    def get_is_fully_refunded(self, obj):
        return all(item.refunded_quantity() >= item.quantity for item in obj.items.all())
