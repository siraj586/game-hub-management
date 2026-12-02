from datetime import timedelta
from decimal import Decimal
from django.utils import timezone
from rest_framework import status

from api.business_day import business_today
from api.models import (
    AuditLog,
    InventoryCategory,
    InventoryItem,
    ResourceType,
    ResourceUnit,
    Sale,
    SaleItem,
    Session,
    SessionOrder,
)
from .base import BaseAPITestCase


class GroupsDevicesAndAnalyticsSplitTests(BaseAPITestCase):
    def setUp(self):
        super().setUp()
        self.pc_type = ResourceType.objects.create(
            name="Gaming PC",
            code="PC",
            prefix="PC-",
            pricing_strategy=ResourceType.PRICING_HOURLY,
            base_price=Decimal("4.00"),
            metadata={"category": "PC"},
        )
        self.ps_type = ResourceType.objects.create(
            name="PlayStation 5",
            code="PS5",
            prefix="PS-",
            pricing_strategy=ResourceType.PRICING_HOURLY,
            base_price=Decimal("6.00"),
            metadata={"category": "CONSOLE"},
        )
        self.pc1 = ResourceUnit.objects.create(resource_type=self.pc_type, code="PC-01", display_name="PC 1")
        self.pc2 = ResourceUnit.objects.create(resource_type=self.pc_type, code="PC-02", display_name="PC 2")
        self.pc3 = ResourceUnit.objects.create(resource_type=self.pc_type, code="PC-03", display_name="PC 3")
        self.ps1 = ResourceUnit.objects.create(resource_type=self.ps_type, code="PS-01", display_name="PS 1")

        self.cat_hot = InventoryCategory.objects.create(name="Hot Drinks", code="HOT_DRINKS")
        self.cat_cold = InventoryCategory.objects.create(name="Cold Drinks", code="COLD_DRINKS")
        self.coffee = InventoryItem.objects.create(
            category=self.cat_hot,
            name="Coffee",
            sale_price=Decimal("3.00"),
            cost_price=Decimal("1.00"),
            quantity_in_stock=0,
            track_stock=False,
        )
        self.water = InventoryItem.objects.create(
            category=self.cat_cold,
            name="Water",
            sale_price=Decimal("2.00"),
            cost_price=Decimal("0.50"),
            quantity_in_stock=10,
            track_stock=True,
        )

    def test_multi_4p_tier_restricted_to_console_only(self):
        self.authenticate("owner")
        res = self.client.post(
            "/api/setup/bulk/",
            {
                "sync_inventory": False,
                "feature_flags": [{"key": "shop_name", "enabled": True, "config": {"name": "Arena"}}],
                "resource_types": [
                    {
                        "code": "PC",
                        "name": "Gaming PC",
                        "prefix": "PC-",
                        "category": "PC",
                        "base_price": "4.00",
                        "pricing_tiers": [
                            {"id": "multi", "label": "Multi (4P)", "price": "6.00"},
                            {"id": "vip", "label": "VIP", "price": "8.00"},
                        ],
                    },
                    {
                        "code": "PS5",
                        "name": "PlayStation 5",
                        "prefix": "PS-",
                        "category": "CONSOLE",
                        "base_price": "6.00",
                        "pricing_tiers": [
                            {"id": "multi", "label": "Multi (4P)", "price": "9.00"},
                            {"id": "vip", "label": "VIP", "price": "12.00"},
                        ],
                    },
                    {
                        "code": "BL",
                        "name": "Billiards",
                        "prefix": "BL-",
                        "category": "TABLE",
                        "base_price": "7.00",
                        "pricing_tiers": [
                            {"id": "multi", "label": "Multi (4P)", "price": "10.00"},
                        ],
                    },
                ],
                "resource_units": [
                    {"code": "PC-01", "resource_type_code": "PC"},
                    {"code": "PS-01", "resource_type_code": "PS5"},
                    {"code": "BL-01", "resource_type_code": "BL"},
                ],
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        pc_tiers = ResourceType.objects.get(code="PC").get_pricing_tiers()
        ps_tiers = ResourceType.objects.get(code="PS5").get_pricing_tiers()
        bl_tiers = ResourceType.objects.get(code="BL").get_pricing_tiers()

        self.assertEqual([t["id"] for t in pc_tiers], ["vip"])
        self.assertEqual([t["id"] for t in ps_tiers], ["multi", "vip"])
        self.assertEqual(bl_tiers, [])

    def test_device_count_update_preserves_custom_inventory_and_guards_active_sessions(self):
        self.authenticate("owner")

        # 1. Increasing PC count with sync_inventory=False must succeed and keep HOT_DRINKS items untouched
        res = self.client.post(
            "/api/setup/bulk/",
            {
                "sync_inventory": False,
                "feature_flags": [{"key": "shop_name", "enabled": True, "config": {"name": "Arena"}}],
                "resource_types": [
                    {"code": "PC", "name": "Gaming PC", "prefix": "PC-", "category": "PC", "base_price": "4.00"},
                ],
                "resource_units": [
                    {"code": f"PC-{i:02d}", "resource_type_code": "PC"} for i in range(1, 6)
                ],
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(ResourceUnit.objects.filter(resource_type__code="PC", is_active=True).count(), 5)
        self.assertTrue(InventoryItem.objects.filter(name="Coffee", is_active=True).exists())

        # 2. Duplicate station codes rejected with 400
        dup = self.client.post(
            "/api/setup/bulk/",
            {
                "sync_inventory": False,
                "feature_flags": [],
                "resource_types": [
                    {"code": "PC", "name": "Gaming PC", "prefix": "ND-", "category": "PC", "base_price": "4.00"},
                    {"code": "PS5", "name": "PS5", "prefix": "ND-", "category": "CONSOLE", "base_price": "6.00"},
                ],
                "resource_units": [
                    {"code": "ND-01", "resource_type_code": "PC"},
                    {"code": "ND-01", "resource_type_code": "PS5"},
                ],
            },
            format="json",
        )
        self.assertEqual(dup.status_code, status.HTTP_400_BAD_REQUEST)

        # 3. Cannot deactivate a station with an active session when lowering device count
        pc5 = ResourceUnit.objects.get(code="PC-05")
        Session.objects.create(customer_name="Busy Player", resource_unit=pc5)
        blocked = self.client.post(
            "/api/setup/bulk/",
            {
                "sync_inventory": False,
                "feature_flags": [],
                "resource_types": [
                    {"code": "PC", "name": "Gaming PC", "prefix": "PC-", "category": "PC", "base_price": "4.00"},
                ],
                "resource_units": [
                    {"code": f"PC-{i:02d}", "resource_type_code": "PC"} for i in range(1, 4)
                ],
            },
            format="json",
        )
        self.assertEqual(blocked.status_code, status.HTTP_400_BAD_REQUEST)

    def test_unified_group_session_lifecycle(self):
        self.authenticate("owner")

        # 1. Start group on PC-01 & PC-02
        start_res = self.client.post(
            "/api/sessions/bulk_start/",
            {"stationIds": ["PC-01", "PC-02"], "sessionType": "POST"},
            format="json",
        )
        self.assertEqual(start_res.status_code, status.HTTP_201_CREATED)
        group_id = start_res.data["groupId"]
        self.assertTrue(group_id)
        self.assertEqual(len(start_res.data["sessions"]), 2)
        s1_id = start_res.data["sessions"][0]["id"]
        s2_id = start_res.data["sessions"][1]["id"]

        # 2. Add PS-01 to the existing group
        add_res = self.client.post(
            "/api/sessions/group_add_station/",
            {"groupId": group_id, "stationId": "PS-01"},
            format="json",
        )
        self.assertEqual(add_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(len(add_res.data["sessions"]), 3)
        ps_session_id = add_res.data["session"]["id"]

        # 3. Add a tracked water order to PC-02, then remove PC-02 from group -> stock restored!
        self.client.post(
            f"/api/sessions/{s2_id}/add_order/",
            {"inventoryItemId": self.water.id, "quantity": 2},
            format="json",
        )
        self.water.refresh_from_db()
        self.assertEqual(self.water.quantity_in_stock, 8)

        rm_res = self.client.post(
            "/api/sessions/group_remove_station/",
            {"sessionId": s2_id, "reason": "Added by mistake"},
            format="json",
        )
        self.assertEqual(rm_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(rm_res.data["sessions"]), 2)
        self.water.refresh_from_db()
        self.assertEqual(self.water.quantity_in_stock, 10)
        self.assertFalse(Session.objects.filter(id=s2_id).exists())

        # 4. Transfer PC-01 to PC-03 inside group -> groupStations updates
        tr_res = self.client.post(
            f"/api/sessions/{s1_id}/transfer_station/",
            {"stationId": "PC-03"},
            format="json",
        )
        self.assertEqual(tr_res.status_code, status.HTTP_200_OK)
        self.assertIn("PC-03", tr_res.data["groupStations"])
        self.assertNotIn("PC-01", tr_res.data["groupStations"])

        # 5. Pause & Resume all active stations in group
        pause_res = self.client.post(
            "/api/sessions/group_toggle_pause/",
            {"groupId": group_id, "action": "pause"},
            format="json",
        )
        self.assertEqual(pause_res.status_code, status.HTTP_200_OK)
        self.assertTrue(all(s["isPaused"] for s in pause_res.data["sessions"]))

        resume_res = self.client.post(
            "/api/sessions/group_toggle_pause/",
            {"groupId": group_id, "action": "resume"},
            format="json",
        )
        self.assertEqual(resume_res.status_code, status.HTTP_200_OK)
        self.assertTrue(all(not s["isPaused"] for s in resume_res.data["sessions"]))

        # 6. End all remaining stations together with USD payment
        # Backdate start_time by 30 minutes so costs are non-zero
        Session.objects.filter(id__in=[s1_id, ps_session_id]).update(
            start_time=timezone.now() - timedelta(minutes=30)
        )
        end_res = self.client.post(
            "/api/sessions/group_end_all/",
            {"groupId": group_id, "paymentCurrency": "USD", "discount": "1.00"},
            format="json",
        )
        self.assertEqual(end_res.status_code, status.HTTP_200_OK)
        self.assertTrue(all(s["endTime"] is not None for s in end_res.data["sessions"]))
        self.assertTrue(
            AuditLog.objects.filter(resource_type="Session", description__icontains="Ended group session").exists()
        )

    def test_analytics_splits_playtime_vs_total_cafe_sales_without_double_counting(self):
        self.authenticate("owner")
        today = business_today()
        now_ts = timezone.now()

        # Completed session: $10 playtime + $6 coffee (2 x $3, made-to-order => no unit cost) => final_cost = $16
        sess = Session.objects.create(
            customer_name="Gamer 1",
            resource_unit=self.pc1,
            original_payment_currency="USD",
            original_payment_amount=Decimal("16.00"),
            exchange_rate=Decimal("1"),
        )
        sess.end_time = now_ts
        sess.final_cost = Decimal("16.00")
        sess.final_duration_minutes = Decimal("150.00")
        sess.save()
        SessionOrder.objects.create(
            session=sess,
            inventory_item=self.coffee,
            item_name="Coffee",
            quantity=2,
            unit_price=Decimal("3.00"),
            unit_cost=Decimal("0.00"),
            total_price=Decimal("6.00"),
            is_made_to_order=True,
            note="Medium sugar",
        )

        # Direct counter sale: 2 x Water = $4 (tracked cost $1)
        sale = Sale.objects.create(
            user=self.owner,
            total_price=Decimal("4.00"),
            total_cost=Decimal("1.00"),
            payment_currency="USD",
            paid_amount=Decimal("4.00"),
            exchange_rate=Decimal("1"),
        )
        SaleItem.objects.create(
            sale=sale,
            inventory_item=self.water,
            item_name="Water",
            quantity=2,
            unit_price=Decimal("2.00"),
            unit_cost=Decimal("0.50"),
            total_price=Decimal("4.00"),
            is_made_to_order=False,
        )

        all_res = self.client.get("/api/analytics/", {"period": "day", "date": today.isoformat(), "source": "all"})
        sess_res = self.client.get("/api/analytics/", {"period": "day", "date": today.isoformat(), "source": "sessions"})
        sales_res = self.client.get("/api/analytics/", {"period": "day", "date": today.isoformat(), "source": "sales"})

        self.assertEqual(all_res.status_code, status.HTTP_200_OK)
        self.assertEqual(sess_res.status_code, status.HTTP_200_OK)
        self.assertEqual(sales_res.status_code, status.HTTP_200_OK)

        # Sessions-only: pure playtime = $10, cost = $0, profit = $10
        self.assertEqual(sess_res.data["completedRevenue"], 10.0)
        self.assertEqual(sess_res.data["totalCost"], 0.0)
        self.assertEqual(sess_res.data["inventoryNetProfit"], 10.0)

        # Sales-only: direct Water ($4 tracked, cost $1, profit $3) + session Coffee ($6 made-to-order, cost $0) = $10
        self.assertEqual(sales_res.data["completedRevenue"], 10.0)
        self.assertEqual(sales_res.data["standaloneSalesRevenue"], 4.0)
        self.assertEqual(sales_res.data["sessionSalesRevenue"], 6.0)
        self.assertEqual(sales_res.data["totalCafeRevenue"], 10.0)
        self.assertEqual(sales_res.data["trackedSalesRevenue"], 4.0)
        self.assertEqual(sales_res.data["trackedSalesCost"], 1.0)
        self.assertEqual(sales_res.data["trackedSalesProfit"], 3.0)
        self.assertEqual(sales_res.data["madeToOrderRevenue"], 6.0)
        self.assertEqual(sales_res.data["madeToOrderQuantity"], 2)
        self.assertEqual(sales_res.data["totalCost"], 1.0)
        self.assertEqual(sales_res.data["inventoryNetProfit"], 9.0)
        self.assertEqual(len(sales_res.data["detail"]["sales"]), 1)
        self.assertEqual(len(sales_res.data["detail"]["sessionSales"]), 1)
        self.assertTrue(sales_res.data["detail"]["sessionSales"][0]["isMadeToOrder"])
        self.assertEqual(sales_res.data["detail"]["sessionSales"][0]["note"], "Medium sugar")

        # Conservation law: sessions + sales == all (zero double counting!)
        self.assertEqual(all_res.data["completedRevenue"], 20.0)
        self.assertEqual(all_res.data["totalCost"], 1.0)
        self.assertEqual(all_res.data["inventoryNetProfit"], 19.0)
        self.assertEqual(
            sess_res.data["completedRevenue"] + sales_res.data["completedRevenue"],
            all_res.data["completedRevenue"],
        )
        self.assertEqual(
            sess_res.data["totalCost"] + sales_res.data["totalCost"],
            all_res.data["totalCost"],
        )

    def test_bulk_start_prepaid_split_total_and_per_station(self):
        self.authenticate("owner")

        # 1. Total mode (default): $10 across 3 PCs ($4/hr) => $3.34 + $3.33 + $3.33 = $10.00 exactly
        res_total = self.client.post(
            "/api/sessions/bulk_start/",
            {
                "stationIds": ["PC-01", "PC-02", "PC-03"],
                "sessionType": Session.SESSION_PREPAID,
                "prepaidAmount": "10.00",
                "paymentCurrency": "USD",
                "prepaidSplitMode": "total",
            },
            format="json",
        )
        self.assertEqual(res_total.status_code, status.HTTP_201_CREATED)
        amounts = [Decimal(str(s["prepaidAmountUsd"])) for s in res_total.data["sessions"]]
        self.assertEqual(amounts, [Decimal("3.34"), Decimal("3.33"), Decimal("3.33")])
        self.assertEqual(sum(amounts), Decimal("10.00"))

        # End group to free stations
        self.client.post(
            "/api/sessions/group_end_all/",
            {"groupId": res_total.data["groupId"], "paymentCurrency": "USD"},
            format="json",
        )

        # 2. Per-station mode: $8 per station across 2 PCs ($4/hr) => $8 each (2h each), total $16
        res_each = self.client.post(
            "/api/sessions/bulk_start/",
            {
                "stationIds": ["PC-01", "PC-02"],
                "sessionType": Session.SESSION_PREPAID,
                "prepaidAmount": "8.00",
                "paymentCurrency": "USD",
                "prepaidSplitMode": "per_station",
            },
            format="json",
        )
        self.assertEqual(res_each.status_code, status.HTTP_201_CREATED)
        each_amounts = [Decimal(str(s["prepaidAmountUsd"])) for s in res_each.data["sessions"]]
        self.assertEqual(each_amounts, [Decimal("8.00"), Decimal("8.00")])
        self.assertEqual(res_each.data["sessions"][0]["durationHours"], 2.0)

        # 3. Invalid split mode returns 400
        bad = self.client.post(
            "/api/sessions/bulk_start/",
            {
                "stationIds": ["PC-03"],
                "sessionType": Session.SESSION_PREPAID,
                "prepaidAmount": "5.00",
                "paymentCurrency": "USD",
                "prepaidSplitMode": "bad_mode",
            },
            format="json",
        )
        self.assertEqual(bad.status_code, status.HTTP_400_BAD_REQUEST)
