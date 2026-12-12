from django.http import FileResponse
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from api.backups import (
    BackupError,
    auto_detect_and_enable_sync_folder,
    backup_dir,
    create_backup,
    get_backup_schedule,
    get_sync_folder_config,
    list_backups,
    max_backups_to_keep,
    resolve_backup,
    restore_backup,
    set_backup_schedule,
    set_sync_folder_path,
    sync_backup_to_folder,
)
from api.models import AuditLog, User
from .permissions_view import IsOwner


def _audit_backup(user, description, name):
    AuditLog.objects.create(
        user=user,
        action_type=AuditLog.ACTION_UPDATE,
        resource_type="Backup",
        resource_name=name,
        description=description,
        metadata={"backup": name},
    )


class BackupListView(APIView):
    permission_classes = [IsOwner]

    def get(self, request):
        return Response(
            {
                "directory": str(backup_dir()),
                "backups": list_backups(),
                "sync_folder": get_sync_folder_config(),
                "schedule": get_backup_schedule(),
                "max_keep": max_backups_to_keep(),
            }
        )

    def post(self, request):
        path = create_backup()
        _audit_backup(request.user, "Created a database backup.", path.name)
        return Response(
            {"name": path.name, "sync_folder": get_sync_folder_config()},
            status=status.HTTP_201_CREATED,
        )


class BackupScheduleView(APIView):
    permission_classes = [IsOwner]

    def get(self, request):
        return Response({"schedule": get_backup_schedule()})

    def patch(self, request):
        try:
            schedule = set_backup_schedule(
                enabled=request.data.get("enabled"),
                hour=request.data.get("hour"),
                minute=request.data.get("minute"),
                time_str=request.data.get("time"),
            )
        except BackupError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        status_label = f"enabled at {schedule['time']}" if schedule["enabled"] else "disabled"
        _audit_backup(
            request.user,
            f"Updated automatic backup schedule ({status_label}).",
            "auto_backup_schedule",
        )
        return Response({"schedule": schedule})


class BackupSyncFolderView(APIView):
    permission_classes = [IsOwner]

    def patch(self, request):
        raw_path = request.data.get("path", "")
        try:
            config = set_sync_folder_path(raw_path)
        except BackupError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        _audit_backup(
            request.user,
            f"Updated backup sync folder to '{config['path'] or 'disabled'}'.",
            "sync_folder",
        )
        return Response({"sync_folder": config})


class BackupSyncNowView(APIView):
    permission_classes = [IsOwner]

    def post(self, request):
        config = get_sync_folder_config()
        if not config["enabled"]:
            return Response(
                {"error": "Backup sync folder is not configured."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        existing = list_backups()
        source = resolve_backup(existing[0]["name"]) if existing else create_backup()
        try:
            dest = sync_backup_to_folder(source, raise_on_error=True)
        except BackupError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        _audit_backup(request.user, f"Synced backup to {dest}.", source.name)
        return Response({"synced": source.name, "sync_folder": get_sync_folder_config(auto_enable=False)})


class BackupAutoDetectView(APIView):
    permission_classes = [IsOwner]

    def post(self, request):
        config = auto_detect_and_enable_sync_folder(force=True)
        if config["enabled"]:
            _audit_backup(
                request.user,
                f"Auto-detected Google Drive backup folder '{config['path']}'.",
                "sync_folder",
            )
        return Response({"sync_folder": config})


class BackupDownloadView(APIView):
    permission_classes = [IsOwner]

    def get(self, request, name):
        try:
            path = resolve_backup(name)
        except BackupError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        return FileResponse(path.open("rb"), as_attachment=True, filename=path.name)


class BackupRestoreView(APIView):
    permission_classes = [IsOwner]

    def post(self, request, name):
        try:
            safety_copy = restore_backup(name)
        except BackupError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        # The restored data may not contain the user who requested the restore.
        actor = (
            User.objects.filter(pk=request.user.pk).first()
            or User.objects.filter(role=User.ROLE_OWNER).first()
        )
        if actor:
            _audit_backup(actor, "Restored the database from a backup.", name)
        return Response({"restored": name, "safety_copy": safety_copy.name})
