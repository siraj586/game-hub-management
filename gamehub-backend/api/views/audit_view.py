from django.db import transaction
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from api.models import AuditLog
from api.pagination import StandardResultsSetPagination
from api.serializers import AuditLogSerializer
from .permissions_view import PermissionByActionMixin, IsOwner, CanViewAuditLogs


class AuditLogViewSet(PermissionByActionMixin, viewsets.ReadOnlyModelViewSet):
    """Audit entries can be read but never edited or deleted one by one."""

    serializer_class = AuditLogSerializer
    queryset = AuditLog.objects.select_related("user").all()
    permission_classes = [IsOwner]
    pagination_class = StandardResultsSetPagination
    permission_action_map = {
        "list": [CanViewAuditLogs],
        "retrieve": [CanViewAuditLogs],
    }

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def clear_logs(self, request):
        cleared, _ = AuditLog.objects.all().delete()
        # Clearing is itself recorded, so the log can never be emptied silently.
        AuditLog.objects.create(
            user=request.user,
            action_type=AuditLog.ACTION_DELETE,
            resource_type="Audit Log",
            resource_name="Audit Log",
            description=f"Cleared the audit log ({cleared} entries deleted).",
            metadata={"cleared_count": cleared},
        )
        return Response(status=status.HTTP_204_NO_CONTENT)
