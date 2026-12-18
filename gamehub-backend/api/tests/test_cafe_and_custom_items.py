from decimal import Decimal
from rest_framework import status

from api.models import (
    AuditLog,
    InventoryCategory,
    InventoryItem,
    ResourceType,
    ResourceUnit,
    Sale,
    Session,
)
from .base import BaseAPITestCase


class CafeMenuCustomItemsAndNotesTests(BaseAPITestCase):
    def setUp(self):
        super().setUp()
        self.cat_hot = InventoryCategory.objects.create(name="Hot Drinks", code="HOT_DRINKS")
        self.cat_cold = InventoryCategory.objects.create(name="Cold Drinks", code="COLD_DRINKS")
        self.coffee = InventoryItem.objects.create(
            category=self.cat_hot,
            name="Turkish Coffee",
            sale_price=Decimal("3.00"),
            cost_price=Decimal("0.75"),
            quantity_in_stock=0,
            minimum_stock_level=0,
            track_stock=False,
        )
        self.cola = InventoryItem.objects.create(
            category=self.cat_cold,
            name="Cola Can",
            sale_price=Decimal("2.00"),
            cost_price=Decimal("0.80"),
            quantity_in_stock=2,
            minimum_stock_level=1,
            track_stock=True,
        )
        self.rt = ResourceType.objects.create(
            name="PlayStation 5",
            code="PS5",
            prefix="PS-",
            pricing_strategy=ResourceType.PRICING_HOURLY,
            base_price=Decimal("10.00"),
        )
        self.ru = ResourceUnit.objects.create(
            resource_type=self.rt,
            code="PS-01",
            display_name="PS 1",
        )

    def test_made_to_order_item_is_never_low_stock_and_sells_at_zero_stock(self):
        self.authenticate("owner")
        list_res = self.client.get("/api/inventory-items/")
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)
        rows = list_res.data["results"] if isinstance(list_res.data, dict) else list_res.data
        coffee_row = next(r for r in rows if r["id"] == self.coffee.id)
        self.assertFalse(coffee_row["track_stock"])
        self.assertFalse(coffee_row["is_low_stock"])
        self.assertEqual(coffee_row["category_name"], "Hot Drinks")
        self.assertEqual(coffee_row["category_code"], "HOT_DRINKS")

        # Sell coffee directly with stock=0 and optional note
        sale_res = self.client.post(
            "/api/sales/",
            {
                "paymentCurrency": "USD",
                "items": [{"id": self.coffee.id, "quantity": 3, "note": "Medium sugar"}],
            },
            format="json",
        )
        self.assertEqual(sale_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Decimal(str(sale_res.data["total_price"])), Decimal("9.00"))
        # Made-to-order items have no per-unit cost (price only)
        self.assertEqual(Decimal(str(sale_res.data["total_cost"])), Decimal("0.00"))
        self.assertTrue(sale_res.data["items"][0]["is_made_to_order"])
        self.assertEqual(sale_res.data["items"][0]["note"], "Medium sugar")

        self.coffee.refresh_from_db()
        self.assertEqual(self.coffee.quantity_in_stock, 0)

        # Deleting the sale must NOT increment stock of a non-tracked item
        del_res = self.client.delete(f"/api/sales/{sale_res.data['id']}/")
        self.assertEqual(del_res.status_code, status.HTTP_204_NO_CONTENT)
        self.coffee.refresh_from_db()
        self.assertEqual(self.coffee.quantity_in_stock, 0)

    def test_made_to_order_item_in_session_orders_and_remove_order(self):
        self.authenticate("owner")
        session = Session.objects.create(
            customer_name="Guest", resource_unit=self.ru, session_type=Session.SESSION_POSTPAID
        )
        res = self.client.post(
            f"/api/sessions/{session.id}/add_order/",
            {"inventoryItemId": self.coffee.id, "quantity": 2, "note": "No sugar"},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(res.data["orders"]), 1)
        self.assertEqual(res.data["orders"][0]["note"], "No sugar")
        self.assertEqual(Decimal(res.data["orders"][0]["total_price"]), Decimal("6.00"))

        self.coffee.refresh_from_db()
        self.assertEqual(self.coffee.quantity_in_stock, 0)

        # Removing the order leaves non-tracked stock at 0
        order_id = res.data["orders"][0]["id"]
        rm_res = self.client.post(
            f"/api/sessions/{session.id}/remove_order/",
            {"orderId": order_id},
            format="json",
        )
        self.assertEqual(rm_res.status_code, status.HTTP_200_OK)
        self.coffee.refresh_from_db()
        self.assertEqual(self.coffee.quantity_in_stock, 0)

    def test_remove_order_can_take_back_one_unit_at_a_time(self):
        self.authenticate("owner")
        session = Session.objects.create(
            customer_name="Guest", resource_unit=self.ru, session_type=Session.SESSION_POSTPAID
        )
        InventoryItem.objects.filter(pk=self.cola.pk).update(quantity_in_stock=10)
        start_stock = 10
        res = self.client.post(
            f"/api/sessions/{session.id}/add_order/",
            {"inventoryItemId": self.cola.id, "quantity": 3},
            format="json",
        )
        order_id = res.data["orders"][0]["id"]
        url = f"/api/sessions/{session.id}/remove_order/"

        one = self.client.post(url, {"orderId": order_id, "quantity": 1}, format="json")
        self.assertEqual(one.status_code, status.HTTP_200_OK)
        self.assertEqual(one.data["orders"][0]["quantity"], 2)
        self.assertEqual(Decimal(one.data["orders"][0]["total_price"]), self.cola.sale_price * 2)
        self.cola.refresh_from_db()
        self.assertEqual(self.cola.quantity_in_stock, start_stock - 2)

        too_many = self.client.post(url, {"orderId": order_id, "quantity": 5}, format="json")
        self.assertEqual(too_many.status_code, status.HTTP_400_BAD_REQUEST)

        rest = self.client.post(url, {"orderId": order_id, "quantity": 2}, format="json")
        self.assertEqual(rest.data["orders"], [])
        self.cola.refresh_from_db()
        self.assertEqual(self.cola.quantity_in_stock, start_stock)

    def test_custom_item_permission_enforcement_for_session_and_sale(self):
        session = Session.objects.create(
            customer_name="Player", resource_unit=self.ru, session_type=Session.SESSION_POSTPAID
        )
        # Staff with order & sale permissions, but WITHOUT can_add_custom_item
        self.grant_staff_permission(
            can_add_session_order=True,
            can_create_standalone_sale=True,
            can_add_custom_item=False,
        )
        self.authenticate("staff")

        # Rejected in session add_order
        s_forbidden = self.client.post(
            f"/api/sessions/{session.id}/add_order/",
            {"name": "Outside Sandwich", "price": "4.50", "quantity": 1},
            format="json",
        )
        self.assertEqual(s_forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # Rejected in standalone sale
        sale_forbidden = self.client.post(
            "/api/sales/",
            {
                "paymentCurrency": "USD",
                "items": [{"isCustom": True, "name": "Special Juice", "price": "3.50", "quantity": 1}],
            },
            format="json",
        )
        self.assertEqual(sale_forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # Grant can_add_custom_item -> both succeed and write AuditLog entries
        self.grant_staff_permission(
            can_add_session_order=True,
            can_create_standalone_sale=True,
            can_add_custom_item=True,
        )

        s_ok = self.client.post(
            f"/api/sessions/{session.id}/add_order/",
            {
                "name": "Outside Sandwich",
                "price": "4.50",
                "costPrice": "2.00",
                "quantity": 2,
                "note": "Extra garlic",
            },
            format="json",
        )
        self.assertEqual(s_ok.status_code, status.HTTP_200_OK)
        self.assertEqual(s_ok.data["orders"][0]["item_name"], "Outside Sandwich")
        self.assertEqual(s_ok.data["orders"][0]["note"], "Extra garlic")
        self.assertEqual(Decimal(s_ok.data["orders"][0]["total_price"]), Decimal("9.00"))

        order_audit = AuditLog.objects.filter(resource_type="Session").order_by("-id").first()
        self.assertTrue(order_audit.metadata["is_custom"])
        self.assertEqual(order_audit.metadata["note"], "Extra garlic")
        self.assertEqual(order_audit.metadata["unit_cost"], "2.00")

        # Mixed standalone sale: tracked catalog item + custom item
        sale_ok = self.client.post(
            "/api/sales/",
            {
                "paymentCurrency": "USD",
                "items": [
                    {"id": self.cola.id, "quantity": 1, "note": "Cold"},
                    {
                        "isCustom": True,
                        "name": "Fresh Lemon Mint",
                        "price": "3.50",
                        "costPrice": "1.00",
                        "quantity": 2,
                        "note": "No ice",
                    },
                ],
            },
            format="json",
        )
        self.assertEqual(sale_ok.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Decimal(str(sale_ok.data["total_price"])), Decimal("9.00"))
        self.assertEqual(Decimal(str(sale_ok.data["total_cost"])), Decimal("2.80"))

        self.cola.refresh_from_db()
        self.assertEqual(self.cola.quantity_in_stock, 1)

        sale_audit = AuditLog.objects.filter(resource_type="Standalone Sale").order_by("-id").first()
        custom_audit_entry = next(i for i in sale_audit.metadata["items"] if i.get("is_custom"))
        self.assertEqual(custom_audit_entry["name"], "Fresh Lemon Mint")
        self.assertEqual(custom_audit_entry["note"], "No ice")

    def test_analytics_separates_made_to_order_from_tracked_inventory(self):
        self.authenticate("owner")
        session = Session.objects.create(
            customer_name="Ali", resource_unit=self.ru, session_type=Session.SESSION_POSTPAID
        )
        # 2x Turkish Coffee (made-to-order, $3 each, no per-cup cost)
        self.client.post(
            f"/api/sessions/{session.id}/add_order/",
            {"inventoryItemId": self.coffee.id, "quantity": 2, "note": "Extra hot"},
            format="json",
        )
        self.client.post(
            f"/api/sessions/{session.id}/end/",
            {"paymentCurrency": "USD"},
            format="json",
        )
        # Direct sale: 1x Turkish Coffee ($3, made-to-order) + 2x Cola Can ($2 each, cost $0.80 each)
        self.client.post(
            "/api/sales/",
            {
                "paymentCurrency": "USD",
                "items": [
                    {"id": self.coffee.id, "quantity": 1, "note": "Less sugar"},
                    {"id": self.cola.id, "quantity": 2},
                ],
            },
            format="json",
        )

        # Delete coffee item later: analytics snapshot must still classify it as made-to-order!
        self.coffee.delete()

        res = self.client.get("/api/analytics/", {"period": "today", "source": "all"})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        # Tracked cost = 2 * 0.80 = 1.60 only (coffee has no unit cost)
        self.assertAlmostEqual(res.data["totalCost"], 1.60, places=2)
        self.assertAlmostEqual(res.data["trackedSalesRevenue"], 4.00, places=2)
        self.assertAlmostEqual(res.data["trackedSalesCost"], 1.60, places=2)
        self.assertAlmostEqual(res.data["trackedSalesProfit"], 2.40, places=2)
        self.assertAlmostEqual(res.data["madeToOrderRevenue"], 9.00, places=2)
        self.assertEqual(res.data["madeToOrderQuantity"], 3)
        self.assertEqual(res.data["topMadeToOrderItems"][0]["name"], "Turkish Coffee")
        self.assertEqual(res.data["topMadeToOrderItems"][0]["quantity"], 3)
        self.assertEqual(res.data["detail"]["sessions"][0]["orders"][0]["note"], "Extra hot")
        self.assertTrue(res.data["detail"]["sessions"][0]["orders"][0]["isMadeToOrder"])
        self.assertEqual(res.data["detail"]["sales"][0]["items"][0]["note"], "Less sugar")
        self.assertTrue(res.data["detail"]["sales"][0]["items"][0]["isMadeToOrder"])
        self.assertFalse(res.data["detail"]["sales"][0]["items"][1]["isMadeToOrder"])

    def test_category_cannot_be_deleted_while_items_exist(self):
        self.authenticate("owner")
        blocked = self.client.delete(f"/api/inventory-categories/{self.cat_hot.id}/")
        self.assertEqual(blocked.status_code, status.HTTP_400_BAD_REQUEST)

        empty_cat = InventoryCategory.objects.create(name="Shisha", code="SHISHA")
        ok = self.client.delete(f"/api/inventory-categories/{empty_cat.id}/")
        self.assertEqual(ok.status_code, status.HTTP_204_NO_CONTENT)

    def test_session_correction_respects_made_to_order_items(self):
        self.authenticate("owner")
        session = Session.objects.create(
            customer_name="Omar", resource_unit=self.ru, session_type=Session.SESSION_POSTPAID
        )
        self.client.post(
            f"/api/sessions/{session.id}/end/",
            {"paymentCurrency": "USD"},
            format="json",
        )
        res = self.client.post(
            f"/api/sessions/{session.id}/correct/",
            {
                "reason": "Forgot to add coffee",
                "addOrders": [{"inventoryItemId": self.coffee.id, "quantity": 2, "note": "Late add"}],
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(res.data["orders"]), 1)
        self.assertEqual(res.data["orders"][0]["note"], "Late add")
        self.coffee.refresh_from_db()
        self.assertEqual(self.coffee.quantity_in_stock, 0)
