import os
import sys

from django.apps import AppConfig
from django.db.backends.signals import connection_created


def _configure_sqlite_connection(sender, connection, **kwargs):
    """Enable WAL mode and busy_timeout on file-backed SQLite databases for
    crash resilience (power cuts) and multi-threaded Waitress concurrency."""
    if connection.vendor != "sqlite":
        return
    db_name = str(connection.settings_dict.get("NAME") or "")
    if not db_name or db_name == ":memory:" or "mode=memory" in db_name:
        return
    with connection.cursor() as cursor:
        cursor.execute("PRAGMA journal_mode=WAL;")
        cursor.execute("PRAGMA synchronous=NORMAL;")
        cursor.execute("PRAGMA busy_timeout=15000;")
        cursor.execute("PRAGMA foreign_keys=ON;")


def _is_serving_process():
    """Return True only in an actual serving process (not manage.py test/migrate/shell)."""
    argv = [arg.lower() for arg in sys.argv]
    management_cmds = {
        "test",
        "migrate",
        "makemigrations",
        "collectstatic",
        "shell",
        "check",
        "createsuperuser",
        "changepassword",
    }
    if any(cmd in argv for cmd in management_cmds):
        return False
    if "runserver" in argv and os.environ.get("RUN_MAIN") != "true":
        return False
    return True


class ApiConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "api"

    def ready(self):
        connection_created.connect(
            _configure_sqlite_connection,
            dispatch_uid="gamehub_configure_sqlite_wal",
        )
        if _is_serving_process():
            from api.backups import start_auto_backup_scheduler

            start_auto_backup_scheduler()
