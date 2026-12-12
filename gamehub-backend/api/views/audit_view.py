from django.db import transaction
from django.db.models import Q
from django.utils.dateparse import parse_date
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from api.business_day import day_bounds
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

    def get_queryset(self):
        queryset = super().get_queryset()
        params = self.request.query_params

        search = (params.get("search") or params.get("q") or "").strip()
        if search:
            queryset = queryset.filter(
                Q(description__icontains=search)
                | Q(resource_name__icontains=search)
                | Q(resource_type__icontains=search)
                | Q(user__username__icontains=search)
            )

        action_type = (params.get("action_type") or "").strip().upper()
        if action_type:
            queryset = queryset.filter(action_type=action_type)

        username = (params.get("username") or "").strip()
        if username:
            queryset = queryset.filter(user__username__iexact=username)

        start_raw = (params.get("start") or "").strip()
        end_raw = (params.get("end") or "").strip()
        if start_raw:
            start_date = parse_date(start_raw)
            if not start_date:
                raise ValidationError({"start": "Use YYYY-MM-DD format."})
            start_dt, _ = day_bounds(start_date)
            queryset = queryset.filter(timestamp__gte=start_dt)
        if end_raw:
            end_date = parse_date(end_raw)
            if not end_date:
                raise ValidationError({"end": "Use YYYY-MM-DD format."})
            _, end_dt = day_bounds(end_date)
            queryset = queryset.filter(timestamp__lt=end_dt)

        return queryset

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
