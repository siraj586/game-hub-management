from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.reverse import reverse

from api.models import ResourceType, ResourceUnit, User
from .base import BaseAPITestCase

STRONG_PASSWORD = "Tr1cky-Passphrase-77"


class OwnerOnlyProfileTests(BaseAPITestCase):
    def test_staff_cannot_edit_own_profile(self):
        self.authenticate("staff")
        for payload in (
            {"email": "x@example.com"},
            {"username": "boss", "current_password": "password"},
            {"new_password": STRONG_PASSWORD, "current_password": "password"},
        ):
            response = self.client.patch(reverse("auth-me"), payload, format="json")
            self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN, payload)
        self.staff.refresh_from_db()
        self.assertEqual(self.staff.username, "staff")
        self.assertTrue(self.staff.check_password("password"))
        self.assertEqual(self.client.get(reverse("auth-me")).status_code, 200)

    def test_owner_new_token_works_and_old_one_does_not(self):
        self.authenticate("owner")
        response = self.client.patch(
            reverse("auth-me"),
            {
                "current_password": "password",
                "new_password": STRONG_PASSWORD,
                "confirm_password": STRONG_PASSWORD,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get(reverse("auth-me")).status_code, 401)
        self.client.credentials(HTTP_AUTHORIZATION="Token " + response.data["token"])
        self.assertEqual(self.client.get(reverse("auth-me")).status_code, 200)

    def test_mismatched_confirmation_is_rejected(self):
        self.authenticate("owner")
        response = self.client.patch(
            reverse("auth-me"),
            {
                "current_password": "password",
                "new_password": STRONG_PASSWORD,
                "confirm_password": STRONG_PASSWORD + "x",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("confirm_password", response.data)

    def test_owner_cannot_change_own_password_without_current_one(self):
        self.authenticate("owner")
        response = self.client.patch(
            f"/api/users/{self.owner.id}/", {"password": STRONG_PASSWORD}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertTrue(Token.objects.filter(key=self.owner_token.key).exists())

    def test_staff_old_token_stops_working_after_owner_resets_password(self):
        self.authenticate("owner")
        self.client.patch(
            f"/api/users/{self.staff.id}/", {"password": STRONG_PASSWORD}, format="json"
        )
        self.authenticate("staff")
        self.assertEqual(self.client.get(reverse("auth-me")).status_code, 401)

    def test_owner_can_rename_staff_but_not_to_a_taken_name(self):
        self.authenticate("owner")
        url = f"/api/users/{self.staff.id}/"
        self.assertEqual(self.client.patch(url, {"username": "OWNER"}, format="json").status_code, 400)
        self.assertEqual(self.client.patch(url, {"username": "sami"}, format="json").status_code, 200)
        self.assertTrue(User.objects.filter(username="sami").exists())


class PriceMatrixTests(BaseAPITestCase):
    TIERS = [
        {"id": "p3", "label": "3P", "price": "8.00"},
        {"id": "multi", "label": "4P", "price": "9.00"},
        {"id": "vip", "label": "VIP", "price": "10.00"},
        {"id": "vip_p3", "label": "VIP 3P", "price": "12.00"},
        {"id": "vip_p4", "label": "VIP 4P", "price": "14.00"},
    ]

    def make_unit(self, code, category):
        resource_type = ResourceType.objects.create(
            name=code,
            code=code,
            prefix=code,
            base_price="6.00",
            metadata={"category": category, "pricing_tiers": self.TIERS},
        )
        return ResourceUnit.objects.create(resource_type=resource_type, code=f"{code}-01")

    def test_every_console_combination_sets_its_own_rate(self):
        unit = self.make_unit("PS", "CONSOLE")
        self.authenticate("owner")
        started = self.client.post(
            "/api/sessions/", {"stationId": unit.code, "sessionType": "POST"}, format="json"
        )
        self.assertEqual(started.data["effectiveRate"], "6.00")
        url = f"/api/sessions/{started.data['id']}/change_tier/"
        for tier in self.TIERS:
            response = self.client.post(url, {"pricingTierId": tier["id"]}, format="json")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data["effectiveRate"], tier["price"])

    def test_non_console_keeps_vip_but_drops_controller_prices(self):
        unit = self.make_unit("PC", "PC")
        self.assertEqual([t["id"] for t in unit.resource_type.get_pricing_tiers()], ["vip"])
        self.authenticate("owner")
        response = self.client.post(
            "/api/sessions/",
            {"stationId": unit.code, "sessionType": "POST", "pricingTierId": "vip_p3"},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
