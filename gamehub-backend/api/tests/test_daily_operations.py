import shutil
import tempfile
from datetime import datetime, time, timedelta
from decimal import Decimal
from io import BytesIO
from pathlib import Path

from django.test import override_settings
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.test import APITransactionTestCase

from api.business_day import business_date_of, business_today, day_bounds
from api.models import AuditLog, ResourceType, ResourceUnit, Session, User
from api.models.core_model import BusinessDaySettings, DailyReport
from .base import BaseAPITestCase

CLOSE_URL = "/api/daily-reports/close_day/"


class SessionFixtureMixin:
    def make_unit(self):
        resource_type = ResourceType.objects.create(
            name="PC", code="PC_TYPE", prefix="PC", base_price=10
        )
        return ResourceUnit.objects.create(resource_type=resource_type, code="PC-01")

    def make_ended(self, unit, end_time, cost="7.00", currency="USD", paid=None):
        session = Session.objects.create(customer_name="Done", resource_unit=unit)
        session.end_time = end_time
        session.final_cost = Decimal(cost)
        session.original_payment_currency = currency
        session.original_payment_amount = Decimal(paid or cost)
        session.exchange_rate = Decimal("1")
        session.save()
        return session


class BusinessDayTests(SessionFixtureMixin, BaseAPITestCase):
    def local(self, day, hour, minute=0):
        return timezone.make_aware(datetime.combine(day, time(hour, minute)))

    def test_midnight_boundary_splits_calendar_days_automatically(self):
        self.authenticate("owner")
        unit = self.make_unit()
        day = business_today() - timedelta(days=3)
        self.make_ended(unit, self.local(day, 23, 30), cost="7.00")
        self.make_ended(unit, self.local(day + timedelta(days=1), 0, 30), cost="3.00")

        response = self.client.get(
            "/api/analytics/",
            {"period": "custom", "start": day.isoformat(), "end": (day + timedelta(days=1)).isoformat()},
        )

        breakdown = {row["date"]: row["totalRevenue"] for row in response.data["dailyBreakdown"]}
        self.assertEqual(BusinessDaySettings.get_solo().start_hour, 0)
        self.assertEqual(breakdown[day.isoformat()], 7.0)
        self.assertEqual(breakdown[(day + timedelta(days=1)).isoformat()], 3.0)

    def test_auto_daily_reports_generate_for_past_days_without_manual_harvest(self):
        self.authenticate("owner")
        unit = self.make_unit()
        past_day = business_today() - timedelta(days=2)
        self.make_ended(unit, self.local(past_day, 15, 0), cost="12.50")
        self.make_ended(unit, timezone.now(), cost="4.00")  # Today should NOT be auto-closed yet

        response = self.client.get("/api/daily-reports/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        rows = response.data["results"] if isinstance(response.data, dict) else response.data
        by_date = {row["date"]: row for row in rows}
        self.assertIn(past_day.isoformat(), by_date)
        self.assertNotIn(business_today().isoformat(), by_date)
        self.assertEqual(by_date[past_day.isoformat()]["total_revenue"], "12.50")
        self.assertEqual(by_date[past_day.isoformat()]["closed_by"], "auto")

    def test_bounds_and_date_agree_at_the_boundary(self):
        day = business_today() - timedelta(days=1)
        start, end = day_bounds(day, start_hour=4)
        self.assertEqual(business_date_of(start, 4), day)
        self.assertEqual(business_date_of(end - timedelta(seconds=1), 4), day)
        self.assertEqual(business_date_of(end, 4), day + timedelta(days=1))

    def test_session_reports_whether_it_is_in_current_business_day(self):
        self.authenticate("owner")
        unit = self.make_unit()
        current = self.make_ended(unit, timezone.now())
        old = self.make_ended(unit, timezone.now() - timedelta(days=2))

        rows = {row["id"]: row for row in self.client.get("/api/sessions/").data["results"]}

        self.assertTrue(rows[current.id]["inCurrentBusinessDay"])
        self.assertFalse(rows[old.id]["inCurrentBusinessDay"])

    def test_sessions_scope_active_today_excludes_old_ended_sessions(self):
        self.authenticate("owner")
        unit = self.make_unit()
        active = Session.objects.create(customer_name="Active", resource_unit=unit)
        today_ended = self.make_ended(unit, timezone.now())
        old_ended = self.make_ended(unit, timezone.now() - timedelta(days=2))

        response = self.client.get("/api/sessions/", {"scope": "active_today"})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        ids = {row["id"] for row in response.data["results"]}
        self.assertIn(active.id, ids)
        self.assertIn(today_ended.id, ids)
        self.assertNotIn(old_ended.id, ids)

    def test_daily_reports_endpoint_is_paginated(self):
        self.authenticate("owner")
        unit = self.make_unit()
        for offset in (1, 2, 3):
            past_day = business_today() - timedelta(days=offset)
            self.make_ended(unit, self.local(past_day, 14, 0), cost="5.00")

        response = self.client.get("/api/daily-reports/", {"page": 1, "page_size": 2})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 3)
        self.assertEqual(len(response.data["results"]), 2)

        page2 = self.client.get("/api/daily-reports/", {"page": 2, "page_size": 2})
        self.assertEqual(page2.status_code, status.HTTP_200_OK)
        self.assertEqual(len(page2.data["results"]), 1)

    def test_audit_logs_support_filtering_and_pagination(self):
        self.authenticate("owner")
        today = business_today()
        old_day = today - timedelta(days=5)

        log1 = AuditLog.objects.create(
            user=self.owner,
            action_type="CREATE",
            resource_type="Station",
            resource_name="PS5-01",
            description="Created PS5 station",
        )
        log2 = AuditLog.objects.create(
            user=self.staff,
            action_type="DELETE",
            resource_type="Inventory",
            resource_name="Chips",
            description="Deleted snack item",
        )
        log3 = AuditLog.objects.create(
            user=self.owner,
            action_type="SECURITY",
            resource_type="User",
            resource_name="owner",
            description="Changed password",
        )
        AuditLog.objects.filter(pk=log2.pk).update(timestamp=self.local(old_day, 10, 0))
        AuditLog.objects.filter(pk__in=[log1.pk, log3.pk]).update(timestamp=self.local(today, 12, 0))

        # Filter by action_type
        resp_action = self.client.get("/api/audit-logs/", {"action_type": "DELETE"})
        self.assertEqual(resp_action.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_action.data["count"], 1)
        self.assertEqual(resp_action.data["results"][0]["id"], log2.id)

        # Filter by search query
        resp_search = self.client.get("/api/audit-logs/", {"search": "PS5"})
        self.assertEqual(resp_search.data["count"], 1)
        self.assertEqual(resp_search.data["results"][0]["id"], log1.id)

        # Filter by username
        resp_user = self.client.get("/api/audit-logs/", {"username": "staff"})
        self.assertEqual(resp_user.data["count"], 1)
        self.assertEqual(resp_user.data["results"][0]["id"], log2.id)

        # Filter by date range + pagination
        resp_date = self.client.get(
            "/api/audit-logs/",
            {"start": today.isoformat(), "end": today.isoformat(), "page": 1, "page_size": 1},
        )
        self.assertEqual(resp_date.data["count"], 2)
        self.assertEqual(len(resp_date.data["results"]), 1)

    def test_start_hour_is_validated_and_owner_only(self):
        url = "/api/business-day-settings/"
        self.authenticate("staff")
        self.assertEqual(self.client.get(url).status_code, status.HTTP_403_FORBIDDEN)

        self.authenticate("owner")
        self.assertEqual(
            self.client.patch(url, {"start_hour": 24}, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        response = self.client.patch(url, {"start_hour": 6}, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(BusinessDaySettings.get_solo().start_hour, 6)


class HarvestTests(SessionFixtureMixin, BaseAPITestCase):
    def setUp(self):
        super().setUp()
        self.authenticate("owner")
        self.unit = self.make_unit()
        self.today = business_today().isoformat()

    def close(self, **extra):
        return self.client.post(CLOSE_URL, {"date": self.today, **extra}, format="json")

    def test_cash_count_records_the_difference(self):
        self.make_ended(self.unit, timezone.now(), cost="10.00")

        response = self.close(counted_usd="8.50")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["actual_usd_received"], "10.00")
        self.assertEqual(response.data["counted_usd"], "8.50")
        self.assertEqual(response.data["usd_variance"], "-1.50")
        self.assertIsNone(response.data["local_variance"])
        self.assertEqual(response.data["closed_by"], "owner")

    def test_negative_cash_count_is_rejected(self):
        self.assertEqual(self.close(counted_usd="-1").status_code, status.HTTP_400_BAD_REQUEST)

    def test_future_day_cannot_be_closed(self):
        tomorrow = (business_today() + timedelta(days=1)).isoformat()
        response = self.client.post(CLOSE_URL, {"date": tomorrow}, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(DailyReport.objects.filter(date=tomorrow).exists())

    def test_closing_again_without_changes_is_a_conflict(self):
        self.make_ended(self.unit, timezone.now())
        self.assertEqual(self.close().status_code, status.HTTP_200_OK)
        self.assertEqual(self.close().status_code, status.HTTP_409_CONFLICT)

    def test_late_session_updates_report_and_keeps_the_old_figures(self):
        self.make_ended(self.unit, timezone.now(), cost="10.00")
        self.close(counted_usd="10.00")

        late = self.make_ended(self.unit, timezone.now(), cost="5.00")
        preview = self.client.get("/api/daily-reports/preview/", {"date": self.today})
        self.assertTrue(preview.data["already_closed"])
        self.assertTrue(preview.data["has_changes"])
        self.assertEqual(preview.data["total_revenue"], "15.00")

        response = self.close(counted_usd="15.00")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["total_revenue"], "15.00")
        self.assertEqual(response.data["usd_variance"], "0.00")
        revisions = response.data["metadata"]["revisions"]
        self.assertEqual(len(revisions), 1)
        self.assertEqual(revisions[0]["total_revenue"], "10.00")
        late.refresh_from_db()
        self.assertTrue(late.metadata.get("hidden_from_activity"))

    def test_preview_warns_about_running_sessions_and_changes_nothing(self):
        running = Session.objects.create(customer_name="Running", resource_unit=self.unit)

        response = self.client.get("/api/daily-reports/preview/", {"date": self.today})

        self.assertEqual(
            response.data["running_sessions"],
            [{"id": running.id, "name": "Running", "stationId": "PC-01"}],
        )
        self.assertFalse(response.data["already_closed"])
        self.assertFalse(DailyReport.objects.exists())

    def test_export_is_a_workbook_in_the_requested_range(self):
        self.make_ended(self.unit, timezone.now(), cost="10.00")
        self.close(counted_usd="9.00")
        DailyReport.objects.create(date=business_today() - timedelta(days=30))

        response = self.client.get(
            "/api/daily-reports/export/", {"start": self.today, "lang": "ar"}
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        sheet = load_workbook(BytesIO(response.content)).active
        rows = list(sheet.values)
        self.assertTrue(sheet.sheet_view.rightToLeft)
        self.assertEqual(rows[0][0], "التاريخ")
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[1][0], self.today)
        self.assertEqual(rows[1][3], 10.0)
        self.assertEqual(rows[1][8], -1.0)

    def test_reports_require_permission(self):
        self.authenticate("staff")
        for url in ("/api/daily-reports/export/", "/api/daily-reports/preview/"):
            self.assertEqual(self.client.get(url).status_code, status.HTTP_403_FORBIDDEN)


class HideSessionTests(SessionFixtureMixin, BaseAPITestCase):
    def setUp(self):
        super().setUp()
        self.unit = self.make_unit()
        self.session = self.make_ended(self.unit, timezone.now())
        self.url = f"/api/sessions/{self.session.id}/"

    def test_reason_is_required(self):
        self.authenticate("owner")
        response = self.client.delete(self.url, {"reason": "  "}, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.session.refresh_from_db()
        self.assertFalse(self.session.metadata.get("hidden_from_activity"))

    def test_hiding_keeps_the_revenue_and_records_the_reason(self):
        self.authenticate("owner")
        response = self.client.delete(self.url, {"reason": "Test entry"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.session.refresh_from_db()
        self.assertEqual(self.session.metadata["hidden_reason"], "Test entry")
        analytics = self.client.get("/api/analytics/", {"period": "today"})
        self.assertEqual(analytics.data["completedRevenue"], 7.0)
        self.assertTrue(AuditLog.objects.filter(description__contains="Test entry").exists())

    def test_running_session_cannot_be_hidden(self):
        self.authenticate("owner")
        running = Session.objects.create(customer_name="Running", resource_unit=self.unit)
        response = self.client.delete(
            f"/api/sessions/{running.id}/", {"reason": "x"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_staff_cannot_hide(self):
        self.authenticate("staff")
        response = self.client.delete(self.url, {"reason": "x"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)


class BackupTests(SessionFixtureMixin, APITransactionTestCase):
    url = "/api/backups/"

    def setUp(self):
        self.directory = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.directory, ignore_errors=True)
        override = override_settings(BACKUP_DIR=self.directory)
        override.enable()
        self.addCleanup(override.disable)

        self.owner = User.objects.create_user(
            username="owner", password="password", role=User.ROLE_OWNER
        )
        token = Token.objects.create(user=self.owner)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")

    def test_restore_brings_back_the_saved_data_and_keeps_a_safety_copy(self):
        unit = self.make_unit()
        kept = self.make_ended(unit, timezone.now())
        name = self.client.post(self.url).data["name"]

        kept.customer_name = "Changed after the backup"
        kept.save()
        added_later = self.make_ended(unit, timezone.now())

        response = self.client.post(f"{self.url}{name}/restore/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(Session.objects.get(pk=kept.pk).customer_name, "Done")
        self.assertFalse(Session.objects.filter(pk=added_later.pk).exists())
        kinds = {item["kind"] for item in self.client.get(self.url).data["backups"]}
        self.assertEqual(kinds, {"manual", "pre-restore"})

    def test_download_returns_the_file(self):
        name = self.client.post(self.url).data["name"]
        response = self.client.get(f"{self.url}{name}/download/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        content = b"".join(response.streaming_content)
        self.assertTrue(content.startswith(b"SQLite format 3"))

    def test_path_traversal_names_are_rejected(self):
        for name in ("..%2F..%2Fdb.sqlite3", "db.sqlite3", "gamehub-1-auto.sqlite3"):
            response = self.client.get(f"{self.url}{name}/download/")
            self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND, name)

    def test_a_file_that_is_not_a_database_is_not_restored(self):
        unit = self.make_unit()
        kept = self.make_ended(unit, timezone.now())
        fake = "gamehub-20260101-000000-manual.sqlite3"
        (Path(self.directory) / fake).write_bytes(b"not a database")

        response = self.client.post(f"{self.url}{fake}/restore/")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue(Session.objects.filter(pk=kept.pk).exists())

    def test_backups_are_owner_only(self):
        staff = User.objects.create_user(username="staff", password="password", role=User.ROLE_STAFF)
        token = Token.objects.create(user=staff)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")
        self.assertEqual(self.client.get(self.url).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.post(self.url).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(
            self.client.patch(f"{self.url}sync-folder/", {"path": ""}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_backup_sync_folder_copies_new_backups_automatically(self):
        sync_root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, sync_root, ignore_errors=True)

        patch_resp = self.client.patch(
            f"{self.url}sync-folder/",
            {"path": sync_root},
            format="json",
        )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        self.assertTrue(patch_resp.data["sync_folder"]["enabled"])
        synced_dir = Path(patch_resp.data["sync_folder"]["path"])
        self.assertTrue(synced_dir.is_dir())

        create_resp = self.client.post(self.url)
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        backup_name = create_resp.data["name"]
        self.assertTrue((synced_dir / backup_name).is_file())
        self.assertTrue(create_resp.data["sync_folder"]["last_sync_at"])

        # Disabling sync folder clears enabled flag cleanly
        disable_resp = self.client.patch(
            f"{self.url}sync-folder/",
            {"path": ""},
            format="json",
        )
        self.assertEqual(disable_resp.status_code, status.HTTP_200_OK)
        self.assertFalse(disable_resp.data["sync_folder"]["enabled"])

    def test_auto_detect_google_drive_folder_enables_sync_automatically(self):
        from unittest.mock import patch

        fake_drive = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, fake_drive, ignore_errors=True)

        with patch("api.backups.detect_google_drive_folders", return_value=[fake_drive]):
            get_resp = self.client.get(self.url)
            self.assertEqual(get_resp.status_code, status.HTTP_200_OK)
            sync_info = get_resp.data["sync_folder"]
            self.assertTrue(sync_info["enabled"])
            self.assertTrue(sync_info["auto_detected"])
            synced_dir = Path(sync_info["path"])
            self.assertTrue(synced_dir.is_dir())

            # Creating a backup automatically mirrors into the auto-detected Drive folder
            create_resp = self.client.post(self.url)
            self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
            self.assertTrue((synced_dir / create_resp.data["name"]).is_file())

    def test_owner_can_configure_auto_backup_schedule_and_respects_time(self):
        from unittest.mock import patch
        from api.backups import run_daily_backup_if_due

        # Default schedule is enabled at 00:00
        get_resp = self.client.get(self.url)
        self.assertEqual(get_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(get_resp.data["schedule"], {"enabled": True, "hour": 0, "minute": 0, "time": "00:00"})

        # Invalid hour/minute rejected
        self.assertEqual(
            self.client.patch(f"{self.url}schedule/", {"hour": 24, "minute": 0}, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertEqual(
            self.client.patch(f"{self.url}schedule/", {"hour": 22, "minute": 60}, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        # Owner sets auto backup to 23:30
        patch_resp = self.client.patch(
            f"{self.url}schedule/",
            {"enabled": True, "hour": 23, "minute": 30},
            format="json",
        )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_resp.data["schedule"]["time"], "23:30")

        # Before 23:30 -> does NOT create an auto backup
        before_dt = timezone.make_aware(datetime(2026, 12, 12, 22, 0))
        with patch("api.backups.timezone.localtime", return_value=before_dt):
            self.assertFalse(run_daily_backup_if_due(force_check=True))
        self.assertEqual(len(self.client.get(self.url).data["backups"]), 0)

        # At/after 23:30 -> creates one auto backup (and does not duplicate on second run)
        after_dt = timezone.make_aware(datetime(2026, 12, 12, 23, 35))
        with patch("api.backups.timezone.localtime", return_value=after_dt):
            self.assertTrue(run_daily_backup_if_due(force_check=True))
            self.assertFalse(run_daily_backup_if_due(force_check=True))
        backups = self.client.get(self.url).data["backups"]
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0]["kind"], "auto")

        # Disabled schedule skips backup even after time
        self.client.patch(f"{self.url}schedule/", {"enabled": False}, format="json")
        next_day_dt = timezone.make_aware(datetime(2026, 12, 13, 23, 45))
        with patch("api.backups.timezone.localtime", return_value=next_day_dt):
            self.assertFalse(run_daily_backup_if_due(force_check=True))

        # Staff cannot change backup schedule
        staff = User.objects.create_user(username="staff2", password="password", role=User.ROLE_STAFF)
        staff_token = Token.objects.create(user=staff)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {staff_token.key}")
        self.assertEqual(
            self.client.patch(f"{self.url}schedule/", {"hour": 1}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_backup_retention_keeps_only_latest_five_locally_and_in_sync_folder(self):
        from unittest.mock import patch

        sync_root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, sync_root, ignore_errors=True)
        patch_resp = self.client.patch(
            f"{self.url}sync-folder/",
            {"path": sync_root},
            format="json",
        )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        synced_dir = Path(patch_resp.data["sync_folder"]["path"])

        created_names = []
        base_dt = timezone.make_aware(datetime(2026, 12, 10, 12, 0, 0))
        for idx in range(7):
            mock_dt = base_dt + timedelta(minutes=idx)
            with patch("api.backups.timezone.localtime", return_value=mock_dt):
                resp = self.client.post(self.url)
                self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
                created_names.append(resp.data["name"])

        list_resp = self.client.get(self.url)
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(list_resp.data["max_keep"], 5)
        kept_names = [b["name"] for b in list_resp.data["backups"]]
        self.assertEqual(len(kept_names), 5)
        self.assertEqual(kept_names, list(reversed(created_names[-5:])))

        # Oldest 2 removed both locally and in the synced folder
        local_files = sorted(p.name for p in Path(self.directory).glob("*.sqlite3"))
        synced_files = sorted(p.name for p in synced_dir.glob("*.sqlite3"))
        self.assertEqual(len(local_files), 5)
        self.assertEqual(local_files, sorted(created_names[-5:]))
        self.assertEqual(synced_files, sorted(created_names[-5:]))
