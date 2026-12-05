from datetime import datetime, time as dt_time, timedelta
from decimal import Decimal
from django.utils import timezone
from rest_framework import status

from api.business_day import business_today
from api.models.core_model import BusinessDaySettings
from api.models import (
    AuditLog,
    CurrencySettings,
    DailyReport,
    InventoryCategory,
    InventoryItem,
    ResourceType,
    ResourceUnit,
    Sale,
    Session,
    SessionOrder,
)
from .base import BaseAPITestCase


class ComplexEdgeCaseTests(BaseAPITestCase):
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
            metadata={
                "category": "CONSOLE",
                "pricing_tiers": [
                    {"id": "multi", "label": "Multi (4P)", "price": "9.00"},
                    {"id": "vip", "label": "VIP", "price": "12.00"},
                ],
            },
        )
        self.bl_type = ResourceType.objects.create(
            name="Billiards",
            code="BL",
            prefix="BL-",
            pricing_strategy=ResourceType.PRICING_HOURLY,
            base_price=Decimal("12.00"),
            metadata={"category": "TABLE"},
        )
        self.pc1 = ResourceUnit.objects.create(resource_type=self.pc_type, code="PC-01", display_name="PC 1")
        self.pc2 = ResourceUnit.objects.create(resource_type=self.pc_type, code="PC-02", display_name="PC 2")
        self.pc3 = ResourceUnit.objects.create(resource_type=self.pc_type, code="PC-03", display_name="PC 3")
        self.ps1 = ResourceUnit.objects.create(resource_type=self.ps_type, code="PS-01", display_name="PS 1")
        self.bl1 = ResourceUnit.objects.create(resource_type=self.bl_type, code="BL-01", display_name="BL 1")

        self.cat_hot = InventoryCategory.objects.create(name="Hot Drinks", code="HOT_DRINKS")
        self.cat_cold = InventoryCategory.objects.create(name="Cold Drinks", code="COLD_DRINKS")
        self.coffee = InventoryItem.objects.create(
            category=self.cat_hot,
            name="Turkish Coffee",
            sale_price=Decimal("3.00"),
            cost_price=Decimal("0.00"),
            quantity_in_stock=0,
            track_stock=False,
        )
        self.cola = InventoryItem.objects.create(
            category=self.cat_cold,
            name="Cola Can",
            sale_price=Decimal("2.00"),
            cost_price=Decimal("0.80"),
            quantity_in_stock=5,
            track_stock=True,
        )

    def _enable_local_currency(self, rate="15000.000000", code="SYP"):
        settings = CurrencySettings.get_solo()
        settings.local_currency_enabled = True
        settings.local_currency_code = code
        settings.local_currency_name = "Syrian Pound"
        settings.local_units_per_usd = Decimal(rate)
        settings.save()
        return settings

    def test_1_multi_transfer_tier_change_pause_orders_discount_and_frozen_rate(self):
        """End-to-end financial accuracy across pause + tier change + transfer + orders + discount + frozen SYP rate."""
        self._enable_local_currency("15000.000000")
        self.authenticate("owner")

        # Start POSTPAID on PS-01 ($6/hr) backdated 80 minutes ago:
        # 30m standard PS-01 ($3.00) + 15m PAUSED ($0.00) + 20m Multi 4P ($3.00) + 15m Billiards ($3.00)
        start_ts = timezone.now() - timedelta(minutes=80)
        session = Session.objects.create(
            customer_name="VIP Customer",
            resource_unit=self.ps1,
            session_type=Session.SESSION_POSTPAID,
            start_time=start_ts,
            total_paused_ms=15 * 60 * 1000,  # 15m paused excluded from active time
        )

        # Backdate so first segment active time == 30 min (now - 80m = 80m elapsed - 15m paused = 65m;
        # instead simulate cleanly step-by-step using start_time adjustments):
        # Step A: At 30m active on PS-01 ($6/hr => $3.00), switch to Multi (4P) ($9/hr)
        session.start_time = timezone.now() - timedelta(minutes=45)  # 45m elapsed - 15m paused = 30m active
        session.save(update_fields=["start_time"])
        r_tier = self.client.post(
            f"/api/sessions/{session.id}/change_tier/",
            {"pricingTierId": "multi"},
            format="json",
        )
        self.assertEqual(r_tier.status_code, status.HTTP_200_OK)

        # Step B: Advance 20m active on PS-01 Multi ($9/hr => $3.00), transfer to Billiards BL-01 ($12/hr)
        session.refresh_from_db()
        session.start_time -= timedelta(minutes=20)
        session.save(update_fields=["start_time"])
        r_tr = self.client.post(
            f"/api/sessions/{session.id}/transfer_station/",
            {"stationId": "BL-01", "reason": "Switched to pool"},
            format="json",
        )
        self.assertEqual(r_tr.status_code, status.HTTP_200_OK)

        # Step C: Advance 15m active on BL-01 ($12/hr => $3.00)
        session.refresh_from_db()
        session.start_time -= timedelta(minutes=15)
        session.save(update_fields=["start_time"])

        # Add tracked Cola ($2, cost $0.80) + made-to-order Coffee ($3, cost $0)
        self.client.post(f"/api/sessions/{session.id}/add_order/", {"inventoryItemId": self.cola.id, "quantity": 1}, format="json")
        self.client.post(f"/api/sessions/{session.id}/add_order/", {"inventoryItemId": self.coffee.id, "quantity": 1}, format="json")

        # End with $1.50 discount paid in SYP at 15,000
        r_end = self.client.post(
            f"/api/sessions/{session.id}/end/",
            {"paymentCurrency": "SYP", "discount": "1.50"},
            format="json",
        )
        self.assertEqual(r_end.status_code, status.HTTP_200_OK)
        session.refresh_from_db()

        # Expected: play ($3 + $3 + $3 = $9) + orders ($2 + $3 = $5) - discount ($1.50) = $12.50
        self.assertAlmostEqual(float(session.final_cost), 12.50, delta=0.05)
        self.assertAlmostEqual(float(session.final_duration_minutes), 65.0, delta=0.2)
        self.assertEqual(session.original_payment_currency, "SYP")
        self.assertEqual(session.exchange_rate, Decimal("15000.000000"))
        self.assertAlmostEqual(float(session.original_payment_amount), float(session.final_cost) * 15000, delta=5.0)
        self.assertEqual(len(r_end.data["billingSegments"]), 3)

        # Change global exchange rate later to 25,000 — analytics MUST still use frozen rate (15,000)!
        self._enable_local_currency("25000.000000")
        an = self.client.get("/api/analytics/", {"period": "today", "source": "all"})
        self.assertEqual(an.status_code, status.HTTP_200_OK)
        self.assertAlmostEqual(an.data["revenueUsd"], float(session.final_cost), delta=0.05)
        self.assertAlmostEqual(an.data["trackedSalesRevenue"], 2.00, places=2)
        self.assertAlmostEqual(an.data["trackedSalesCost"], 0.80, places=2)
        self.assertAlmostEqual(an.data["madeToOrderRevenue"], 3.00, places=2)

    def test_2_prepaid_extend_transfer_convert_to_open_preserves_segments(self):
        """PREPAID -> extend -> transfer -> convert_to_open -> end must never lose closed segment cost."""
        self.authenticate("owner")
        # Start PREPAID 1h on PC-01 ($4/hr)
        r_start = self.client.post(
            "/api/sessions/",
            {
                "name": "Prepaid Gamer",
                "stationId": "PC-01",
                "sessionType": Session.SESSION_PREPAID,
                "durationHours": "1.00",
                "paymentCurrency": "USD",
                "prepaidAmount": "4.00",
            },
            format="json",
        )
        self.assertEqual(r_start.status_code, status.HTTP_201_CREATED)
        sid = r_start.data["id"]

        # Extend by 0.5h (+$2.00 => total $6.00, 1.5h)
        r_ext = self.client.post(f"/api/sessions/{sid}/extend/", {"durationHours": "0.5"}, format="json")
        self.assertEqual(r_ext.status_code, status.HTTP_200_OK)
        session = Session.objects.get(id=sid)
        self.assertEqual(session.prepaid_amount_usd, Decimal("6.00"))
        self.assertEqual(session.duration_hours, Decimal("1.50"))

        # Run 30m on PC-01 ($2.00), then transfer to PS-01 ($6/hr) => remaining 1.0h * $6 + $2 = $8.00
        session.start_time = timezone.now() - timedelta(minutes=30)
        session.save(update_fields=["start_time"])
        r_tr = self.client.post(f"/api/sessions/{sid}/transfer_station/", {"stationId": "PS-01"}, format="json")
        self.assertEqual(r_tr.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertAlmostEqual(float(session.prepaid_amount_usd), 8.00, delta=0.05)

        # Convert to Open (POSTPAID): must clear prepaid fields while keeping PC-01 $2.00 closed segment
        r_conv = self.client.post(f"/api/sessions/{sid}/convert_to_open/", {}, format="json")
        self.assertEqual(r_conv.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertEqual(session.session_type, Session.SESSION_POSTPAID)
        self.assertIsNone(session.prepaid_amount_usd)
        self.assertIsNone(session.planned_end_time)

        # Play 30m more on PS-01 ($6/hr => $3.00), then end => total $2.00 + $3.00 = $5.00
        session.start_time -= timedelta(minutes=30)
        session.save(update_fields=["start_time"])
        r_end = self.client.post(f"/api/sessions/{sid}/end/", {"paymentCurrency": "USD"}, format="json")
        self.assertEqual(r_end.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertAlmostEqual(float(session.final_cost), 5.00, delta=0.05)
        self.assertEqual(len(r_end.data["billingSegments"]), 2)

    def test_3_group_partial_early_end_and_discount_spillover_across_stations(self):
        """Early checkout on 1 station + group_end_all with discount exceeding 2nd station spills cleanly onto 3rd."""
        self._enable_local_currency("10000.000000")
        self.authenticate("owner")

        start_res = self.client.post(
            "/api/sessions/bulk_start/",
            {"stationIds": ["PC-01", "PC-02"], "sessionType": Session.SESSION_POSTPAID},
            format="json",
        )
        group_id = start_res.data["groupId"]
        s1_id, s2_id = start_res.data["sessions"][0]["id"], start_res.data["sessions"][1]["id"]

        add_res = self.client.post(
            "/api/sessions/group_add_station/",
            {"groupId": group_id, "stationId": "PS-01"},
            format="json",
        )
        s3_id = add_res.data["session"]["id"]

        # Backdate all 3 by 30 min: PC-01=$2, PC-02=$2, PS-01=$3
        Session.objects.filter(id__in=[s1_id, s2_id, s3_id]).update(
            start_time=timezone.now() - timedelta(minutes=30)
        )

        # Early checkout PC-01 in USD ($2.00)
        r_early = self.client.post(f"/api/sessions/{s1_id}/end/", {"paymentCurrency": "USD"}, format="json")
        self.assertEqual(r_early.status_code, status.HTTP_200_OK)
        s1_locked_cost = Session.objects.get(id=s1_id).final_cost

        # Group end remaining (PC-02 ~$2.00 + PS-01 ~$3.00 = ~$5.00) with $3.00 discount in SYP!
        # Discount must clamp PC-02 to $0.00 and spill remaining ~$1.00 onto PS-01 (~$2.00), leaving PC-01 untouched!
        r_group_end = self.client.post(
            "/api/sessions/group_end_all/",
            {"groupId": group_id, "paymentCurrency": "SYP", "discount": "3.00"},
            format="json",
        )
        self.assertEqual(r_group_end.status_code, status.HTTP_200_OK)

        s1 = Session.objects.get(id=s1_id)
        s2 = Session.objects.get(id=s2_id)
        s3 = Session.objects.get(id=s3_id)

        self.assertEqual(s1.final_cost, s1_locked_cost)
        self.assertEqual(s1.original_payment_currency, "USD")
        self.assertEqual(s2.final_cost, Decimal("0.00"))
        self.assertAlmostEqual(float(s3.final_cost), 2.00, delta=0.05)
        self.assertEqual(s2.original_payment_currency, "SYP")
        self.assertEqual(s3.original_payment_currency, "SYP")
        self.assertAlmostEqual(float(r_group_end.data["totalCost"]), float(s1.final_cost + s2.final_cost + s3.final_cost), places=2)

        # Calling group_end_all again must return 400
        r_again = self.client.post(
            "/api/sessions/group_end_all/",
            {"groupId": group_id, "paymentCurrency": "USD"},
            format="json",
        )
        self.assertEqual(r_again.status_code, status.HTTP_400_BAD_REQUEST)

    def test_4_heavy_discount_exceeding_playtime_preserves_analytics_conservation(self):
        """Even when discount > playtime, sessions + sales == all and neither goes negative."""
        self.authenticate("owner")
        today = business_today()
        sess = Session.objects.create(
            customer_name="Heavy Discount",
            resource_unit=self.pc1,
            discount=Decimal("7.00"),
            original_payment_currency="USD",
            original_payment_amount=Decimal("3.00"),
            exchange_rate=Decimal("1"),
        )
        sess.end_time = timezone.now()
        sess.final_cost = Decimal("3.00")  # $4 play + $6 coffee - $7 discount = $3
        sess.save()
        SessionOrder.objects.create(
            session=sess,
            inventory_item=self.coffee,
            item_name="Turkish Coffee",
            quantity=2,
            unit_price=Decimal("3.00"),
            unit_cost=Decimal("0.00"),
            total_price=Decimal("6.00"),
            is_made_to_order=True,
        )

        all_r = self.client.get("/api/analytics/", {"period": "day", "date": today.isoformat(), "source": "all"})
        sess_r = self.client.get("/api/analytics/", {"period": "day", "date": today.isoformat(), "source": "sessions"})
        sales_r = self.client.get("/api/analytics/", {"period": "day", "date": today.isoformat(), "source": "sales"})

        self.assertEqual(sess_r.data["completedRevenue"], 0.0)
        self.assertEqual(sales_r.data["completedRevenue"], 3.0)
        self.assertEqual(all_r.data["completedRevenue"], 3.0)
        self.assertEqual(
            sess_r.data["completedRevenue"] + sales_r.data["completedRevenue"],
            all_r.data["completedRevenue"],
        )

    def test_5_business_day_2am_boundary_and_daily_report_revision_after_correction(self):
        """2:30 AM session belongs to previous business day when start_hour=4; re-closing after correction stores revision."""
        bds = BusinessDaySettings.get_solo()
        bds.start_hour = 4
        bds.save()
        self.authenticate("owner")

        # Pick a completed day safely in the past
        biz_day = business_today() - timedelta(days=2)
        next_calendar_day = biz_day + timedelta(days=1)
        tz = timezone.get_current_timezone()
        at_230am = timezone.make_aware(datetime.combine(next_calendar_day, dt_time(2, 30)), tz)

        sess = Session.objects.create(
            customer_name="Night Owl",
            resource_unit=self.pc1,
            start_time=at_230am - timedelta(hours=1),
            end_time=at_230am,
            final_duration_minutes=Decimal("60.00"),
            final_cost=Decimal("4.00"),
            original_payment_currency="USD",
            original_payment_amount=Decimal("4.00"),
            exchange_rate=Decimal("1"),
        )

        # Must appear under biz_day, NOT next_calendar_day
        an_biz = self.client.get("/api/analytics/", {"period": "day", "date": biz_day.isoformat()})
        an_next = self.client.get("/api/analytics/", {"period": "day", "date": next_calendar_day.isoformat()})
        self.assertEqual(an_biz.data["completedRevenue"], 4.0)
        self.assertEqual(an_next.data["completedRevenue"], 0.0)

        # Close biz_day with cash count = $5.00 (variance +$1.00)
        close1 = self.client.post(
            "/api/daily-reports/close_day/",
            {"date": biz_day.isoformat(), "counted_usd": "5.00"},
            format="json",
        )
        self.assertEqual(close1.status_code, status.HTTP_200_OK)
        self.assertEqual(close1.data["usd_variance"], "1.00")

        # Re-closing with zero changes returns 409 Conflict
        dup_close = self.client.post(
            "/api/daily-reports/close_day/",
            {"date": biz_day.isoformat(), "counted_usd": "5.00"},
            format="json",
        )
        self.assertEqual(dup_close.status_code, status.HTTP_409_CONFLICT)

        # Owner corrects the session by adding 1 Cola ($2.00, cost $0.80)
        corr = self.client.post(
            f"/api/sessions/{sess.id}/correct/",
            {"reason": "Forgot cola", "addOrders": [{"inventoryItemId": self.cola.id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(corr.status_code, status.HTTP_200_OK)

        # Preview detects has_changes=True; re-closing records revision history!
        prev = self.client.get("/api/daily-reports/preview/", {"date": biz_day.isoformat()})
        self.assertTrue(prev.data["already_closed"])
        self.assertTrue(prev.data["has_changes"])

        close2 = self.client.post(
            "/api/daily-reports/close_day/",
            {"date": biz_day.isoformat(), "counted_usd": "6.00"},
            format="json",
        )
        self.assertEqual(close2.status_code, status.HTTP_200_OK)
        report = DailyReport.objects.get(date=biz_day)
        self.assertEqual(len(report.metadata.get("revisions", [])), 1)
        self.assertEqual(report.metadata["revisions"][0]["total_revenue"], "4.00")
        self.assertEqual(report.total_revenue, Decimal("6.00"))
        self.assertEqual(report.total_cost, Decimal("0.80"))

        # Future date close is rejected with 400
        future_day = business_today() + timedelta(days=2)
        bad_future = self.client.post(
            "/api/daily-reports/close_day/",
            {"date": future_day.isoformat()},
            format="json",
        )
        self.assertEqual(bad_future.status_code, status.HTTP_400_BAD_REQUEST)

    def test_6_mixed_four_type_standalone_sale_and_delete_stock_integrity(self):
        """Single sale mixing tracked + made-to-order + custom(cost>0) + custom(cost=0) + delete restores ONLY tracked."""
        self.authenticate("owner")
        res = self.client.post(
            "/api/sales/",
            {
                "paymentCurrency": "USD",
                "items": [
                    {"id": self.cola.id, "quantity": 2},                                         # $4, cost $1.60, tracked
                    {"id": self.coffee.id, "quantity": 2, "note": "Strong"},                      # $6, cost $0, mto
                    {"isCustom": True, "name": "Burger", "price": "5.00", "costPrice": "2.00", "quantity": 1},  # $5, cost $2, tracked
                    {"isCustom": True, "name": "Mint Tea", "price": "2.00", "quantity": 1},       # $2, cost $0, mto
                ],
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Decimal(str(res.data["total_price"])), Decimal("17.00"))
        self.assertEqual(Decimal(str(res.data["total_cost"])), Decimal("3.60"))

        self.cola.refresh_from_db()
        self.coffee.refresh_from_db()
        self.assertEqual(self.cola.quantity_in_stock, 3)
        self.assertEqual(self.coffee.quantity_in_stock, 0)

        an = self.client.get("/api/analytics/", {"period": "today", "source": "sales"})
        self.assertAlmostEqual(an.data["trackedSalesRevenue"], 9.00, places=2)   # Cola $4 + Burger $5
        self.assertAlmostEqual(an.data["trackedSalesCost"], 3.60, places=2)      # $1.60 + $2.00
        self.assertAlmostEqual(an.data["trackedSalesProfit"], 5.40, places=2)
        self.assertAlmostEqual(an.data["madeToOrderRevenue"], 8.00, places=2)    # Coffee $6 + Mint Tea $2
        self.assertEqual(an.data["madeToOrderQuantity"], 3)

        # Delete sale -> ONLY Cola stock restored to 5; coffee stays 0
        del_r = self.client.delete(f"/api/sales/{res.data['id']}/")
        self.assertEqual(del_r.status_code, status.HTTP_204_NO_CONTENT)
        self.cola.refresh_from_db()
        self.coffee.refresh_from_db()
        self.assertEqual(self.cola.quantity_in_stock, 5)
        self.assertEqual(self.coffee.quantity_in_stock, 0)

    def test_7_bulk_prepaid_edge_cases_dual_currency_tiny_amount_and_duplicates(self):
        """Bulk prepaid handles dual currency, rejects tiny un-splittable amounts, and rejects duplicate stations atomically."""
        self._enable_local_currency("10000.000000")
        self.authenticate("owner")

        # Tiny amount ($0.01 across 3 stations) -> 400, zero sessions created
        tiny = self.client.post(
            "/api/sessions/bulk_start/",
            {
                "stationIds": ["PC-01", "PC-02", "PC-03"],
                "sessionType": Session.SESSION_PREPAID,
                "prepaidAmount": "0.01",
                "paymentCurrency": "USD",
                "prepaidSplitMode": "total",
            },
            format="json",
        )
        self.assertEqual(tiny.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Session.objects.count(), 0)

        # Duplicate station -> 400, zero sessions created
        dup = self.client.post(
            "/api/sessions/bulk_start/",
            {"stationIds": ["PC-01", "PC-01"], "sessionType": Session.SESSION_POSTPAID},
            format="json",
        )
        self.assertEqual(dup.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Session.objects.count(), 0)

        # Dual currency SYP total split: 100,000 SYP across 2 stations (@ 10,000 SYP/USD = $10 total => $5 each)
        syp_res = self.client.post(
            "/api/sessions/bulk_start/",
            {
                "stationIds": ["PC-01", "PC-02"],
                "sessionType": Session.SESSION_PREPAID,
                "prepaidAmount": "100000",
                "paymentCurrency": "SYP",
                "prepaidSplitMode": "total",
            },
            format="json",
        )
        self.assertEqual(syp_res.status_code, status.HTTP_201_CREATED)
        usd_totals = [Decimal(str(s["prepaidAmountUsd"])) for s in syp_res.data["sessions"]]
        self.assertEqual(usd_totals, [Decimal("5.00"), Decimal("5.00")])

    def test_8_rbac_boundary_matrix_for_group_actions_and_discounts(self):
        """Granular staff permissions enforced strictly on group pause/resume, group remove, group end + discount."""
        self.authenticate("owner")
        start_res = self.client.post(
            "/api/sessions/bulk_start/",
            {"stationIds": ["PC-01", "PC-02"], "sessionType": Session.SESSION_POSTPAID},
            format="json",
        )
        group_id = start_res.data["groupId"]
        s1_id = start_res.data["sessions"][0]["id"]

        # Staff with ONLY can_pause_session
        self.grant_staff_permission(can_pause_session=True)
        self.authenticate("staff")

        self.assertEqual(
            self.client.post("/api/sessions/group_toggle_pause/", {"groupId": group_id, "action": "pause"}, format="json").status_code,
            status.HTTP_200_OK,
        )
        self.assertEqual(
            self.client.post("/api/sessions/group_toggle_pause/", {"groupId": group_id, "action": "resume"}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post("/api/sessions/group_remove_station/", {"sessionId": s1_id}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post("/api/sessions/group_end_all/", {"groupId": group_id, "paymentCurrency": "USD"}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Grant can_end_session WITHOUT can_apply_discount
        self.grant_staff_permission(can_end_session=True)
        # Discount rejected with 403
        self.assertEqual(
            self.client.post(
                "/api/sessions/group_end_all/",
                {"groupId": group_id, "paymentCurrency": "USD", "discount": "1.00"},
                format="json",
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        # Zero discount succeeds
        self.assertEqual(
            self.client.post(
                "/api/sessions/group_end_all/",
                {"groupId": group_id, "paymentCurrency": "USD", "discount": "0"},
                format="json",
            ).status_code,
            status.HTTP_200_OK,
        )

    def test_9_session_correction_rolls_back_atomically_on_insufficient_stock(self):
        """If any step inside session.correct() fails (e.g. insufficient stock), entire correction must roll back."""
        self.authenticate("owner")
        session = Session.objects.create(
            customer_name="Original Name",
            resource_unit=self.pc1,
            start_time=timezone.now() - timedelta(hours=1),
        )
        self.client.post(
            f"/api/sessions/{session.id}/add_order/",
            {"inventoryItemId": self.cola.id, "quantity": 1},
            format="json",
        )
        self.client.post(f"/api/sessions/{session.id}/end/", {"paymentCurrency": "USD"}, format="json")
        self.cola.refresh_from_db()
        self.assertEqual(self.cola.quantity_in_stock, 4)

        order = session.orders.first()
        # Attempt to rename customer AND increase Cola quantity to 100 (exceeds stock of 4!)
        bad_corr = self.client.post(
            f"/api/sessions/{session.id}/correct/",
            {
                "reason": "Impossible stock increase",
                "name": "Mutated Name Should Rollback",
                "updateOrders": [{"orderId": order.id, "quantity": 100}],
            },
            format="json",
        )
        self.assertEqual(bad_corr.status_code, status.HTTP_400_BAD_REQUEST)

        # Verify atomic rollback: name, order quantity, and stock are completely unchanged!
        session.refresh_from_db()
        order.refresh_from_db()
        self.cola.refresh_from_db()
        self.assertEqual(session.customer_name, "Original Name")
        self.assertEqual(order.quantity, 1)
        self.assertEqual(self.cola.quantity_in_stock, 4)

    def test_10_sqlite_wal_signal_configures_file_backed_database(self):
        """File-backed SQLite connections enable WAL mode and busy_timeout for offline crash resilience."""
        import sqlite3
        import tempfile
        from pathlib import Path
        from api.apps import _configure_sqlite_connection

        class _FakeConn:
            vendor = "sqlite"

            def __init__(self, path):
                self.settings_dict = {"NAME": str(path)}
                self._raw = sqlite3.connect(str(path))

            def cursor(self):
                class _CursorCtx:
                    def __init__(self, raw):
                        self._cur = raw.cursor()

                    def __enter__(self):
                        return self._cur

                    def __exit__(self, *args):
                        self._cur.close()

                return _CursorCtx(self._raw)

            def close(self):
                self._raw.close()

        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "offline_test.sqlite3"
            conn = _FakeConn(db_path)
            try:
                _configure_sqlite_connection(None, conn)
                with conn.cursor() as cur:
                    journal_mode = cur.execute("PRAGMA journal_mode;").fetchone()[0]
                    busy_timeout = cur.execute("PRAGMA busy_timeout;").fetchone()[0]
                self.assertEqual(journal_mode.lower(), "wal")
                self.assertEqual(busy_timeout, 15000)
            finally:
                conn.close()
