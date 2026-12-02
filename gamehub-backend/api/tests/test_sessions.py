from decimal import Decimal
from datetime import timedelta
from rest_framework import status
from django.utils import timezone
from .base import BaseAPITestCase
from api.models import (
    AuditLog,
    CurrencySettings,
    InventoryCategory,
    InventoryItem,
    ResourceType,
    ResourceUnit,
    Session,
    SessionOrder,
)


class SessionViewSetTests(BaseAPITestCase):
    url = '/api/sessions/'

    def setUp(self):
        super().setUp()
        self.rt1 = ResourceType.objects.create(name="PC", code="PC_TYPE", prefix="PC", base_price=10.00)
        self.ru1 = ResourceUnit.objects.create(resource_type=self.rt1, code="PC-01")
        self.cat1 = InventoryCategory.objects.create(name="Drinks", code="DRK")
        self.item1 = InventoryItem.objects.create(category=self.cat1, name="Cola", sale_price=2.50, quantity_in_stock=1)

    def test_clear_activity_hides_ended_sessions_without_deleting(self):
        self.authenticate('owner')
        ended = Session.objects.create(customer_name="Done", resource_unit=self.ru1)
        ended.end_time = timezone.now()
        ended.final_cost = Decimal("7.00")
        ended.save()
        running = Session.objects.create(customer_name="Running", resource_unit=self.ru1)

        response = self.client.post(f'{self.url}clear_activity/')

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["hidden_count"], 1)
        self.assertEqual(Session.objects.count(), 2)
        ended.refresh_from_db()
        running.refresh_from_db()
        self.assertTrue(ended.metadata.get("hidden_from_activity"))
        self.assertFalse(running.metadata.get("hidden_from_activity"))

        analytics = self.client.get('/api/analytics/', {"period": "today"})
        self.assertEqual(analytics.data["completedRevenue"], 7.0)

    def test_clear_activity_requires_owner(self):
        self.authenticate('staff')
        response = self.client.post(f'{self.url}clear_activity/')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_create_session_no_permission(self):
        """Staff without can_start_session should get 403."""
        self.authenticate('staff')
        data = {"name": "John Doe", "stationId": "PC-01", "sessionType": Session.SESSION_POSTPAID}
        response = self.client.post(self.url, data)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_create_session(self):
        """Staff with can_start_session should be able to create a session."""
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')
        data = {"name": "John Doe", "stationId": "PC-01", "sessionType": Session.SESSION_POSTPAID}
        response = self.client.post(self.url, data)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Session.objects.count(), 1)
        self.assertEqual(response.data["name"], "John Doe")
        self.assertIn("live_cost", response.data)
        self.assertIn("elapsed_time", response.data)
        self.assertIn("effective_rate", response.data)
        self.assertIn("final_total", response.data)
        self.assertIn("paused_duration", response.data)

    def test_sessions_list_is_paginated(self):
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')
        Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )

        response = self.client.get(self.url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("results", response.data)
        self.assertEqual(response.data["count"], 1)

    def test_create_prepaid_session_local_amount_stores_usd(self):
        settings = CurrencySettings.get_solo()
        settings.local_currency_enabled = True
        settings.local_currency_code = "SYP"
        settings.local_currency_name = "Syrian Pound"
        settings.local_units_per_usd = Decimal("13800")
        settings.save()

        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')
        data = {
            "name": "John Doe",
            "stationId": "PC-01",
            "sessionType": Session.SESSION_PREPAID,
            "paymentCurrency": "SYP",
            "prepaidAmount": "27600",
        }
        response = self.client.post(self.url, data)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        session = Session.objects.get()
        self.assertEqual(session.prepaid_amount_usd, Decimal("2.00"))
        self.assertEqual(session.original_payment_currency, "SYP")
        self.assertEqual(session.original_payment_amount, Decimal("27600.00"))
        self.assertEqual(session.get_rental_cost(), Decimal("2.00"))

    def test_create_prepaid_session_rejects_missing_payment_currency(self):
        """Prepaid session without paymentCurrency must be rejected at create time."""
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')
        data = {
            "name": "John Doe",
            "stationId": "PC-01",
            "sessionType": Session.SESSION_PREPAID,
            "prepaidAmount": "10.00",
            # paymentCurrency deliberately omitted
        }
        response = self.client.post(self.url, data)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("paymentCurrency", response.data)
        self.assertEqual(Session.objects.count(), 0)

    def test_create_session_occupied(self):
        """Creating a session on an occupied station should fail with 400."""
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')
        Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )
        data = {"name": "Jane", "stationId": "PC-01", "sessionType": Session.SESSION_POSTPAID}
        response = self.client.post(self.url, data)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("stationId", response.data)

    def test_create_session_rejects_stopped_station(self):
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')
        self.ru1.status = ResourceUnit.STATUS_STOPPED
        self.ru1.save(update_fields=["status"])

        response = self.client.post(
            self.url,
            {"name": "John Doe", "stationId": "PC-01", "sessionType": Session.SESSION_POSTPAID},
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("resourceUnitId", response.data)

    def test_pause_resume_session(self):
        """Staff with pause/resume permissions can pause then resume a session."""
        self.authenticate('staff')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )

        pause_url = f'{self.url}{session.id}/pause/'
        resume_url = f'{self.url}{session.id}/resume/'

        response = self.client.post(pause_url)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

        self.grant_staff_permission(can_pause_session=True)
        response = self.client.post(pause_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertTrue(session.is_paused)
        self.assertIsNotNone(session.last_pause_time)

        response = self.client.post(resume_url)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

        self.grant_staff_permission(can_resume_session=True)
        response = self.client.post(resume_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertFalse(session.is_paused)
        self.assertIsNone(session.last_pause_time)

    def test_toggle_pause_remains_backward_compatible(self):
        self.grant_staff_permission(can_pause_session=True, can_resume_session=True)
        self.authenticate('staff')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )

        toggle_url = f'{self.url}{session.id}/toggle_pause/'
        self.assertEqual(self.client.post(toggle_url).status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertTrue(session.is_paused)
        self.assertEqual(self.client.post(toggle_url).status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertFalse(session.is_paused)

    def test_staff_cannot_override_session_pricing(self):
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')
        data = {
            "name": "John Doe",
            "stationId": "PC-01",
            "sessionType": Session.SESSION_POSTPAID,
            "pricePerHour": "1.00",
        }
        response = self.client.post(self.url, data)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_add_order(self):
        """Staff with can_add_session_order can add orders to sessions."""
        self.grant_staff_permission(can_add_session_order=True)
        self.authenticate('staff')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )

        add_order_url = f'{self.url}{session.id}/add_order/'
        data = {"inventoryItemId": self.item1.id, "quantity": 1}
        response = self.client.post(add_order_url, data)
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        self.item1.refresh_from_db()
        self.assertEqual(self.item1.quantity_in_stock, 0)
        self.assertEqual(session.orders.count(), 1)

        # Test insufficient stock
        response2 = self.client.post(add_order_url, data)
        self.assertEqual(response2.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("error", response2.data)

    def test_add_order_rejects_invalid_quantity_and_custom_staff_price(self):
        self.grant_staff_permission(can_add_session_order=True)
        self.authenticate('staff')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )
        add_order_url = f'{self.url}{session.id}/add_order/'

        invalid_quantity = self.client.post(
            add_order_url, {"inventoryItemId": self.item1.id, "quantity": 0}
        )
        self.assertEqual(invalid_quantity.status_code, status.HTTP_400_BAD_REQUEST)

        custom_price = self.client.post(
            add_order_url, {"name": "Manual", "price": "1.00", "quantity": 1}
        )
        self.assertEqual(custom_price.status_code, status.HTTP_403_FORBIDDEN)

    def test_end_session_rejects_missing_payment_currency(self):
        """Ending a session without paymentCurrency must be rejected with 400."""
        self.grant_staff_permission(can_end_session=True)
        self.authenticate('staff')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )
        end_url = f'{self.url}{session.id}/end/'
        response = self.client.post(end_url, {})
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("error", response.data)
        session.refresh_from_db()
        self.assertIsNone(session.end_time)

    def test_end_session_without_discount_permission(self):
        """Staff with can_end_session but NOT can_apply_discount cannot apply discounts."""
        self.grant_staff_permission(can_end_session=True, can_apply_discount=False)
        self.authenticate('staff')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )
        end_url = f'{self.url}{session.id}/end/'
        response = self.client.post(end_url, {"discount": "1.00", "paymentCurrency": "USD"})
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_end_session_with_discount(self):
        """Staff with both can_end_session and can_apply_discount can end with discount."""
        self.grant_staff_permission(can_end_session=True, can_apply_discount=True)
        self.authenticate('staff')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )
        end_url = f'{self.url}{session.id}/end/'
        response = self.client.post(end_url, {"discount": "1.00", "paymentCurrency": "USD"})

        session.refresh_from_db()
        self.assertIsNotNone(session.end_time)
        self.assertEqual(session.discount, Decimal("1.00"))
        self.assertEqual(session.final_cost, Decimal("0.00"))
        self.assertEqual(response.data["final_total"], "0.00")

    def test_backend_is_source_of_truth_for_final_billing(self):
        self.grant_staff_permission(can_end_session=True)
        self.authenticate('staff')
        session = Session.objects.create(
            customer_name="John",
            resource_unit=self.ru1,
            session_type=Session.SESSION_PREPAID,
            prepaid_amount_usd=Decimal("12.00"),
        )

        response = self.client.post(f'{self.url}{session.id}/end/', {"paymentCurrency": "USD"})

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertEqual(session.final_cost, Decimal("12.00"))
        self.assertEqual(response.data["final_total"], "12.00")
        self.assertEqual(response.data["payment_method"], "CASH")

    def test_end_session_rejects_negative_discount(self):
        self.grant_staff_permission(can_end_session=True, can_apply_discount=True)
        self.authenticate('staff')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )
        end_url = f'{self.url}{session.id}/end/'
        # paymentCurrency is present so the discount check is reached (order: discount first, then currency)
        response = self.client.post(end_url, {"discount": "-1.00", "paymentCurrency": "USD"})
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_session_sensitive_actions_create_audit_logs(self):
        self.grant_staff_permission(
            can_start_session=True,
            can_end_session=True,
            can_add_session_order=True,
            can_apply_discount=True,
        )
        self.authenticate('staff')

        create_response = self.client.post(
            self.url,
            {"name": "John Doe", "stationId": "PC-01", "sessionType": Session.SESSION_POSTPAID},
        )
        session_id = create_response.data["id"]
        self.client.post(
            f'{self.url}{session_id}/add_order/',
            {"inventoryItemId": self.item1.id, "quantity": 1},
        )
        self.client.post(f'{self.url}{session_id}/end/', {"discount": "1.00", "paymentCurrency": "USD"})

        descriptions = set(AuditLog.objects.values_list("description", flat=True))
        self.assertIn("Started session.", descriptions)
        self.assertIn("Added order to session.", descriptions)
        self.assertIn("Applied session discount.", descriptions)
        self.assertIn("Ended session.", descriptions)

    def test_owner_can_correct_completed_session_and_restore_order_stock(self):
        self.authenticate('owner')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )
        order = SessionOrder.objects.create(
            session=session,
            inventory_item=self.item1,
            item_name=self.item1.name,
            quantity=1,
            unit_price=self.item1.sale_price,
            unit_cost=self.item1.cost_price,
            total_price=Decimal("0.00"),
        )
        self.item1.quantity_in_stock = 0
        self.item1.save(update_fields=["quantity_in_stock"])
        session.end_session()

        response = self.client.post(
            f'{self.url}{session.id}/correct/',
            {
                "discount": "0.50",
                "removeOrderIds": [order.id],
                "reason": "Order was added to the wrong session",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.item1.refresh_from_db()
        session.refresh_from_db()
        self.assertEqual(self.item1.quantity_in_stock, 1)
        self.assertEqual(session.discount, Decimal("0.50"))
        self.assertEqual(session.orders.count(), 0)
        log = AuditLog.objects.filter(description__startswith="Corrected session.").latest("timestamp")
        self.assertEqual(log.metadata["reason"], "Order was added to the wrong session")
        self.assertIn("old_value", log.metadata)
        self.assertIn("new_value", log.metadata)

    def test_owner_can_correct_completed_session_details_and_historical_station(self):
        self.authenticate('owner')
        ru2 = ResourceUnit.objects.create(resource_type=self.rt1, code="PC-02")
        Session.objects.create(
            customer_name="Active", resource_unit=ru2, session_type=Session.SESSION_POSTPAID
        )
        end = timezone.now()
        start = end - timedelta(hours=2)
        session = Session.objects.create(
            customer_name="Old Name",
            resource_unit=self.ru1,
            session_type=Session.SESSION_POSTPAID,
            start_time=start,
        )
        session.end_session(ref_time=end)

        response = self.client.post(
            f'{self.url}{session.id}/correct/',
            {
                "name": "Corrected Name",
                "stationId": "PC-02",
                "startTime": start.isoformat(),
                "endTime": end.isoformat(),
                "discount": "5.00",
                "reason": "Moved to the right history station",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertEqual(session.customer_name, "Corrected Name")
        self.assertEqual(session.resource_unit, ru2)
        self.assertEqual(session.discount, Decimal("5.00"))
        self.assertEqual(session.final_duration_minutes, Decimal("120.00"))
        self.assertEqual(session.final_cost, Decimal("15.00"))

    def test_correct_session_rejects_active_session(self):
        self.authenticate('owner')
        session = Session.objects.create(
            customer_name="Active", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )

        response = self.client.post(
            f'{self.url}{session.id}/correct/',
            {"discount": "1.00", "reason": "Should not edit active sessions here"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.data["error"], "Only completed sessions can be corrected.")

    def test_correct_session_rejects_blank_end_time_for_completed_session(self):
        self.authenticate('owner')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )
        session.end_session()
        original_end_time = session.end_time

        response = self.client.post(
            f'{self.url}{session.id}/correct/',
            {"endTime": "", "reason": "Do not reopen completed sessions"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        session.refresh_from_db()
        self.assertEqual(session.end_time, original_end_time)

    def test_correct_session_rejects_moving_to_stopped_station(self):
        self.authenticate('owner')
        stopped = ResourceUnit.objects.create(
            resource_type=self.rt1, code="PC-STOP", status=ResourceUnit.STATUS_STOPPED
        )
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )
        session.end_session()

        response = self.client.post(
            f'{self.url}{session.id}/correct/',
            {"stationId": stopped.code, "reason": "Wrong station"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.data["error"], f"Station {stopped.code} is stopped.")

    def test_correct_session_updates_added_orders_stock_and_final_total(self):
        self.authenticate('owner')
        self.item1.quantity_in_stock = 4
        self.item1.save(update_fields=["quantity_in_stock"])
        item2 = InventoryItem.objects.create(
            category=self.cat1,
            name="Water",
            sale_price=Decimal("4.00"),
            quantity_in_stock=3,
        )
        end = timezone.now()
        start = end - timedelta(hours=1)
        session = Session.objects.create(
            customer_name="John",
            resource_unit=self.ru1,
            session_type=Session.SESSION_POSTPAID,
            start_time=start,
        )
        order = SessionOrder.objects.create(
            session=session,
            inventory_item=self.item1,
            item_name=self.item1.name,
            quantity=1,
            unit_price=self.item1.sale_price,
            unit_cost=self.item1.cost_price,
            total_price=Decimal("0.00"),
        )
        session.end_session(ref_time=end)

        response = self.client.post(
            f'{self.url}{session.id}/correct/',
            {
                "updateOrders": [{"orderId": order.id, "quantity": 3}],
                "addOrders": [{"inventoryItemId": item2.id, "quantity": 2}],
                "discount": "1.00",
                "reason": "Corrected item quantities",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.item1.refresh_from_db()
        item2.refresh_from_db()
        self.assertEqual(self.item1.quantity_in_stock, 2)
        self.assertEqual(item2.quantity_in_stock, 1)
        self.assertEqual(session.orders.count(), 2)
        self.assertEqual(session.final_duration_minutes, Decimal("60.00"))
        self.assertEqual(session.final_cost, Decimal("24.50"))

    def test_staff_cannot_correct_session(self):
        self.grant_staff_permission(can_end_session=True)
        self.authenticate('staff')
        session = Session.objects.create(
            customer_name="John", resource_unit=self.ru1, session_type=Session.SESSION_POSTPAID
        )

        response = self.client.post(
            f'{self.url}{session.id}/correct/',
            {"discount": "1.00", "reason": "test"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_extend_prepaid_session_by_hours(self):
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')
        planned_end = timezone.now() + timedelta(hours=1)
        session = Session.objects.create(
            customer_name="Prepaid Gamer",
            resource_unit=self.ru1,
            session_type=Session.SESSION_PREPAID,
            duration_hours=Decimal("1.00"),
            prepaid_amount_usd=Decimal("10.00"),
            original_payment_currency="USD",
            original_payment_amount=Decimal("10.00"),
            planned_end_time=planned_end,
        )

        response = self.client.post(
            f'{self.url}{session.id}/extend/',
            {"durationHours": "0.5"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertEqual(session.duration_hours, Decimal("1.50"))
        self.assertEqual(session.prepaid_amount_usd, Decimal("15.00"))
        self.assertEqual(session.original_payment_amount, Decimal("15.00"))
        self.assertEqual(session.planned_end_time, planned_end + timedelta(hours=0.5))
        self.assertTrue(
            AuditLog.objects.filter(
                resource_type="Session",
                description__startswith="Extended session by",
            ).exists()
        )

    def test_extend_prepaid_session_by_local_amount(self):
        settings = CurrencySettings.get_solo()
        settings.local_currency_enabled = True
        settings.local_currency_code = "SYP"
        settings.local_currency_name = "Syrian Pound"
        settings.local_units_per_usd = Decimal("10000")
        settings.save()

        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')
        planned_end = timezone.now() + timedelta(hours=1)
        prepaid = Session.objects.create(
            customer_name="Local Gamer",
            resource_unit=self.ru1,
            session_type=Session.SESSION_PREPAID,
            duration_hours=Decimal("1.00"),
            prepaid_amount_usd=Decimal("10.00"),
            original_payment_currency="SYP",
            original_payment_amount=Decimal("100000.00"),
            planned_end_time=planned_end,
        )

        response = self.client.post(
            f'{self.url}{prepaid.id}/extend/',
            {"prepaidAmount": "50000", "paymentCurrency": "SYP"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        prepaid.refresh_from_db()
        self.assertEqual(prepaid.duration_hours, Decimal("1.50"))
        self.assertEqual(prepaid.prepaid_amount_usd, Decimal("15.00"))
        self.assertEqual(prepaid.original_payment_amount, Decimal("150000.00"))

        # Reject postpaid and ended sessions
        ru2 = ResourceUnit.objects.create(resource_type=self.rt1, code="PC-02")
        postpaid = Session.objects.create(
            customer_name="Open Gamer", resource_unit=ru2, session_type=Session.SESSION_POSTPAID
        )
        post_resp = self.client.post(
            f'{self.url}{postpaid.id}/extend/',
            {"durationHours": "1"},
            format="json",
        )
        self.assertEqual(post_resp.status_code, status.HTTP_400_BAD_REQUEST)

        postpaid.end_session()
        ended_resp = self.client.post(
            f'{self.url}{postpaid.id}/extend/',
            {"durationHours": "1"},
            format="json",
        )
        self.assertEqual(ended_resp.status_code, status.HTTP_400_BAD_REQUEST)

    def test_convert_prepaid_session_to_open(self):
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')
        planned_end = timezone.now() + timedelta(hours=1)
        session = Session.objects.create(
            customer_name="Prepaid To Open",
            resource_unit=self.ru1,
            session_type=Session.SESSION_PREPAID,
            duration_hours=Decimal("1.00"),
            prepaid_amount_usd=Decimal("10.00"),
            planned_end_time=planned_end,
        )

        response = self.client.post(f'{self.url}{session.id}/convert_to_open/')

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertEqual(session.session_type, Session.SESSION_POSTPAID)
        self.assertIsNone(session.planned_end_time)
        self.assertIsNone(session.duration_hours)
        self.assertIsNone(session.prepaid_amount_usd)
        self.assertIn("converted_from_prepaid", session.metadata)
        self.assertEqual(
            session.metadata["converted_from_prepaid"]["previous_duration_hours"],
            "1.00",
        )
        self.assertTrue(
            AuditLog.objects.filter(
                resource_type="Session",
                description="Converted prepaid session to open-time (postpaid).",
            ).exists()
        )

    def test_transfer_active_session_updates_station_and_price(self):
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')

        rt_vip = ResourceType.objects.create(
            name="PS5 VIP", code="PS5", prefix="PS", base_price=Decimal("20.00")
        )
        ru_vip = ResourceUnit.objects.create(resource_type=rt_vip, code="PS-01")
        ru_occupied = ResourceUnit.objects.create(resource_type=rt_vip, code="PS-02")
        ru_stopped = ResourceUnit.objects.create(
            resource_type=rt_vip, code="PS-03", status=ResourceUnit.STATUS_STOPPED
        )
        Session.objects.create(
            customer_name="Other", resource_unit=ru_occupied, session_type=Session.SESSION_POSTPAID
        )

        session = Session.objects.create(
            customer_name="Moving Player",
            resource_unit=self.ru1,
            session_type=Session.SESSION_PREPAID,
            duration_hours=Decimal("2.00"),
            prepaid_amount_usd=Decimal("20.00"),
            planned_end_time=timezone.now() + timedelta(hours=2),
        )

        # Reject occupied station
        occ_resp = self.client.post(
            f'{self.url}{session.id}/transfer_station/',
            {"stationId": "PS-02"},
            format="json",
        )
        self.assertEqual(occ_resp.status_code, status.HTTP_400_BAD_REQUEST)

        # Reject stopped station
        stop_resp = self.client.post(
            f'{self.url}{session.id}/transfer_station/',
            {"stationId": "PS-03"},
            format="json",
        )
        self.assertEqual(stop_resp.status_code, status.HTTP_400_BAD_REQUEST)

        # Valid transfer to different device type updates station and price
        response = self.client.post(
            f'{self.url}{session.id}/transfer_station/',
            {"stationId": "PS-01", "reason": "Upgraded to VIP"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertEqual(session.resource_unit, ru_vip)
        self.assertEqual(session.effective_hourly_rate, Decimal("20.00"))
        self.assertEqual(session.prepaid_amount_usd, Decimal("40.00"))
        self.assertEqual(len(session.metadata.get("transfers", [])), 1)
        self.assertEqual(session.metadata["transfers"][0]["from_station"], "PC-01")
        self.assertEqual(session.metadata["transfers"][0]["to_station"], "PS-01")
        self.assertEqual(session.metadata["transfers"][0]["reason"], "Upgraded to VIP")
        self.assertTrue(
            AuditLog.objects.filter(
                resource_type="Session",
                description__startswith="Transferred session from PC-01 to PS-01.",
            ).exists()
        )

    def test_staff_can_start_session_with_server_pricing_tier(self):
        self.rt1.metadata = {
            "category": "CONSOLE",
            "pricing_tiers": [
                {"id": "multi", "label": "Multi (4P)", "price": "15.00"},
                {"id": "vip", "label": "VIP", "price": "25.00"},
            ]
        }
        self.rt1.save(update_fields=["metadata"])

        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')

        # Invalid tier is rejected
        bad_resp = self.client.post(
            self.url,
            {
                "name": "Bad Tier",
                "stationId": "PC-01",
                "sessionType": Session.SESSION_POSTPAID,
                "pricingTierId": "nonexistent",
            },
            format="json",
        )
        self.assertEqual(bad_resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("pricingTierId", bad_resp.data)

        # Valid server-defined tier works for staff without needing raw price override
        response = self.client.post(
            self.url,
            {
                "name": "Four Players",
                "stationId": "PC-01",
                "sessionType": Session.SESSION_PREPAID,
                "pricingTierId": "multi",
                "paymentCurrency": "USD",
                "prepaidAmount": "30.00",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        session = Session.objects.get(id=response.data["id"])
        self.assertEqual(session.effective_hourly_rate, Decimal("15.00"))
        self.assertEqual(session.duration_hours, Decimal("2.00"))
        self.assertEqual(response.data["pricingTier"]["id"], "multi")
        self.assertEqual(response.data["pricingTier"]["label"], "Multi (4P)")

    def test_change_session_pricing_tier_and_reset_to_standard(self):
        self.rt1.metadata = {
            "category": "CONSOLE",
            "pricing_tiers": [
                {"id": "multi", "label": "Multi (4P)", "price": "16.00"},
            ]
        }
        self.rt1.save(update_fields=["metadata"])

        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')

        session = Session.objects.create(
            customer_name="Switcher",
            resource_unit=self.ru1,
            session_type=Session.SESSION_PREPAID,
            duration_hours=Decimal("2.00"),
            prepaid_amount_usd=Decimal("20.00"),
            planned_end_time=timezone.now() + timedelta(hours=2),
        )

        # Switch to Multi (4P)
        resp1 = self.client.post(
            f'{self.url}{session.id}/change_tier/',
            {"pricingTierId": "multi"},
            format="json",
        )
        self.assertEqual(resp1.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertEqual(session.effective_hourly_rate, Decimal("16.00"))
        self.assertEqual(session.prepaid_amount_usd, Decimal("32.00"))
        self.assertEqual(resp1.data["pricingTier"]["id"], "multi")

        # Reset back to Standard (base_price = 10.00)
        resp2 = self.client.post(
            f'{self.url}{session.id}/change_tier/',
            {"pricingTierId": ""},
            format="json",
        )
        self.assertEqual(resp2.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertEqual(session.effective_hourly_rate, Decimal("10.00"))
        self.assertEqual(session.prepaid_amount_usd, Decimal("20.00"))
        self.assertIsNone(resp2.data["pricingTier"])
        self.assertEqual(len(session.metadata.get("tier_changes", [])), 2)

    def test_transfer_station_with_target_pricing_tier(self):
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')

        rt_ps5 = ResourceType.objects.create(
            name="PS5",
            code="PS5_T",
            prefix="PS5-",
            base_price=Decimal("10.00"),
            metadata={"pricing_tiers": [{"id": "multi", "label": "Multi (4P)", "price": "18.00"}]},
        )
        ru_ps5 = ResourceUnit.objects.create(resource_type=rt_ps5, code="PS5-01")
        session = Session.objects.create(
            customer_name="Mover",
            resource_unit=self.ru1,
            session_type=Session.SESSION_POSTPAID,
        )

        response = self.client.post(
            f'{self.url}{session.id}/transfer_station/',
            {"stationId": "PS5-01", "pricingTierId": "multi", "reason": "Joined by friends"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        session.refresh_from_db()
        self.assertEqual(session.resource_unit, ru_ps5)
        self.assertEqual(session.effective_hourly_rate, Decimal("18.00"))
        self.assertEqual(response.data["pricingTier"]["id"], "multi")

    def test_transfer_open_session_accumulates_segment_costs(self):
        """30m Ping Pong ($4/hr = $2) + 60m Billiards ($6/hr = $6) => $8 total with both segments."""
        self.grant_staff_permission(can_start_session=True, can_end_session=True)
        self.authenticate('staff')

        rt_pp = ResourceType.objects.create(
            name="Ping Pong", code="PP", prefix="PP-", base_price=Decimal("4.00")
        )
        ru_pp = ResourceUnit.objects.create(resource_type=rt_pp, code="PP-01")
        rt_bl = ResourceType.objects.create(
            name="Billiards", code="BL", prefix="BL-", base_price=Decimal("6.00")
        )
        ru_bl = ResourceUnit.objects.create(resource_type=rt_bl, code="BL-01")

        # Start session 30 minutes ago on Ping Pong
        started_at = timezone.now() - timedelta(minutes=30)
        session = Session.objects.create(
            customer_name="Segment Gamer",
            resource_unit=ru_pp,
            session_type=Session.SESSION_POSTPAID,
            start_time=started_at,
        )

        # Transfer now to Billiards -> locks ~30m Ping Pong (~$2.00)
        transfer_resp = self.client.post(
            f'{self.url}{session.id}/transfer_station/',
            {"stationId": "BL-01", "reason": "Switched to Billiards"},
            format="json",
        )
        self.assertEqual(transfer_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(transfer_resp.data["billingSegments"]), 2)
        self.assertEqual(transfer_resp.data["billingSegments"][0]["station"], "PP-01")
        self.assertAlmostEqual(
            float(transfer_resp.data["billingSegments"][0]["cost"]), 2.0, delta=0.05
        )

        # End session 60 minutes after transfer -> adds $6.00 for Billiards => ~$8.00 total
        session.refresh_from_db()
        end_ts = timezone.now() + timedelta(minutes=60)
        session.end_session(ref_time=end_ts)
        self.assertAlmostEqual(float(session.final_cost), 8.0, delta=0.05)

        segments = session.get_billing_segments(end_ts)
        self.assertEqual(len(segments), 2)
        self.assertEqual(segments[0]["station"], "PP-01")
        self.assertEqual(segments[1]["station"], "BL-01")
        self.assertAlmostEqual(float(segments[1]["cost"]), 6.0, delta=0.05)

    def test_change_tier_open_session_accumulates_separate_segment_costs(self):
        """30m at Standard 2P ($4/hr = $2) + switch to 4P ($6/hr) for 60m ($6) => $8 total on same station."""
        self.grant_staff_permission(can_start_session=True, can_end_session=True)
        self.authenticate('staff')

        rt_ps = ResourceType.objects.create(
            name="PS5",
            code="PS5_SPLIT",
            prefix="PS5-",
            base_price=Decimal("4.00"),
            metadata={"pricing_tiers": [{"id": "multi", "label": "Multi (4P)", "price": "6.00"}]},
        )
        ru_ps = ResourceUnit.objects.create(resource_type=rt_ps, code="PS5-01")

        session = Session.objects.create(
            customer_name="Friends",
            resource_unit=ru_ps,
            session_type=Session.SESSION_POSTPAID,
            start_time=timezone.now() - timedelta(minutes=30),
        )

        # Switch from Standard (2P, $4/hr) to Multi (4P, $6/hr) after 30 minutes
        resp = self.client.post(
            f'{self.url}{session.id}/change_tier/',
            {"pricingTierId": "multi"},
            format="json",
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(resp.data["billingSegments"]), 2)
        self.assertEqual(resp.data["billingSegments"][0]["station"], "PS5-01")
        self.assertIsNone(resp.data["billingSegments"][0]["pricingTier"])
        self.assertAlmostEqual(float(resp.data["billingSegments"][0]["cost"]), 2.0, delta=0.05)
        self.assertEqual(resp.data["billingSegments"][1]["pricingTier"], "Multi (4P)")

        # End 60 minutes later -> total should be $2 + $6 = $8
        session.refresh_from_db()
        end_ts = timezone.now() + timedelta(minutes=60)
        session.end_session(ref_time=end_ts)
        self.assertAlmostEqual(float(session.final_cost), 8.0, delta=0.05)
        segments = session.get_billing_segments(end_ts)
        self.assertEqual(len(segments), 2)
        self.assertAlmostEqual(float(segments[1]["cost"]), 6.0, delta=0.05)

    def test_bulk_start_creates_multiple_sessions_atomically(self):
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')

        ru2 = ResourceUnit.objects.create(resource_type=self.rt1, code="PC-02")
        ru3 = ResourceUnit.objects.create(resource_type=self.rt1, code="PC-03")
        ru_stopped = ResourceUnit.objects.create(
            resource_type=self.rt1, code="PC-04", status=ResourceUnit.STATUS_STOPPED
        )

        # Atomic failure when one station is stopped: zero sessions created
        bad_resp = self.client.post(
            f'{self.url}bulk_start/',
            {
                "name": "Team Alpha",
                "stationIds": ["PC-01", ru_stopped.code],
                "sessionType": Session.SESSION_PREPAID,
                "durationHours": "2",
            },
            format="json",
        )
        self.assertEqual(bad_resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Session.objects.count(), 0)

        # Valid bulk start across 3 stations creates all 3 with shared duration and group metadata
        response = self.client.post(
            f'{self.url}bulk_start/',
            {
                "name": "Team Alpha",
                "stationIds": ["PC-01", ru2.code, ru3.code],
                "sessionType": Session.SESSION_PREPAID,
                "durationHours": "2",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["count"], 3)
        self.assertEqual(Session.objects.count(), 3)
        self.assertEqual(response.data["sessions"][0]["deviceCategory"], "PC")
        self.assertTrue(response.data["sessions"][0]["metadata"].get("bulk_group"))
        self.assertTrue(
            AuditLog.objects.filter(description__startswith="Started 3 sessions together").exists()
        )

    def test_daily_session_numbering_resets_at_midnight_and_names_group_sessions(self):
        self.grant_staff_permission(can_start_session=True)
        self.authenticate('staff')

        ru2 = ResourceUnit.objects.create(resource_type=self.rt1, code="PC-02")
        ru3 = ResourceUnit.objects.create(resource_type=self.rt1, code="PC-03")
        ru4 = ResourceUnit.objects.create(resource_type=self.rt1, code="PC-04")
        ru5 = ResourceUnit.objects.create(resource_type=self.rt1, code="PC-05")

        # Yesterday's session must NOT affect today's counter (midnight reset)
        yesterday_session = Session.objects.create(
            customer_name="Yesterday",
            resource_unit=self.ru1,
            start_time=timezone.now() - timedelta(days=1),
            metadata={"daily_number": 9},
        )
        yesterday_session.end_session(ref_time=timezone.now() - timedelta(days=1, minutes=-30))

        # First session today (unnamed) -> Session 1 (dailyNumber = 1)
        r1 = self.client.post(
            self.url,
            {"stationId": "PC-01", "sessionType": Session.SESSION_POSTPAID},
            format="json",
        )
        self.assertEqual(r1.status_code, status.HTTP_201_CREATED)
        self.assertEqual(r1.data["dailyNumber"], 1)
        self.assertEqual(r1.data["name"], "Session 1")
        self.assertEqual(r1.data["autoNameKind"], "single")

        # Second session today (named) -> dailyNumber = 2 with custom name
        r2 = self.client.post(
            self.url,
            {"name": "Ahmad", "stationId": "PC-02", "sessionType": Session.SESSION_POSTPAID},
            format="json",
        )
        self.assertEqual(r2.status_code, status.HTTP_201_CREATED)
        self.assertEqual(r2.data["dailyNumber"], 2)
        self.assertEqual(r2.data["name"], "Ahmad")
        self.assertIsNone(r2.data["autoNameKind"])

        # Unnamed bulk start -> Group Session 1 with dailyNumbers 3 & 4
        r3 = self.client.post(
            f'{self.url}bulk_start/',
            {"stationIds": ["PC-03", "PC-04"], "sessionType": Session.SESSION_POSTPAID},
            format="json",
        )
        self.assertEqual(r3.status_code, status.HTTP_201_CREATED)
        self.assertEqual(r3.data["sessions"][0]["dailyNumber"], 3)
        self.assertEqual(r3.data["sessions"][0]["name"], "Group Session 1")
        self.assertEqual(r3.data["sessions"][0]["groupNumber"], 1)
        self.assertEqual(r3.data["sessions"][0]["autoNameKind"], "group")
        self.assertEqual(r3.data["sessions"][1]["dailyNumber"], 4)
        self.assertEqual(r3.data["sessions"][1]["name"], "Group Session 1")

        # Second unnamed bulk start -> Group Session 2 (end PC-03 & PC-04 or use PC-05 + ended)
        Session.objects.filter(resource_unit=ru3).update(end_time=timezone.now())
        r4 = self.client.post(
            f'{self.url}bulk_start/',
            {"stationIds": ["PC-03", "PC-05"], "sessionType": Session.SESSION_POSTPAID},
            format="json",
        )
        self.assertEqual(r4.status_code, status.HTTP_201_CREATED)
        self.assertEqual(r4.data["sessions"][0]["groupNumber"], 2)
        self.assertEqual(r4.data["sessions"][0]["name"], "Group Session 2")
        self.assertEqual(r4.data["sessions"][0]["dailyNumber"], 5)
        self.assertEqual(r4.data["sessions"][1]["dailyNumber"], 6)
