"""Create, validate and restore copies of the SQLite database."""
import logging
import os
import re
import shutil
import sqlite3
import threading
import time
from datetime import datetime
from pathlib import Path

from django.conf import settings
from django.core.management import call_command
from django.db import connection
from django.utils import timezone

logger = logging.getLogger(__name__)

KIND_AUTO = "auto"
KIND_MANUAL = "manual"
KIND_PRE_RESTORE = "pre-restore"
SYNC_FLAG_KEY = "backup_sync_folder"

_NAME_PATTERN = re.compile(r"^gamehub-(\d{8}-\d{6})-(auto|manual|pre-restore)\.sqlite3$")
_REQUIRED_TABLES = {"api_session", "api_sale", "api_user", "api_dailyreport"}
_CHECK_INTERVAL_SECONDS = 600

_check_lock = threading.Lock()
_last_check = None


class BackupError(Exception):
    pass


def backup_dir():
    path = Path(settings.BACKUP_DIR)
    path.mkdir(parents=True, exist_ok=True)
    return path


def resolve_backup(name):
    """Map a client-supplied name to a file; the pattern rejects path traversal."""
    if not _NAME_PATTERN.match(name or ""):
        raise BackupError("Invalid backup name.")
    path = backup_dir() / name
    if not path.is_file():
        raise BackupError("Backup not found.")
    return path


def list_backups():
    backups = []
    for path in backup_dir().iterdir():
        match = _NAME_PATTERN.match(path.name)
        if not match or not path.is_file():
            continue
        created = datetime.strptime(match.group(1), "%Y%m%d-%H%M%S")
        backups.append(
            {
                "name": path.name,
                "kind": match.group(2),
                "size": path.stat().st_size,
                "created_at": timezone.make_aware(created).isoformat(),
            }
        )
    return sorted(backups, key=lambda item: item["created_at"], reverse=True)


def create_backup(kind=KIND_MANUAL):
    stamp = timezone.localtime().strftime("%Y%m%d-%H%M%S")
    target = backup_dir() / f"gamehub-{stamp}-{kind}.sqlite3"
    temp = target.with_suffix(".tmp")
    connection.ensure_connection()
    try:
        destination = sqlite3.connect(temp)
        try:
            connection.connection.backup(destination)
        finally:
            destination.close()
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)
    if kind in (KIND_AUTO, KIND_MANUAL):
        sync_backup_to_folder(target)
    return target


def _windows_drivefs_mount_paths():
    """Read Google Drive Desktop mount point from Windows Registry when available."""
    paths = []
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Google\DriveFS") as key:
            for value_name in ("MountPoint", "DefaultMountPoint"):
                try:
                    raw, _ = winreg.QueryValueEx(key, value_name)
                    if raw:
                        drive_root = Path(str(raw).rstrip("\\/") + ":/" if len(str(raw).strip(":\\/")) == 1 else str(raw))
                        for sub in ("My Drive", "ملفاتي", "Mon Drive", "Mi unidad"):
                            paths.append(drive_root / sub)
                except OSError:
                    continue
    except Exception:
        pass
    return paths


def detect_google_drive_folders():
    """Return existing local Google Drive Desktop sync folders if present."""
    if getattr(settings, "RUNNING_TESTS", False):
        return []

    home = Path.home()
    candidates = list(_windows_drivefs_mount_paths())
    for letter in "DEFGHIJKLMNOPQRSTUVWXYZ":
        for sub in ("My Drive", "ملفاتي", "Mon Drive", "Mi unidad"):
            candidates.append(Path(f"{letter}:/{sub}"))
    candidates.extend(
        [
            home / "Google Drive" / "My Drive",
            home / "Google Drive" / "ملفاتي",
            home / "Google Drive",
            home / "My Drive",
        ]
    )
    found = []
    seen = set()
    for candidate in candidates:
        try:
            if candidate.exists() and candidate.is_dir():
                resolved = str(candidate)
                if resolved.lower() not in seen:
                    seen.add(resolved.lower())
                    found.append(resolved)
        except OSError:
            continue
    return found


def auto_detect_and_enable_sync_folder(force=False):
    """Automatically configure the first writable detected Google Drive folder."""
    from api.models import FeatureFlag

    existing = FeatureFlag.objects.filter(key=SYNC_FLAG_KEY).first()
    if existing and not force:
        cfg = existing.config if isinstance(existing.config, dict) else {}
        if cfg.get("manually_disabled") or (existing.enabled and str(cfg.get("path") or "").strip()):
            return get_sync_folder_config(auto_enable=False)

    detected = detect_google_drive_folders()
    for candidate in detected:
        try:
            return set_sync_folder_path(candidate, auto_detected=True)
        except BackupError:
            continue
    return get_sync_folder_config(auto_enable=False)


def get_sync_folder_config(auto_enable=True):
    from api.models import FeatureFlag

    flag = FeatureFlag.objects.filter(key=SYNC_FLAG_KEY).first()
    if auto_enable and not flag:
        return auto_detect_and_enable_sync_folder(force=False)

    cfg = dict(flag.config) if (flag and isinstance(flag.config, dict)) else {}
    path = str(cfg.get("path") or "").strip()
    return {
        "enabled": bool(flag and flag.enabled and path),
        "path": path,
        "auto_detected": bool(cfg.get("auto_detected")),
        "last_sync_at": cfg.get("last_sync_at"),
        "last_sync_error": cfg.get("last_sync_error") or "",
        "detected_paths": detect_google_drive_folders(),
    }


def _target_sync_dir(base_path: Path) -> Path:
    if base_path.name.lower() == "gamehub-backups":
        return base_path
    return base_path / "GameHub-Backups"


def set_sync_folder_path(raw_path, auto_detected=False):
    from api.models import FeatureFlag

    cleaned = str(raw_path or "").strip()
    if not cleaned:
        FeatureFlag.objects.update_or_create(
            key=SYNC_FLAG_KEY,
            defaults={
                "enabled": False,
                "config": {
                    "path": "",
                    "auto_detected": False,
                    "manually_disabled": True,
                    "last_sync_at": None,
                    "last_sync_error": "",
                },
            },
        )
        return get_sync_folder_config(auto_enable=False)

    base_path = Path(os.path.expanduser(cleaned))
    if not base_path.is_absolute():
        raise BackupError("Please enter a full folder path (e.g. G:\\My Drive\\GameHub-Backups).")

    target_dir = _target_sync_dir(base_path)
    try:
        target_dir.mkdir(parents=True, exist_ok=True)
        probe = target_dir / ".gamehub-write-test"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
    except OSError as exc:
        raise BackupError(f"Cannot write to folder: {exc}") from exc

    existing = FeatureFlag.objects.filter(key=SYNC_FLAG_KEY).first()
    prev_cfg = dict(existing.config) if (existing and isinstance(existing.config, dict)) else {}
    FeatureFlag.objects.update_or_create(
        key=SYNC_FLAG_KEY,
        defaults={
            "enabled": True,
            "config": {
                "path": str(target_dir),
                "auto_detected": bool(auto_detected),
                "manually_disabled": False,
                "last_sync_at": prev_cfg.get("last_sync_at"),
                "last_sync_error": "",
            },
        },
    )
    return get_sync_folder_config(auto_enable=False)


def sync_backup_to_folder(source_path: Path, raise_on_error: bool = False):
    """Copy a backup sqlite file to the configured Google Drive / external sync folder."""
    from api.models import FeatureFlag

    try:
        flag = FeatureFlag.objects.filter(key=SYNC_FLAG_KEY).first()
        if not flag:
            auto_detect_and_enable_sync_folder(force=False)
            flag = FeatureFlag.objects.filter(key=SYNC_FLAG_KEY, enabled=True).first()
        elif not flag.enabled:
            return None
    except Exception:
        return None
    if not flag or not isinstance(flag.config, dict):
        return None
    raw_dir = str(flag.config.get("path") or "").strip()
    if not raw_dir:
        return None

    target_dir = _target_sync_dir(Path(raw_dir))
    dest = target_dir / source_path.name
    temp = dest.with_suffix(".tmp")
    try:
        target_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source_path, temp)
        temp.replace(dest)
        flag.config = {
            **flag.config,
            "path": str(target_dir),
            "last_sync_at": timezone.now().isoformat(),
            "last_sync_error": "",
        }
        flag.save(update_fields=["config"])
        return dest
    except OSError as exc:
        temp.unlink(missing_ok=True)
        logger.warning("Failed to sync backup to %s: %s", target_dir, exc)
        flag.config = {**flag.config, "last_sync_error": str(exc)}
        flag.save(update_fields=["config"])
        if raise_on_error:
            raise BackupError(f"Failed to sync backup to folder: {exc}") from exc
        return None


def validate_backup(path):
    try:
        source = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
        try:
            tables = {
                row[0]
                for row in source.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
            integrity = source.execute("PRAGMA integrity_check").fetchone()[0]
        finally:
            source.close()
    except sqlite3.DatabaseError as exc:
        raise BackupError("This file is not a valid database.") from exc
    if integrity != "ok":
        raise BackupError("This backup is damaged.")
    if not _REQUIRED_TABLES <= tables:
        raise BackupError("This file is not a GameHub backup.")


def restore_backup(name):
    """Replace the live database, first saving a copy of its current state."""
    path = resolve_backup(name)
    validate_backup(path)
    safety_copy = create_backup(KIND_PRE_RESTORE)
    connection.ensure_connection()
    source = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    try:
        source.backup(connection.connection)
    except sqlite3.OperationalError as exc:
        raise BackupError("The database is busy. Please try again.") from exc
    finally:
        source.close()
    # An older backup may predate the current schema.
    call_command("migrate", interactive=False, verbosity=0)
    return safety_copy


def prune_auto_backups():
    autos = [item for item in list_backups() if item["kind"] == KIND_AUTO]
    for item in autos[settings.AUTO_BACKUP_KEEP:]:
        (backup_dir() / item["name"]).unlink(missing_ok=True)


def run_daily_backup_if_due():
    """Make one automatic backup per calendar day, checking at most every 10 minutes."""
    global _last_check
    if not _check_lock.acquire(blocking=False):
        return
    try:
        current = time.monotonic()
        if _last_check is not None and current - _last_check < _CHECK_INTERVAL_SECONDS:
            return
        _last_check = current
        today = timezone.localdate().isoformat()
        already_done = any(
            item["kind"] == KIND_AUTO and item["created_at"].startswith(today)
            for item in list_backups()
        )
        if not already_done:
            create_backup(KIND_AUTO)
            prune_auto_backups()
    except Exception:
        # A failed backup must never break the request that triggered it.
        logger.exception("Automatic database backup failed")
    finally:
        _check_lock.release()
