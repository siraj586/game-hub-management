from decimal import Decimal
from django.db import models
from .users_model import User
from .inventory_model import InventoryItem

class Sale(models.Model):
    user = models.ForeignKey(User, related_name="sales", on_delete=models.PROTECT)

    timestamp = models.DateTimeField(auto_now_add=True)
    total_price = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    total_cost = models.DecimalField(max_digits=18, decimal_places=2, default=0)

    # Multi-Currency Accounting Fields — no default; view must supply explicitly
    payment_currency = models.CharField(max_length=3)
    paid_amount = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    exchange_rate = models.DecimalField(max_digits=24, decimal_places=12, null=True, blank=True)

    # A refund is stored as a negative sale on the day the money goes back, so
    # reports, analytics and the cash till subtract it on the right day.
    refund_of = models.ForeignKey(
        "self", related_name="refunds", null=True, blank=True, on_delete=models.PROTECT
    )
    reason = models.CharField(max_length=200, blank=True, default="")

    @property
    def is_refund(self):
        return self.refund_of_id is not None

    @property
    def profit(self):
        return self.total_price - self.total_cost

    class Meta:
        ordering = ["-timestamp"]

    def __str__(self):
        return f"Direct Sale {self.id} - {self.timestamp.strftime('%Y-%m-%d %H:%M')}"

class SaleItem(models.Model):
    sale = models.ForeignKey(Sale, related_name="items", on_delete=models.CASCADE)
    inventory_item = models.ForeignKey(
        InventoryItem, on_delete=models.SET_NULL, null=True, blank=True
    )
    item_name = models.CharField(max_length=150)
    quantity = models.PositiveIntegerField(default=1)
    unit_price = models.DecimalField(max_digits=14, decimal_places=2)
    unit_cost = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    total_price = models.DecimalField(max_digits=18, decimal_places=2)
    is_made_to_order = models.BooleanField(default=False)
    note = models.CharField(max_length=200, blank=True, default="")
    # Set on refund lines: which sold line is being returned, and whether the
    # returned units went back into stock.
    refunded_item = models.ForeignKey(
        "self", related_name="refund_lines", null=True, blank=True, on_delete=models.PROTECT
    )
    restocked = models.BooleanField(default=False)

    def refunded_quantity(self):
        return sum(line.quantity for line in self.refund_lines.all())

    def save(self, *args, **kwargs):
        self.total_price = Decimal(str(self.unit_price)) * Decimal(str(self.quantity))
        super().save(*args, **kwargs)
