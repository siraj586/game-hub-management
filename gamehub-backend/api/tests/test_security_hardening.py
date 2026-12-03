"""Login limits, token lifetime, password strength, default permissions, audit log."""
from datetime import timedelta

from django.test import override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory

from api.models import AuditLog, User
from api.throttles import LoginRateThrottle

from .base import BaseAPITestCase

STRONG_PASSWORD = "Gx7!harbour-lamp"


class LoginThrottleSpoofingTests(BaseAPITestCase):
    def setUp(self):
        super().setUp()
        self._original_rate = LoginRateThrottle.THROTTLE_RATES.get("login")
        LoginRateThrottle.THROTTLE_RATES["login"] = "3/min"

    def tearDown(self):
        LoginRateThrottle.THROTTLE_RATES["login"] = self._original_rate
        super().tearDown()

    def test_fake_forwarded_for_header_does_not_reset_the_limit(self):
        url = reverse("auth-login")
        payload = {"username": "owner", "password": "wrong"}
        for i in range(3):
            self.client.post(url, payload, format="json", HTTP_X_FORWARDED_FOR=f"10.0.0.{i}")

        response = self.client.post(
            url, payload, format="json", HTTP_X_FORWARDED_FOR="10.0.0.99"
        )
        self.assertEqual(response.status_code, status.HTTP_429_TOO_MANY_REQUESTS)


class TokenLifecycleTests(BaseAPITestCase):
    def login(self, password="password"):
        return self.client.post(
            reverse("auth-login"),
            {"username": "owner", "password": password},
            format="json",
        )

    def test_logout_revokes_the_token(self):
        self.authenticate("owner")
        response = self.client.post(reverse("auth-logout"))
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(Token.objects.filter(key=self.owner_token.key).exists())

        response = self.client.get(reverse("auth-me"))
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    @override_settings(TOKEN_TTL_HOURS=1)
    def test_expired_token_is_rejected(self):
        Token.objects.filter(pk=self.owner_token.pk).update(
            created=timezone.now() - timedelta(hours=2)
        )
        self.authenticate("owner")
        response = self.client.get(reverse("auth-me"))
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertFalse(Token.objects.filter(user=self.owner).exists())

    @override_settings(TOKEN_TTL_HOURS=1)
    def test_login_replaces_an_expired_token(self):
        Token.objects.filter(pk=self.owner_token.pk).update(
            created=timezone.now() - timedelta(hours=2)
        )
        response = self.login()
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertNotEqual(response.data["token"], self.owner_token.key)

    def test_changing_own_password_revokes_old_tokens(self):
        self.authenticate("owner")
        response = self.client.patch(
            reverse("auth-me"),
            {"current_password": "password", "new_password": STRONG_PASSWORD},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        new_key = response.data["token"]
        self.assertNotEqual(new_key, self.owner_token.key)
        self.assertEqual(list(Token.objects.filter(user=self.owner).values_list("key", flat=True)), [new_key])

    def test_owner_resetting_staff_password_logs_staff_out(self):
        self.authenticate("owner")
        response = self.client.patch(
            f"/api/users/{self.staff.id}/", {"password": STRONG_PASSWORD}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(Token.objects.filter(user=self.staff).exists())

    def test_disabling_staff_logs_staff_out(self):
        self.authenticate("owner")
        response = self.client.patch(
            f"/api/users/{self.staff.id}/", {"is_active": False}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(Token.objects.filter(user=self.staff).exists())


class PasswordStrengthTests(BaseAPITestCase):
    def test_weak_password_rejected_when_changing_own_password(self):
        self.authenticate("owner")
        for weak in ("123456", "password", "owner123"):
            response = self.client.patch(
                reverse("auth-me"),
                {"current_password": "password", "new_password": weak},
                format="json",
            )
            self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, weak)
            self.assertIn("new_password", response.data)
        self.assertTrue(Token.objects.filter(key=self.owner_token.key).exists())

    def test_weak_password_rejected_when_owner_creates_user(self):
        self.authenticate("owner")
        response = self.client.post(
            "/api/users/",
            {"username": "cashier", "password": "12345678", "role": User.ROLE_STAFF},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("password", response.data)

    def test_strong_password_accepted_when_owner_creates_user(self):
        self.authenticate("owner")
        response = self.client.post(
            "/api/users/",
            {"username": "cashier", "password": STRONG_PASSWORD, "role": User.ROLE_STAFF},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)

    def test_weak_password_rejected_at_first_time_setup(self):
        User.objects.all().delete()
        url = reverse("auth-bootstrap-register")
        weak = self.client.post(
            url, {"username": "boss", "password": "abc123", "shop_name": "Shop"}, format="json"
        )
        self.assertEqual(weak.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(User.objects.exists())

        strong = self.client.post(
            url, {"username": "boss", "password": STRONG_PASSWORD, "shop_name": "Shop"}, format="json"
        )
        self.assertEqual(strong.status_code, status.HTTP_201_CREATED)


class DefaultPermissionTests(BaseAPITestCase):
    def test_view_without_explicit_permission_requires_login(self):
        @api_view(["GET"])
        def unguarded(request):
            return Response({"ok": True})

        factory = APIRequestFactory()
        response = unguarded(factory.get("/unguarded/"))
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_public_endpoints_still_work_without_login(self):
        self.assertEqual(
            self.client.get(reverse("auth-bootstrap-status")).status_code, status.HTTP_200_OK
        )
        self.assertEqual(
            self.client.post(
                reverse("auth-login"),
                {"username": "owner", "password": "password"},
                format="json",
            ).status_code,
            status.HTTP_200_OK,
        )


class AuditLogIntegrityTests(BaseAPITestCase):
    def setUp(self):
        super().setUp()
        self.entry = AuditLog.objects.create(
            user=self.staff,
            action_type=AuditLog.ACTION_UPDATE,
            resource_type="Session",
            resource_name="PS-1",
            description="Ended session.",
        )

    def test_entries_cannot_be_edited_or_deleted(self):
        self.authenticate("owner")
        url = f"/api/audit-logs/{self.entry.id}/"
        self.assertEqual(
            self.client.patch(url, {"description": "nothing here"}, format="json").status_code,
            status.HTTP_405_METHOD_NOT_ALLOWED,
        )
        self.assertEqual(self.client.delete(url).status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        self.entry.refresh_from_db()
        self.assertEqual(self.entry.description, "Ended session.")

    def test_clearing_the_log_leaves_a_record(self):
        self.authenticate("owner")
        response = self.client.post("/api/audit-logs/clear_logs/")
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        remaining = list(AuditLog.objects.all())
        self.assertEqual(len(remaining), 1)
        self.assertEqual(remaining[0].user, self.owner)
        self.assertEqual(remaining[0].action_type, AuditLog.ACTION_DELETE)
        self.assertEqual(remaining[0].metadata["cleared_count"], 1)

    def test_staff_cannot_clear_the_log(self):
        self.grant_staff_permission(can_view_audit_logs=True)
        self.authenticate("staff")
        response = self.client.post("/api/audit-logs/clear_logs/")
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertTrue(AuditLog.objects.filter(pk=self.entry.pk).exists())
