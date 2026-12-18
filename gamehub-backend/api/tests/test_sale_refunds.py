from datetime import timedelta
from decimal import Decimal

from rest_framework import status

from api.business_day import business_today
from api.models import CurrencySettings, InventoryCategory, InventoryItem, Sale
from api.views.daily_report_view import _figures_by_day
from .base import BaseAPITestCase


class SaleRefundTests(BaseAPITestCase):
    def setUp(self):
        super().setUp()
        self.authenticate("owner")
        category = InventoryCategory.objects.create(name="Cafe", code="CAFE")
        self.water = InventoryItem.objects.create(
            category=category, name="Water", sale_price="1.00", cost_price="0.40", quantity_in_stock=10
        )
        self.chips = InventoryItem.objects.create(
            category=category, name="Chips", sale_price="2.00", cost_price="0.50", quantity_in_stock=10
        )

    def sell(self, items, currency="USD"):
        response = self.client.post(
            "/api/sales/",
            {
                "items": [{"id": item.id, "quantity": qty} for item, qty in items],
                "paymentCurrency": currency,
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        return Sale.objects.get(id=response.data["id"])

    def line(self, sale, item):
        return sale.items.get(inventory_item=item)

    def refund(self, sale, lines, reason=""):
        return self.client.post(
            f"/api/sales/{sale.id}/refund/",
            {
                "items": [
                    {"saleItemId": line.id, "quantity": qty, "restock": restock}
                    for line, qty, restock in lines
                ],
                "reason": reason,
            },
            format="json",
        )

    def today_figures(self):
        return _figures_by_day()[business_today()]

    def test_refunding_one_item_restocks_it_and_lowers_todays_figures(self):
        sale = self.sell([(self.water, 2), (self.chips, 1)])
        water_line = self.line(sale, self.water)

        response = self.refund(sale, [(water_line, 1, True)], reason="Changed mind")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.water.refresh_from_db()
        self.assertEqual(self.water.quantity_in_stock, 9)
        refund = Sale.objects.get(refund_of=sale)
        self.assertEqual(refund.total_price, Decimal("-1.00"))
        self.assertEqual(refund.total_cost, Decimal("-0.40"))
        self.assertEqual(refund.paid_amount, Decimal("-1.00"))
        self.assertEqual(refund.reason, "Changed mind")
        self.assertEqual(response.data["refunded_amount"], "1.00")
        refunded = {item["item_name"]: item["refunded_quantity"] for item in response.data["items"]}
        self.assertEqual(refunded, {"Water": 1, "Chips": 0})
        self.assertFalse(response.data["is_fully_refunded"])

        figures = self.today_figures()
        self.assertEqual(figures["revenue_standalone"], Decimal("3.00"))
        self.assertEqual(figures["standalone_cost"], Decimal("0.90"))
        self.assertEqual(figures["actual_usd_received"], Decimal("3.00"))

    def test_item_not_restocked_keeps_its_cost_as_a_loss(self):
        sale = self.sell([(self.water, 1)])

        self.refund(sale, [(self.line(sale, self.water), 1, False)])

        self.water.refresh_from_db()
        self.assertEqual(self.water.quantity_in_stock, 9)
        figures = self.today_figures()
        self.assertEqual(figures["revenue_standalone"], Decimal("0.00"))
        self.assertEqual(figures["standalone_cost"], Decimal("0.40"))
        self.assertEqual(figures["net_profit"], Decimal("-0.40"))

    def test_cannot_refund_more_than_was_sold(self):
        sale = self.sell([(self.water, 2)])
        line = self.line(sale, self.water)

        self.assertEqual(self.refund(sale, [(line, 1, True)]).status_code, status.HTTP_200_OK)
        too_many = self.refund(sale, [(line, 2, True)])
        self.assertEqual(too_many.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Sale.objects.filter(refund_of=sale).count(), 1)

        rest = self.refund(sale, [(line, 1, True)])
        self.assertEqual(rest.status_code, status.HTTP_200_OK)
        self.assertTrue(rest.data["is_fully_refunded"])
        self.assertEqual(self.refund(sale, [(line, 1, True)]).status_code, status.HTTP_400_BAD_REQUEST)

    def test_invalid_requests_are_rejected(self):
        sale = self.sell([(self.water, 1)])
        other = self.sell([(self.chips, 1)])
        line = self.line(sale, self.water)
        url = f"/api/sales/{sale.id}/refund/"

        self.assertEqual(self.client.post(url, {"items": []}, format="json").status_code, 400)
        foreign = {"items": [{"saleItemId": self.line(other, self.chips).id, "quantity": 1}]}
        self.assertEqual(self.client.post(url, foreign, format="json").status_code, 400)
        twice = {"items": [{"saleItemId": line.id, "quantity": 1}] * 2}
        self.assertEqual(self.client.post(url, twice, format="json").status_code, 400)
        zero = {"items": [{"saleItemId": line.id, "quantity": 0}]}
        self.assertEqual(self.client.post(url, zero, format="json").status_code, 400)
        self.assertFalse(Sale.objects.filter(refund_of__isnull=False).exists())

    def test_refund_on_a_later_day_counts_on_the_refund_day(self):
        sale = self.sell([(self.water, 2)])
        Sale.objects.filter(pk=sale.pk).update(timestamp=sale.timestamp - timedelta(days=1))
        yesterday = business_today() - timedelta(days=1)

        self.refund(sale, [(self.line(sale, self.water), 1, True)])

        figures = _figures_by_day()
        self.assertEqual(figures[yesterday]["revenue_standalone"], Decimal("2.00"))
        self.assertEqual(figures[business_today()]["revenue_standalone"], Decimal("-1.00"))
        self.assertEqual(figures[business_today()]["actual_usd_received"], Decimal("-1.00"))

    def test_split_refunds_in_another_currency_add_up_to_what_was_paid(self):
        settings = CurrencySettings.get_solo()
        settings.base_currency_code = "SYP"
        settings.local_currency_enabled = True
        settings.local_units_per_usd = Decimal("13800")
        settings.save()
        InventoryItem.objects.filter(pk=self.water.pk).update(sale_price="1000000.00")
        sale = self.sell([(self.water, 3)], currency="USD")
        line = self.line(sale, self.water)
        self.assertEqual(sale.paid_amount, Decimal("217.39"))

        self.refund(sale, [(line, 1, True)])
        self.refund(sale, [(line, 2, True)])

        refunds = list(Sale.objects.filter(refund_of=sale).order_by("id"))
        self.assertEqual(refunds[0].paid_amount, Decimal("-72.46"))
        self.assertEqual(sum(r.paid_amount for r in refunds), -sale.paid_amount)
        self.assertEqual(self.today_figures()["actual_local_received"], Decimal("0.00"))

    def test_refund_permissions(self):
        sale = self.sell([(self.water, 1)])
        line = self.line(sale, self.water)

        self.authenticate("staff")
        self.grant_staff_permission(can_create_standalone_sale=True)
        self.assertEqual(self.refund(sale, [(line, 1, True)]).status_code, status.HTTP_403_FORBIDDEN)

        self.grant_staff_permission(can_create_standalone_sale=False, can_refund_sale=True)
        self.assertEqual(self.client.get("/api/sales/").status_code, status.HTTP_200_OK)
        self.assertEqual(self.refund(sale, [(line, 1, True)]).status_code, status.HTTP_200_OK)

    def test_sales_list_hides_refund_rows_and_filters_by_day(self):
        old = self.sell([(self.chips, 1)])
        Sale.objects.filter(pk=old.pk).update(timestamp=old.timestamp - timedelta(days=2))
        sale = self.sell([(self.water, 1)])
        self.refund(sale, [(self.line(sale, self.water), 1, True)])

        everything = self.client.get("/api/sales/").data["results"]
        self.assertEqual(sorted(s["id"] for s in everything), sorted([old.id, sale.id]))

        today = self.client.get("/api/sales/", {"date": "today"}).data["results"]
        self.assertEqual([s["id"] for s in today], [sale.id])
        self.assertEqual(len(today[0]["refunds"]), 1)
        self.assertEqual(self.client.get("/api/sales/", {"date": "bad"}).status_code, 400)

    def test_a_refund_cannot_be_refunded_and_refunded_sales_cannot_be_deleted(self):
        sale = self.sell([(self.water, 1)])
        self.refund(sale, [(self.line(sale, self.water), 1, True)])
        refund = Sale.objects.get(refund_of=sale)

        response = self.client.post(f"/api/sales/{refund.id}/refund/", {"items": []}, format="json")
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.client.delete(f"/api/sales/{sale.id}/").status_code, 400)

    def test_analytics_count_only_real_sales_and_net_the_refund(self):
        sale = self.sell([(self.water, 2)])
        self.refund(sale, [(self.line(sale, self.water), 1, True)])

        data = self.client.get("/api/analytics/", {"period": "today"}).data
        self.assertEqual(data["todayRevenue"], 1.0)
        today_row = next(d for d in data["dailyBreakdown"] if d["date"] == business_today().isoformat())
        self.assertEqual(today_row["salesCount"], 1)
        refund_rows = [s for s in data["detail"]["sales"] if s["isRefund"]]
        self.assertEqual(len(refund_rows), 1)
        self.assertEqual(refund_rows[0]["refundOf"], sale.id)
