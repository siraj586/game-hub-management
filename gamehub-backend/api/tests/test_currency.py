from decimal import Decimal

from rest_framework import status

from api.currency import convert_money, frozen_rate_for_currency, local_to_usd, usd_to_local
from api.models import CurrencySettings
from .base import BaseAPITestCase


class CurrencySettingsTests(BaseAPITestCase):
    url = "/api/currency-settings/"

    def test_owner_can_update_exchange_rate(self):
        self.authenticate("owner")
        response = self.client.patch(
            self.url,
            {
                "local_currency_enabled": True,
                "local_currency_code": "SYP",
                "local_currency_name": "Syrian Pound",
                "local_units_per_usd": "13800",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        settings = CurrencySettings.get_solo()
        self.assertTrue(settings.local_currency_enabled)
        self.assertEqual(settings.local_currency_code, "SYP")
        self.assertEqual(settings.local_units_per_usd, Decimal("13800.000000"))

    def test_staff_cannot_update_exchange_rate(self):
        self.authenticate("staff")
        response = self.client.patch(
            self.url,
            {"local_currency_enabled": True, "local_units_per_usd": "13800"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_zero_or_negative_exchange_rate_is_rejected(self):
        self.authenticate("owner")
        for rate in ["0", "-1"]:
            response = self.client.patch(
                self.url,
                {
                    "local_currency_enabled": True,
                    "local_currency_code": "SYP",
                    "local_currency_name": "Syrian Pound",
                    "local_units_per_usd": rate,
                },
                format="json",
            )
            self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_conversion_helpers_use_decimal_manual_rate(self):
        settings = CurrencySettings.get_solo()
        settings.local_currency_enabled = True
        settings.local_currency_code = "SYP"
        settings.local_currency_name = "Syrian Pound"
        settings.local_units_per_usd = Decimal("13800")
        settings.save()

        self.assertEqual(local_to_usd(Decimal("27600"), settings), Decimal("2.00"))
        self.assertEqual(usd_to_local(Decimal("2"), settings), Decimal("27600.00"))
        self.assertEqual(
            convert_money(Decimal("27600"), "SYP", "USD", settings),
            Decimal("2.00"),
        )

    def test_frozen_rate_is_always_set_and_never_null(self):
        """Phase 2: exchange_rate must be 1 for USD and the configured rate for local."""
        settings = CurrencySettings.get_solo()

        # USD always → 1
        self.assertEqual(frozen_rate_for_currency("USD", settings), Decimal("1"))

        # No local currency configured → still 1
        self.assertEqual(frozen_rate_for_currency("SYP", settings), Decimal("1"))

        # Local currency configured
        settings.local_currency_enabled = True
        settings.local_currency_code = "SYP"
        settings.local_units_per_usd = Decimal("13800")
        settings.save()
        self.assertEqual(frozen_rate_for_currency("SYP", settings), Decimal("13800"))
        self.assertEqual(frozen_rate_for_currency("USD", settings), Decimal("1"))

    def test_sale_freezes_exchange_rate_on_creation(self):
        """Phase 2: a USD sale must write exchange_rate=1, not NULL."""
        from api.models import Sale, InventoryCategory, InventoryItem
        self.grant_staff_permission(can_create_standalone_sale=True)
        self.authenticate("staff")
        cat = InventoryCategory.objects.create(name="Test", code="TST")
        item = InventoryItem.objects.create(
            category=cat, name="Item", sale_price="1.00", quantity_in_stock=5
        )
        response = self.client.post(
            "/api/sales/",
            {"items": [{"id": item.id, "quantity": 1}], "paymentCurrency": "USD"},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        sale = Sale.objects.get()
        self.assertIsNotNone(sale.exchange_rate)
        self.assertEqual(sale.exchange_rate, Decimal("1"))

    def test_staff_can_use_conversion_calculator(self):
        settings = CurrencySettings.get_solo()
        settings.local_currency_enabled = True
        settings.local_currency_code = "SYP"
        settings.local_currency_name = "Syrian Pound"
        settings.local_units_per_usd = Decimal("13800")
        settings.save()

        self.authenticate("staff")
        response = self.client.post(
            f"{self.url}convert/",
            {"amount": "27600", "from_currency": "SYP", "to_currency": "USD"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(Decimal(response.data["converted_amount"]), Decimal("2.00"))

    def test_base_currency_can_be_set_to_syp_and_locks_after_transactions(self):
        from api.models import InventoryCategory, InventoryItem

        self.authenticate("owner")
        res = self.client.patch(
            self.url,
            {
                "base_currency_code": "SYP",
                "local_currency_enabled": True,
                "local_units_per_usd": "15000",
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["base_currency_code"], "SYP")
        self.assertEqual(res.data["comparison_currency_code"], "USD")
        self.assertTrue(res.data["can_change_base_currency"])

        # Conversion works both ways when base is SYP
        conv = self.client.post(
            f"{self.url}convert/",
            {"amount": "150000", "from_currency": "SYP", "to_currency": "USD"},
            format="json",
        )
        self.assertEqual(conv.status_code, status.HTTP_200_OK)
        self.assertEqual(Decimal(conv.data["converted_amount"]), Decimal("10.00"))

        # Record a sale in SYP -> base_currency_code becomes locked
        cat = InventoryCategory.objects.create(name="Cafe", code="CAFE")
        item = InventoryItem.objects.create(
            category=cat, name="Coffee", sale_price="15000.00", cost_price="6000.00", quantity_in_stock=20
        )
        sale_res = self.client.post(
            "/api/sales/",
            {"items": [{"id": item.id, "quantity": 1}], "paymentCurrency": "SYP"},
            format="json",
        )
        self.assertEqual(sale_res.status_code, status.HTTP_201_CREATED)

        # Attempting to switch base_currency_code to USD is rejected
        lock_res = self.client.patch(
            self.url,
            {"base_currency_code": "USD"},
            format="json",
        )
        self.assertEqual(lock_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("base_currency_code", lock_res.data)

        # Updating comparison exchange rate is still allowed after transactions exist
        rate_res = self.client.patch(
            self.url,
            {"local_currency_enabled": True, "local_units_per_usd": "16000"},
            format="json",
        )
        self.assertEqual(rate_res.status_code, status.HTTP_200_OK)
        self.assertFalse(rate_res.data["can_change_base_currency"])
        self.assertEqual(Decimal(rate_res.data["local_units_per_usd"]), Decimal("16000.000000"))

    def test_syp_bill_paid_in_usd_charges_the_exact_dollar_amount(self):
        """1,380,000 SYP at 13,800 SYP/USD must be exactly $100.00, not $99.36."""
        from api.models import InventoryCategory, InventoryItem, Sale

        self.authenticate("owner")
        res = self.client.patch(
            self.url,
            {
                "base_currency_code": "SYP",
                "local_currency_enabled": True,
                "local_units_per_usd": "13800",
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        cat = InventoryCategory.objects.create(name="Cafe", code="CAFE")
        item = InventoryItem.objects.create(
            category=cat, name="Bundle", sale_price="1380000.00", quantity_in_stock=5
        )
        sale_res = self.client.post(
            "/api/sales/",
            {"items": [{"id": item.id, "quantity": 1}], "paymentCurrency": "USD"},
            format="json",
        )
        self.assertEqual(sale_res.status_code, status.HTTP_201_CREATED)

        sale = Sale.objects.get()
        self.assertEqual(sale.paid_amount, Decimal("100.00"))
        # Converting the paid dollars back with the frozen rate gives the bill again.
        self.assertEqual(
            (sale.paid_amount / sale.exchange_rate).quantize(Decimal("0.01")),
            Decimal("1380000.00"),
        )

    def test_full_syp_hall_end_to_end_flow_with_large_amounts(self):
        from api.business_day import business_today
        from api.models import InventoryItem, Sale, Session

        self.authenticate("owner")

        # 1. Configure SYP as base currency + reference comparison rate (1 USD = 15,000 SYP)
        cfg_res = self.client.patch(
            self.url,
            {
                "base_currency_code": "SYP",
                "local_currency_enabled": True,
                "local_units_per_usd": "15000",
            },
            format="json",
        )
        self.assertEqual(cfg_res.status_code, status.HTTP_200_OK)

        # 2. Run initial bulk setup with SYP prices (no conversion / division should happen)
        setup_res = self.client.post(
            "/api/setup/bulk/",
            {
                "resource_types": [
                    {
                        "code": "PS5",
                        "name": "PlayStation 5",
                        "prefix": "PS-",
                        "pricing_strategy": "HOURLY",
                        "base_price": 25000,
                    }
                ],
                "resource_units": [
                    {"code": "PS-01", "resource_type_code": "PS5", "display_name": "PS5 1"}
                ],
                "inventory_categories": [{"code": "CAFE", "name": "Cafe"}],
                "inventory_items": [
                    {
                        "name": "Coffee",
                        "sale_price": 15000,
                        "cost_price": 6000,
                        "category_code": "CAFE",
                        "quantity_in_stock": 50,
                        "minimum_stock_level": 5,
                        "track_stock": True,
                    }
                ],
                "feature_flags": [{"key": "shop_name", "enabled": True, "config": {"name": "SYP Hall"}}],
            },
            format="json",
        )
        self.assertEqual(setup_res.status_code, status.HTTP_200_OK)
        coffee = InventoryItem.objects.get(name="Coffee")
        self.assertEqual(coffee.sale_price, Decimal("15000.00"))
        self.assertEqual(coffee.cost_price, Decimal("6000.00"))

        # 3. Start prepaid SYP session (50,000 SYP = 2 hours), add 1 coffee (15,000 SYP), end session
        start_res = self.client.post(
            "/api/sessions/",
            {
                "name": "Ali",
                "stationId": "PS-01",
                "sessionType": "PRE",
                "prepaidAmount": "50000",
                "paymentCurrency": "SYP",
            },
            format="json",
        )
        self.assertEqual(start_res.status_code, status.HTTP_201_CREATED)
        session_id = start_res.data["id"]
        self.assertEqual(start_res.data["durationHours"], 2.0)

        ord_res = self.client.post(
            f"/api/sessions/{session_id}/add_order/",
            {"inventoryItemId": coffee.id, "quantity": 1},
            format="json",
        )
        self.assertEqual(ord_res.status_code, status.HTTP_200_OK)

        end_res = self.client.post(
            f"/api/sessions/{session_id}/end/",
            {"discount": 0, "paymentCurrency": "SYP"},
            format="json",
        )
        self.assertEqual(end_res.status_code, status.HTTP_200_OK)
        session = Session.objects.get(id=session_id)
        self.assertEqual(session.final_cost, Decimal("65000.00"))
        self.assertEqual(session.original_payment_currency, "SYP")
        self.assertEqual(session.original_payment_amount, Decimal("65000.00"))
        self.assertEqual(session.exchange_rate, Decimal("1.000000"))

        # 4. Create standalone POS sale in SYP (2x Coffee = 30,000 SYP)
        sale_res = self.client.post(
            "/api/sales/",
            {"items": [{"id": coffee.id, "quantity": 2}], "paymentCurrency": "SYP"},
            format="json",
        )
        self.assertEqual(sale_res.status_code, status.HTTP_201_CREATED)
        sale = Sale.objects.get()
        self.assertEqual(sale.total_price, Decimal("30000.00"))
        self.assertEqual(sale.paid_amount, Decimal("30000.00"))
        self.assertEqual(sale.exchange_rate, Decimal("1.000000"))

        # 5. Record large SYP monthly expense (50,000,000 SYP) to verify precision widening
        exp_res = self.client.post(
            "/api/monthly-expenses/",
            {"month": f"{business_today():%Y-%m}-01", "rent": "50000000.00"},
            format="json",
        )
        self.assertEqual(exp_res.status_code, status.HTTP_200_OK)
        self.assertEqual(Decimal(exp_res.data["total"]), Decimal("50000000.00"))

        # 6. Verify Analytics reports everything accurately in SYP + comparison rate metadata
        ana_res = self.client.get("/api/analytics/", {"period": "today"})
        self.assertEqual(ana_res.status_code, status.HTTP_200_OK)
        self.assertEqual(ana_res.data["baseCurrency"], "SYP")
        self.assertEqual(ana_res.data["comparisonCurrency"], "USD")
        self.assertTrue(ana_res.data["comparisonEnabled"])
        self.assertEqual(ana_res.data["comparisonRate"], 15000.0)
        self.assertEqual(ana_res.data["revenueBase"], 95000.0)
        self.assertEqual(ana_res.data["actualUsdReceived"], 95000.0)
        self.assertEqual(ana_res.data["actualLocalReceived"], 0.0)
        self.assertEqual(ana_res.data["totalCost"], 18000.0)

        # 7. Verify the daily report figures + export in SYP
        from api.views.daily_report_view import _day_figures
        figures = _day_figures(business_today())
        self.assertEqual(figures["total_revenue"], Decimal("95000.00"))
        self.assertEqual(figures["actual_usd_received"], Decimal("95000.00"))

        export_res = self.client.get("/api/daily-reports/export/", {"lang": "ar"})
        self.assertEqual(export_res.status_code, status.HTTP_200_OK)
