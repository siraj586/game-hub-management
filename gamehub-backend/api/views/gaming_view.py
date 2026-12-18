from datetime import datetime, time as dt_time, timedelta
from decimal import Decimal, InvalidOperation, ROUND_DOWN
import uuid

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from api.business_day import business_today, day_bounds
from api.currency import (
    amount_in_payment_currency,
    convert_money,
    frozen_rate_for_currency,
    get_base_currency,
    get_currency_settings,
    round_money,
)
from api.models import (
    AuditLog,
    InventoryItem,
    ResourceType,
    ResourceUnit,
    Session,
    SessionOrder,
)
from api.pagination import StandardResultsSetPagination
from api.serializers import SessionSerializer
from api.serializers.gaming_serializer import SessionCreateSerializer
from .permissions_view import (
    CanAddSessionOrder,
    CanEndSession,
    CanManageSessions,
    CanPauseOrResumeSession,
    CanPauseSession,
    CanRemoveSessionOrder,
    CanResumeSession,
    CanStartSession,
    IsOwner,
    PermissionByActionMixin,
    has_any_staff_permission,
    has_staff_permission,
    is_owner_user,
)


class SessionViewSet(PermissionByActionMixin, viewsets.ModelViewSet):
    serializer_class = SessionSerializer
    permission_classes = [CanManageSessions]
    pagination_class = StandardResultsSetPagination
    permission_action_map = {
        "create": [CanStartSession],
        "bulk_start": [CanStartSession],
        "group_add_station": [CanStartSession],
        "group_remove_station": [CanManageSessions],
        "group_toggle_pause": [CanPauseOrResumeSession],
        "group_end_all": [CanEndSession],
        "pause": [CanPauseSession],
        "resume": [CanResumeSession],
        "toggle_pause": [CanPauseOrResumeSession],
        "end": [CanEndSession],
        "extend": [CanStartSession],
        "convert_to_open": [CanStartSession],
        "transfer_station": [CanStartSession],
        "change_tier": [CanStartSession],
        "add_order": [CanAddSessionOrder],
        "remove_order": [CanRemoveSessionOrder],
        "list": [CanManageSessions],
        "retrieve": [CanManageSessions],
        "update": [IsOwner],
        "partial_update": [IsOwner],
        "correct": [IsOwner],
        "destroy": [IsOwner],
        "clear_activity": [IsOwner],
    }

    def get_queryset(self):
        queryset = Session.objects.all().select_related(
            "resource_unit", "resource_unit__resource_type"
        ).prefetch_related("orders")
        if self.action == "list":
            scope = (self.request.query_params.get("scope") or "").strip().lower()
            if scope == "active_today":
                today_start, _ = day_bounds(business_today())
                queryset = queryset.filter(
                    Q(end_time__isnull=True) | Q(end_time__gte=today_start)
                )
        return queryset

    def _audit(self, action_type, resource_name, description, metadata=None):
        AuditLog.objects.create(
            user=self.request.user,
            action_type=action_type,
            resource_type="Session",
            resource_name=resource_name,
            description=description,
            metadata=metadata or {},
        )

    def _parse_positive_quantity(self, value):
        try:
            quantity = int(value)
        except (TypeError, ValueError):
            return None
        return quantity if quantity > 0 else None

    def _parse_money(self, value, field_name):
        try:
            amount = Decimal(str(value))
        except (InvalidOperation, ValueError, TypeError):
            return None, Response(
                {"error": f"{field_name} must be a valid amount."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if amount < 0:
            return None, Response(
                {"error": f"{field_name} cannot be negative."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return amount, None

    def _parse_datetime_value(self, value, field_name):
        parsed = parse_datetime(value or "")
        if not parsed:
            return None, Response(
                {"error": f"{field_name} must be a valid datetime."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if timezone.is_naive(parsed):
            parsed = timezone.make_aware(parsed, timezone.get_current_timezone())
        return parsed, None

    def _correction_snapshot(self, session):
        return {
            "customer_name": session.customer_name,
            "resource_unit_id": session.resource_unit_id,
            "start_time": session.start_time.isoformat() if session.start_time else None,
            "end_time": session.end_time.isoformat() if session.end_time else None,
            "discount": str(session.discount),
            "final_cost": str(session.final_cost) if session.final_cost is not None else None,
            "final_duration_minutes": (
                str(session.final_duration_minutes)
                if session.final_duration_minutes is not None
                else None
            ),
            "orders": [
                {
                    "id": order.id,
                    "inventory_item_id": order.inventory_item_id,
                    "quantity": order.quantity,
                    "unit_price": str(order.unit_price),
                    "unit_cost": str(order.unit_cost),
                }
                for order in session.orders.all()
            ],
        }

    def _recalculate_completed_session(self, session):
        if not session.end_time:
            session.final_cost = None
            session.final_duration_minutes = None
            session.save(update_fields=["final_cost", "final_duration_minutes"])
            return

        active_ms = session.get_active_ms(session.end_time)
        session.final_duration_minutes = (Decimal(active_ms) / Decimal(60000)).quantize(
            Decimal("0.01")
        )
        session.final_cost = session.get_live_cost(session.end_time)
        session.save(update_fields=["final_duration_minutes", "final_cost"])

    def _pause_session(self, session):
        if session.end_time:
            return Response(
                {"error": "Cannot pause an ended session."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if session.is_paused:
            return Response(
                {"error": "Session is already paused."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        session.is_paused = True
        session.last_pause_time = timezone.now()
        session.save(update_fields=["is_paused", "last_pause_time"])
        self._audit(
            AuditLog.ACTION_UPDATE,
            str(session),
            "Paused session.",
            {"session_id": session.id, "resource_unit_id": session.resource_unit_id},
        )
        return Response(self.get_serializer(session).data)

    def _resume_session(self, session):
        if session.end_time:
            return Response(
                {"error": "Cannot resume an ended session."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not session.is_paused:
            return Response(
                {"error": "Session is not paused."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if session.last_pause_time:
            session.total_paused_ms += int(
                (timezone.now() - session.last_pause_time).total_seconds() * 1000
            )
        session.is_paused = False
        session.last_pause_time = None
        session.save(update_fields=["is_paused", "last_pause_time", "total_paused_ms"])
        self._audit(
            AuditLog.ACTION_UPDATE,
            str(session),
            "Resumed session.",
            {
                "session_id": session.id,
                "resource_unit_id": session.resource_unit_id,
                "total_paused_ms": session.total_paused_ms,
            },
        )
        return Response(self.get_serializer(session).data)

    def update(self, request, *args, **kwargs):
        return Response(
            {"error": "Use the session correction endpoint with a reason."},
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    def partial_update(self, request, *args, **kwargs):
        return self.update(request, *args, **kwargs)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        """Hide an ended session with a reason; its revenue stays in analytics."""
        session = self.get_object()
        if not session.end_time:
            return Response(
                {"error": "End the session before removing it."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        reason = str(request.data.get("reason") or "").strip()
        if not reason:
            return Response(
                {"error": "A reason is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        session.metadata = {
            **session.metadata,
            "hidden_from_activity": True,
            "hidden_reason": reason,
            "hidden_by": request.user.username,
            "hidden_at": timezone.now().isoformat(),
        }
        session.save(update_fields=["metadata"])
        self._audit(
            AuditLog.ACTION_UPDATE,
            str(session),
            f"Hid session from Recent Activity. Reason: {reason}",
            {"session_id": session.id, "reason": reason},
        )
        return Response(self.get_serializer(session).data)

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def clear_activity(self, request):
        hidden_count = Session.hide_from_activity(
            Session.objects.filter(end_time__isnull=False)
        )
        self._audit(
            AuditLog.ACTION_UPDATE,
            "Recent Activity",
            f"Cleared Recent Activity ({hidden_count} sessions hidden).",
            {"hidden_count": hidden_count},
        )
        return Response({"hidden_count": hidden_count})

    def _calendar_day_bounds(self, ref_dt=None):
        now_local = timezone.localtime(ref_dt or timezone.now())
        local_day = now_local.date()
        tz = timezone.get_current_timezone()
        day_start = timezone.make_aware(datetime.combine(local_day, dt_time.min), tz)
        return day_start, day_start + timedelta(days=1), local_day

    def _next_daily_numbers(self, ref_dt=None):
        day_start, day_end, local_day = self._calendar_day_bounds(ref_dt)
        today_sessions = list(
            Session.objects.select_for_update()
            .filter(start_time__gte=day_start, start_time__lt=day_end)
            .only("id", "metadata")
        )
        max_daily = 0
        max_group = 0
        for s in today_sessions:
            meta = s.metadata or {}
            dnum = int(meta.get("daily_number") or 0)
            if dnum > max_daily:
                max_daily = dnum
            gnum = int((meta.get("bulk_group") or {}).get("group_number") or 0)
            if gnum > max_group:
                max_group = gnum
        next_daily = max(max_daily, len(today_sessions)) + 1
        next_group = max_group + 1
        return next_daily, next_group, local_day

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        has_pricing_override = any(
            request.data.get(field) not in (None, "", 0, "0")
            for field in ["pricePerHour", "fixedPrice"]
        )
        if has_pricing_override and not is_owner_user(request.user):
            return Response(
                {"error": "Only owners can override session pricing."},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = SessionCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        provided_name = (data.get("name") or "").strip()

        daily_number, _, local_day = self._next_daily_numbers()
        meta = dict(data.get("metadata") or {})
        meta["daily_number"] = daily_number
        meta["daily_date"] = local_day.isoformat()
        if not provided_name:
            meta["auto_name_kind"] = "single"
            customer_name = f"Session {daily_number}"
        else:
            customer_name = provided_name

        session = Session.objects.create(
            customer_name=customer_name,
            resource_unit=data["resource_unit"],
            session_type=data["sessionType"],
            custom_price_per_hour=data.get("pricePerHour"),
            fixed_price=data.get("fixedPrice"),
            prepaid_amount_usd=data.get("prepaid_amount_usd"),
            original_payment_currency=data.get("original_payment_currency", get_base_currency()),
            original_payment_amount=data.get("original_payment_amount"),
            duration_hours=data.get("durationHours"),
            planned_end_time=data.get("planned_end_time"),
            metadata=meta,
        )

        self._audit(
            AuditLog.ACTION_CREATE,
            str(session),
            "Started session.",
            {
                "session_id": session.id,
                "daily_number": daily_number,
                "resource_unit_id": session.resource_unit_id,
                "session_type": session.session_type,
            },
        )
        return Response(self.get_serializer(session).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def bulk_start(self, request):
        has_pricing_override = any(
            request.data.get(field) not in (None, "", 0, "0")
            for field in ["pricePerHour", "fixedPrice"]
        )
        if has_pricing_override and not is_owner_user(request.user):
            return Response(
                {"error": "Only owners can override session pricing."},
                status=status.HTTP_403_FORBIDDEN,
            )

        raw_station_ids = request.data.get("stationIds")
        if not isinstance(raw_station_ids, list) or not raw_station_ids:
            return Response(
                {"error": "Select at least one station to start."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        station_ids = []
        seen = set()
        for raw_code in raw_station_ids:
            code = str(raw_code or "").strip()
            if not code:
                continue
            if code in seen:
                return Response(
                    {"error": f"Duplicate station '{code}' in bulk start request."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            seen.add(code)
            station_ids.append(code)

        if not station_ids:
            return Response(
                {"error": "Select at least one station to start."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        prepaid_split_mode = str(request.data.get("prepaidSplitMode") or "total").strip().lower()
        if prepaid_split_mode not in ("total", "per_station"):
            return Response(
                {"error": "prepaidSplitMode must be 'total' or 'per_station'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_prepaid = request.data.get("prepaidAmount")
        per_station_prepaid = None
        if raw_prepaid not in (None, ""):
            try:
                total_prepaid = Decimal(str(raw_prepaid))
            except (InvalidOperation, ValueError, TypeError):
                return Response(
                    {"error": "prepaidAmount must be a valid amount."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if total_prepaid <= 0:
                return Response(
                    {"error": "Prepaid amount must be greater than 0."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if prepaid_split_mode == "total" and len(station_ids) > 1:
                n = len(station_ids)
                base_share = (total_prepaid / Decimal(n)).quantize(Decimal("0.01"), rounding=ROUND_DOWN)
                remainder_cents = int(((total_prepaid - base_share * n) * Decimal("100")).to_integral_value())
                if base_share <= 0 and remainder_cents <= 0:
                    return Response(
                        {"error": "Prepaid amount is too small to split across the selected stations."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                per_station_prepaid = [
                    base_share + (Decimal("0.01") if i < remainder_cents else Decimal("0.00"))
                    for i in range(n)
                ]
                if any(share <= 0 for share in per_station_prepaid):
                    return Response(
                        {"error": "Prepaid amount is too small to split across the selected stations."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            else:
                per_station_prepaid = [total_prepaid for _ in station_ids]

        shared_fields = {
            key: value
            for key, value in request.data.items()
            if key not in ("stationIds", "stationId", "resourceUnitId", "prepaidSplitMode")
        }
        next_daily, next_group, local_day = self._next_daily_numbers()
        is_group = len(station_ids) > 1
        group_id = uuid.uuid4().hex[:10] if is_group else None
        created_sessions = []

        for idx, station_code in enumerate(station_ids):
            item_payload = {**shared_fields, "stationId": station_code}
            if per_station_prepaid is not None:
                item_payload["prepaidAmount"] = str(per_station_prepaid[idx])
            serializer = SessionCreateSerializer(data=item_payload)
            serializer.is_valid(raise_exception=True)
            data = serializer.validated_data
            provided_name = (data.get("name") or "").strip()
            daily_number = next_daily + idx
            meta = dict(data.get("metadata") or {})
            meta["daily_number"] = daily_number
            meta["daily_date"] = local_day.isoformat()
            if group_id:
                meta["bulk_group"] = {
                    "group_id": group_id,
                    "group_number": next_group,
                    "count": len(station_ids),
                    "stations": station_ids,
                }

            if not provided_name:
                if is_group:
                    meta["auto_name_kind"] = "group"
                    customer_name = f"Group Session {next_group}"
                else:
                    meta["auto_name_kind"] = "single"
                    customer_name = f"Session {daily_number}"
            else:
                customer_name = provided_name

            session = Session.objects.create(
                customer_name=customer_name,
                resource_unit=data["resource_unit"],
                session_type=data["sessionType"],
                custom_price_per_hour=data.get("pricePerHour"),
                fixed_price=data.get("fixedPrice"),
                prepaid_amount_usd=data.get("prepaid_amount_usd"),
                original_payment_currency=data.get("original_payment_currency", get_base_currency()),
                original_payment_amount=data.get("original_payment_amount"),
                duration_hours=data.get("durationHours"),
                planned_end_time=data.get("planned_end_time"),
                metadata=meta,
            )

            created_sessions.append(session)

        self._audit(
            AuditLog.ACTION_CREATE,
            f"Bulk Start ({len(created_sessions)} stations)",
            f"Started {len(created_sessions)} sessions together: {', '.join(station_ids)}.",
            {
                "group_id": group_id,
                "station_ids": station_ids,
                "session_ids": [s.id for s in created_sessions],
            },
        )
        return Response(
            {
                "groupId": group_id,
                "count": len(created_sessions),
                "sessions": self.get_serializer(created_sessions, many=True).data,
            },
            status=status.HTTP_201_CREATED,
        )

    def _get_group_sessions_qs(self, group_id):
        return (
            self.get_queryset()
            .filter(metadata__bulk_group__group_id=group_id)
            .order_by("id")
        )

    def _sync_group_metadata(self, group_id, sessions_list):
        station_codes = [s.resource_unit.code for s in sessions_list]
        for s in sessions_list:
            meta = dict(s.metadata or {})
            bg = dict(meta.get("bulk_group") or {})
            bg["group_id"] = group_id
            bg["count"] = len(sessions_list)
            bg["stations"] = station_codes
            meta["bulk_group"] = bg
            s.metadata = meta
            s.save(update_fields=["metadata"])

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def group_add_station(self, request):
        group_id = str(request.data.get("groupId") or "").strip()
        station_code = str(request.data.get("stationId") or "").strip()
        pricing_tier_id = str(request.data.get("pricingTierId") or "").strip()
        if not group_id:
            return Response({"error": "groupId is required."}, status=status.HTTP_400_BAD_REQUEST)
        if not station_code:
            return Response({"error": "stationId is required."}, status=status.HTTP_400_BAD_REQUEST)

        siblings = list(self._get_group_sessions_qs(group_id))
        active_siblings = [s for s in siblings if s.end_time is None]
        if not active_siblings:
            return Response(
                {"error": "No active group session found for this groupId."},
                status=status.HTTP_404_NOT_FOUND,
            )

        template = active_siblings[0]
        template_bg = (template.metadata or {}).get("bulk_group") or {}
        session_type = request.data.get("sessionType") or template.session_type
        create_payload = {
            "stationId": station_code,
            "sessionType": session_type,
            "pricingTierId": pricing_tier_id or None,
        }
        if session_type == Session.SESSION_PREPAID:
            if request.data.get("durationHours") not in (None, ""):
                create_payload["durationHours"] = request.data.get("durationHours")
            elif template.duration_hours:
                create_payload["durationHours"] = template.duration_hours

        serializer = SessionCreateSerializer(data=create_payload)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        daily_number, _, local_day = self._next_daily_numbers()
        meta = dict(data.get("metadata") or {})
        meta["daily_number"] = daily_number
        meta["daily_date"] = local_day.isoformat()
        if (template.metadata or {}).get("auto_name_kind"):
            meta["auto_name_kind"] = template.metadata["auto_name_kind"]
        meta["bulk_group"] = {
            "group_id": group_id,
            "group_number": template_bg.get("group_number"),
            "count": len(siblings) + 1,
            "stations": [s.resource_unit.code for s in siblings] + [data["resource_unit"].code],
        }

        new_session = Session.objects.create(
            customer_name=template.customer_name,
            resource_unit=data["resource_unit"],
            session_type=data["sessionType"],
            custom_price_per_hour=data.get("pricePerHour"),
            fixed_price=data.get("fixedPrice"),
            prepaid_amount_usd=data.get("prepaid_amount_usd"),
            original_payment_currency=data.get("original_payment_currency", get_base_currency()),
            original_payment_amount=data.get("original_payment_amount"),
            duration_hours=data.get("durationHours"),
            planned_end_time=data.get("planned_end_time"),
            metadata=meta,
        )

        all_siblings = list(self._get_group_sessions_qs(group_id))
        self._sync_group_metadata(group_id, all_siblings)
        all_siblings = list(self._get_group_sessions_qs(group_id))

        self._audit(
            AuditLog.ACTION_CREATE,
            str(new_session),
            f"Added station {new_session.resource_unit.code} to group session ({group_id}).",
            {
                "group_id": group_id,
                "session_id": new_session.id,
                "station_code": new_session.resource_unit.code,
            },
        )
        return Response(
            {
                "groupId": group_id,
                "session": self.get_serializer(new_session).data,
                "sessions": self.get_serializer(all_siblings, many=True).data,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def group_remove_station(self, request):
        if not has_any_staff_permission(request.user, ["can_start_session", "can_end_session"]):
            return Response(
                {"error": "You do not have permission to remove stations from a group session."},
                status=status.HTTP_403_FORBIDDEN,
            )

        session_id = request.data.get("sessionId")
        reason = str(request.data.get("reason") or "").strip()
        session = self.get_queryset().filter(id=session_id).first()
        if not session:
            return Response({"error": "Session not found."}, status=status.HTTP_404_NOT_FOUND)
        if session.end_time is not None:
            return Response(
                {"error": "Cannot remove an already completed station from a group."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        bg = (session.metadata or {}).get("bulk_group") or {}
        group_id = bg.get("group_id")
        if not group_id:
            return Response(
                {"error": "This session does not belong to a group session."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        restored_orders = []
        for order in session.orders.select_related("inventory_item").all():
            if order.inventory_item and order.inventory_item.track_stock:
                inv = InventoryItem.objects.select_for_update().get(id=order.inventory_item_id)
                inv.quantity_in_stock += order.quantity
                inv.save(update_fields=["quantity_in_stock"])
                restored_orders.append({"item": inv.name, "quantity": order.quantity})

        station_code = session.resource_unit.code
        removed_id = session.id
        session_label = str(session)
        session.delete()

        remaining = list(self._get_group_sessions_qs(group_id))
        if remaining:
            self._sync_group_metadata(group_id, remaining)
            remaining = list(self._get_group_sessions_qs(group_id))

        desc = f"Removed station {station_code} from group session ({group_id})."
        if reason:
            desc = f"{desc} Reason: {reason}"
        self._audit(
            AuditLog.ACTION_DELETE,
            session_label,
            desc,
            {
                "group_id": group_id,
                "removed_session_id": removed_id,
                "station_code": station_code,
                "reason": reason,
                "restored_orders": restored_orders,
            },
        )
        return Response(
            {
                "groupId": group_id,
                "removedSessionId": removed_id,
                "sessions": self.get_serializer(remaining, many=True).data,
            }
        )

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def group_toggle_pause(self, request):
        group_id = str(request.data.get("groupId") or "").strip()
        mode = str(request.data.get("action") or "").strip().lower()
        if not group_id:
            return Response({"error": "groupId is required."}, status=status.HTTP_400_BAD_REQUEST)
        if mode not in ("pause", "resume"):
            return Response({"error": "action must be 'pause' or 'resume'."}, status=status.HTTP_400_BAD_REQUEST)

        required_perm = "can_pause_session" if mode == "pause" else "can_resume_session"
        if not has_staff_permission(request.user, required_perm):
            return Response(
                {"error": "You do not have permission for this action."},
                status=status.HTTP_403_FORBIDDEN,
            )

        siblings = list(self._get_group_sessions_qs(group_id))
        active_siblings = [s for s in siblings if s.end_time is None]
        if not active_siblings:
            return Response({"error": "No active sessions in this group."}, status=status.HTTP_404_NOT_FOUND)

        now_ts = timezone.now()
        changed_ids = []
        for s in active_siblings:
            if mode == "pause" and not s.is_paused:
                s.is_paused = True
                s.last_pause_time = now_ts
                s.save(update_fields=["is_paused", "last_pause_time"])
                changed_ids.append(s.id)
            elif mode == "resume" and s.is_paused:
                if s.last_pause_time:
                    paused_delta = now_ts - s.last_pause_time
                    s.total_paused_ms += int(paused_delta.total_seconds() * 1000)
                    if s.planned_end_time:
                        s.planned_end_time = s.planned_end_time + paused_delta
                s.is_paused = False
                s.last_pause_time = None
                s.save(update_fields=["is_paused", "last_pause_time", "total_paused_ms", "planned_end_time"])
                changed_ids.append(s.id)

        self._audit(
            AuditLog.ACTION_UPDATE,
            f"Group Session ({group_id})",
            f"{'Paused' if mode == 'pause' else 'Resumed'} {len(changed_ids)} station(s) in group.",
            {"group_id": group_id, "action": mode, "session_ids": changed_ids},
        )
        updated = list(self._get_group_sessions_qs(group_id))
        return Response(
            {
                "groupId": group_id,
                "sessions": self.get_serializer(updated, many=True).data,
            }
        )

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def group_end_all(self, request):
        group_id = str(request.data.get("groupId") or "").strip()
        if not group_id:
            return Response({"error": "groupId is required."}, status=status.HTTP_400_BAD_REQUEST)

        payment_currency = request.data.get("paymentCurrency")
        if not payment_currency or not str(payment_currency).strip():
            return Response(
                {"error": "paymentCurrency is required to finalize a group session."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        payment_currency = str(payment_currency).strip().upper()

        discount = request.data.get("discount")
        parsed_discount = Decimal("0.00")
        if discount not in (None, ""):
            try:
                parsed_discount = Decimal(str(discount))
            except (InvalidOperation, ValueError):
                return Response({"error": "Discount must be a valid amount."}, status=status.HTTP_400_BAD_REQUEST)
            if parsed_discount < 0:
                return Response({"error": "Discount cannot be negative."}, status=status.HTTP_400_BAD_REQUEST)
        if parsed_discount > 0 and not request.user.has_staff_permission("can_apply_discount"):
            return Response(
                {"error": "You do not have permission to apply discounts."},
                status=status.HTTP_403_FORBIDDEN,
            )

        siblings = list(self._get_group_sessions_qs(group_id))
        active_siblings = [s for s in siblings if s.end_time is None]
        if not active_siblings:
            return Response(
                {"error": "No active sessions remaining in this group."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        from api.models.core_model import CurrencySettings
        settings = CurrencySettings.get_solo()
        rate = frozen_rate_for_currency(payment_currency, settings)
        now_ts = timezone.now()
        remaining_discount = parsed_discount
        ended_ids = []

        for s in active_siblings:
            if remaining_discount > 0:
                pre_discount_cost = s.get_live_cost(now_ts)
                applied = min(pre_discount_cost, remaining_discount)
                s.discount = (Decimal(str(s.discount)) + applied).quantize(Decimal("0.01"))
                remaining_discount = max(Decimal("0.00"), remaining_discount - applied)
            s.end_session(ref_time=now_ts)
            s.exchange_rate = rate
            s.original_payment_currency = payment_currency
            s.original_payment_amount = amount_in_payment_currency(
                s.final_cost, payment_currency, rate, settings
            )
            s.save(
                update_fields=[
                    "discount",
                    "original_payment_currency",
                    "original_payment_amount",
                    "exchange_rate",
                ]
            )
            ended_ids.append(s.id)

        updated = list(self._get_group_sessions_qs(group_id))
        combined_total = sum((s.final_cost or Decimal("0.00") for s in updated), Decimal("0.00"))

        self._audit(
            AuditLog.ACTION_UPDATE,
            f"Group Session ({group_id})",
            f"Ended group session ({len(ended_ids)} station(s), total ${combined_total}).",
            {
                "group_id": group_id,
                "ended_session_ids": ended_ids,
                "discount": str(parsed_discount),
                "payment_currency": payment_currency,
                "combined_total": str(combined_total),
            },
        )
        return Response(
            {
                "groupId": group_id,
                "totalCost": str(round_money(combined_total)),
                "sessions": self.get_serializer(updated, many=True).data,
            }
        )

    @action(detail=True, methods=["post"])
    def pause(self, request, pk=None):
        return self._pause_session(self.get_object())

    @action(detail=True, methods=["post"])
    def resume(self, request, pk=None):
        return self._resume_session(self.get_object())

    @action(detail=True, methods=["post"])
    def toggle_pause(self, request, pk=None):
        session = self.get_object()
        if session.is_paused:
            return self._resume_session(session)
        return self._pause_session(session)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def extend(self, request, pk=None):
        session = self.get_object()
        if session.end_time:
            return Response(
                {"error": "Cannot extend an ended session."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if session.session_type != Session.SESSION_PREPAID:
            return Response(
                {"error": "Only prepaid sessions can be extended."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if session.pricing_strategy != ResourceType.PRICING_HOURLY:
            return Response(
                {"error": "Only hourly prepaid sessions can be extended."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        hourly_rate = session.effective_hourly_rate
        if hourly_rate <= 0:
            return Response(
                {"error": "Hourly rate must be greater than zero to extend."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        duration_raw = request.data.get("durationHours")
        amount_raw = request.data.get("prepaidAmount")
        if duration_raw in (None, "") and amount_raw in (None, ""):
            return Response(
                {"error": "Provide durationHours or prepaidAmount to extend the session."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        prior_rental_usd = session.get_rental_cost()
        currency_settings = get_currency_settings()
        base_currency = get_base_currency(currency_settings)

        if amount_raw not in (None, ""):
            prepaid_amount, error = self._parse_money(amount_raw, "prepaidAmount")
            if error:
                return error
            if prepaid_amount <= 0:
                return Response(
                    {"error": "Prepaid amount must be greater than 0."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            payment_currency = str(request.data.get("paymentCurrency") or "").strip().upper()
            if not payment_currency:
                return Response(
                    {"error": "Payment currency is required when extending by amount."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            try:
                converted_usd = convert_money(
                    prepaid_amount,
                    payment_currency,
                    base_currency,
                    settings=currency_settings,
                )
            except DjangoValidationError as exc:
                return Response({"error": exc.message}, status=status.HTTP_400_BAD_REQUEST)

            added_usd = round_money(converted_usd)
            if duration_raw not in (None, ""):
                added_hours, error = self._parse_money(duration_raw, "durationHours")
                if error:
                    return error
                if added_hours <= 0:
                    return Response(
                        {"error": "Duration hours must be greater than 0."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            else:
                added_hours = round_money(added_usd / hourly_rate)

            session.prepaid_amount_usd = round_money(prior_rental_usd + added_usd)
            if (
                session.original_payment_currency == payment_currency
                and session.original_payment_amount is not None
            ):
                session.original_payment_amount = round_money(
                    Decimal(str(session.original_payment_amount)) + prepaid_amount
                )
            elif session.original_payment_amount is None:
                session.original_payment_currency = payment_currency
                session.original_payment_amount = round_money(prepaid_amount)
        else:
            added_hours, error = self._parse_money(duration_raw, "durationHours")
            if error:
                return error
            if added_hours <= 0:
                return Response(
                    {"error": "Duration hours must be greater than 0."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            added_usd = round_money(added_hours * hourly_rate)
            if session.prepaid_amount_usd is not None:
                session.prepaid_amount_usd = round_money(prior_rental_usd + added_usd)
                if (
                    session.original_payment_currency == base_currency
                    and session.original_payment_amount is not None
                ):
                    session.original_payment_amount = session.prepaid_amount_usd

        old_duration = Decimal(str(session.duration_hours or 0))
        session.duration_hours = round_money(old_duration + added_hours)

        now_ts = timezone.now()
        delta = timedelta(hours=float(added_hours))
        if session.planned_end_time:
            candidate = session.planned_end_time + delta
            session.planned_end_time = candidate if candidate > now_ts else (now_ts + delta)
        else:
            session.planned_end_time = now_ts + delta

        session.save(
            update_fields=[
                "duration_hours",
                "planned_end_time",
                "prepaid_amount_usd",
                "original_payment_currency",
                "original_payment_amount",
            ]
        )
        self._audit(
            AuditLog.ACTION_UPDATE,
            str(session),
            f"Extended session by {added_hours}h.",
            {
                "session_id": session.id,
                "added_hours": str(added_hours),
                "added_usd": str(added_usd),
                "new_duration_hours": str(session.duration_hours),
                "new_planned_end_time": session.planned_end_time.isoformat(),
            },
        )
        return Response(self.get_serializer(session).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def convert_to_open(self, request, pk=None):
        session = self.get_object()
        if session.end_time:
            return Response(
                {"error": "Cannot convert an ended session."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if session.session_type != Session.SESSION_PREPAID:
            return Response(
                {"error": "Session is already open-time (postpaid)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        old_duration = session.duration_hours
        old_prepaid_usd = session.prepaid_amount_usd
        old_planned_end = (
            session.planned_end_time.isoformat() if session.planned_end_time else None
        )

        session.session_type = Session.SESSION_POSTPAID
        session.planned_end_time = None
        session.duration_hours = None
        session.prepaid_amount_usd = None
        session.metadata = {
            **(session.metadata or {}),
            "converted_from_prepaid": {
                "at": timezone.now().isoformat(),
                "by": request.user.username,
                "previous_duration_hours": (
                    str(old_duration) if old_duration is not None else None
                ),
                "previous_prepaid_amount_usd": (
                    str(old_prepaid_usd) if old_prepaid_usd is not None else None
                ),
            },
        }
        session.save(
            update_fields=[
                "session_type",
                "planned_end_time",
                "duration_hours",
                "prepaid_amount_usd",
                "metadata",
            ]
        )
        self._audit(
            AuditLog.ACTION_UPDATE,
            str(session),
            "Converted prepaid session to open-time (postpaid).",
            {
                "session_id": session.id,
                "old_duration_hours": (
                    str(old_duration) if old_duration is not None else None
                ),
                "old_prepaid_amount_usd": (
                    str(old_prepaid_usd) if old_prepaid_usd is not None else None
                ),
                "old_planned_end_time": old_planned_end,
            },
        )
        return Response(self.get_serializer(session).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def transfer_station(self, request, pk=None):
        session = self.get_object()
        if session.end_time:
            return Response(
                {"error": "Cannot transfer an ended session."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        resource_unit_id = request.data.get("resourceUnitId")
        station_id = request.data.get("stationId")
        if not resource_unit_id and not station_id:
            return Response(
                {"error": "Target station is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        lookup = {"is_active": True}
        if resource_unit_id:
            lookup["id"] = resource_unit_id
        else:
            lookup["code"] = station_id

        target_unit = (
            ResourceUnit.objects.select_related("resource_type")
            .filter(**lookup)
            .first()
        )
        if not target_unit:
            return Response(
                {"error": "Target station not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        if target_unit.id == session.resource_unit_id:
            return Response(
                {"error": "Session is already on this station."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if target_unit.status != ResourceUnit.STATUS_ACTIVE:
            return Response(
                {"error": f"Station {target_unit.code} is stopped."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if (
            Session.objects.filter(resource_unit=target_unit, end_time__isnull=True)
            .exclude(id=session.id)
            .exists()
        ):
            return Response(
                {"error": f"Station {target_unit.code} is already occupied."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        reason = str(request.data.get("reason") or "").strip()
        pricing_tier_id = str(request.data.get("pricingTierId") or "").strip()
        selected_tier = None
        if pricing_tier_id:
            selected_tier = target_unit.resource_type.find_pricing_tier(pricing_tier_id)
            if not selected_tier:
                return Response(
                    {"error": "Invalid pricing tier for the target station."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        old_unit = session.resource_unit
        old_station_code = old_unit.code
        old_strategy = session.pricing_strategy
        old_rate = session.effective_hourly_rate
        old_tier = (session.metadata or {}).get("pricing_tier")
        new_rate = (
            Decimal(str(selected_tier["price"]))
            if selected_tier
            else Decimal(str(target_unit.resource_type.base_price))
        )

        # Lock the elapsed time and cost on the previous station as a billing segment
        now_ts = timezone.now()
        meta = dict(session.metadata or {})
        total_active_ms_so_far = session.get_active_ms(now_ts)
        prev_offset_ms = int(meta.get("segment_active_offset_ms") or 0)
        seg_ms = max(0, total_active_ms_so_far - prev_offset_ms)
        seg_minutes = (Decimal(seg_ms) / Decimal(60000)).quantize(Decimal("0.01"))
        seg_cost = session.get_current_segment_cost(now_ts)

        billing_segments = list(meta.get("billing_segments") or [])
        billing_segments.append(
            {
                "station": old_station_code,
                "deviceType": old_unit.resource_type.code,
                "deviceName": old_unit.resource_type.name,
                "pricingStrategy": old_strategy,
                "pricingTier": old_tier.get("label") if isinstance(old_tier, dict) else None,
                "startedAt": meta.get("current_segment_started_at") or session.start_time.isoformat(),
                "endedAt": now_ts.isoformat(),
                "durationMinutes": float(seg_minutes),
                "hourlyRate": str(old_rate.quantize(Decimal("0.01"))),
                "cost": str(seg_cost),
                "reason": reason,
            }
        )
        meta["billing_segments"] = billing_segments
        meta["segment_active_offset_ms"] = total_active_ms_so_far
        meta["current_segment_started_at"] = now_ts.isoformat()

        session.resource_unit = target_unit
        if selected_tier:
            if target_unit.resource_type.pricing_strategy == ResourceType.PRICING_HOURLY:
                session.custom_price_per_hour = new_rate
                session.fixed_price = None
            else:
                session.fixed_price = new_rate
                session.custom_price_per_hour = None
        else:
            session.custom_price_per_hour = None
            session.fixed_price = None

        if (
            session.session_type == Session.SESSION_PREPAID
            and session.duration_hours
            and old_rate != new_rate
            and target_unit.resource_type.pricing_strategy == ResourceType.PRICING_HOURLY
        ):
            closed_cost_total = sum(
                (Decimal(str(seg.get("cost", "0"))) for seg in billing_segments),
                Decimal("0.00"),
            )
            consumed_hours = Decimal(total_active_ms_so_far) / Decimal(3600000)
            remaining_hours = max(Decimal("0"), Decimal(str(session.duration_hours)) - consumed_hours)
            session.prepaid_amount_usd = round_money(
                closed_cost_total + (remaining_hours * new_rate)
            )

        if selected_tier:
            meta["pricing_tier"] = {
                "id": selected_tier["id"],
                "label": selected_tier["label"],
                "price": str(new_rate),
            }
        else:
            meta.pop("pricing_tier", None)

        transfers = list(meta.get("transfers", []))
        transfers.append(
            {
                "from_station": old_station_code,
                "to_station": target_unit.code,
                "from_rate": str(old_rate),
                "to_rate": str(new_rate),
                "to_tier": selected_tier["label"] if selected_tier else None,
                "segment_minutes": float(seg_minutes),
                "segment_cost": str(seg_cost),
                "reason": reason,
                "by": request.user.username,
                "at": now_ts.isoformat(),
            }
        )
        meta["transfers"] = transfers
        session.metadata = meta
        session.save(
            update_fields=[
                "resource_unit",
                "custom_price_per_hour",
                "fixed_price",
                "prepaid_amount_usd",
                "metadata",
            ]
        )

        transfer_group_id = (meta.get("bulk_group") or {}).get("group_id")
        if transfer_group_id:
            group_siblings = list(self._get_group_sessions_qs(transfer_group_id))
            if group_siblings:
                self._sync_group_metadata(transfer_group_id, group_siblings)
                session = self.get_queryset().get(id=session.id)

        description = f"Transferred session from {old_station_code} to {target_unit.code}."
        if selected_tier:
            description = f"{description} Tier: {selected_tier['label']}."
        if reason:
            description = f"{description} Reason: {reason}"

        self._audit(
            AuditLog.ACTION_UPDATE,
            str(session),
            description,
            {
                "session_id": session.id,
                "from_station": old_station_code,
                "to_station": target_unit.code,
                "old_rate": str(old_rate),
                "new_rate": str(new_rate),
                "pricing_tier": meta.get("pricing_tier"),
                "reason": reason,
            },
        )
        return Response(self.get_serializer(session).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def change_tier(self, request, pk=None):
        session = self.get_object()
        if session.end_time:
            return Response(
                {"error": "Cannot change pricing tier on an ended session."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        pricing_tier_id = str(request.data.get("pricingTierId") or "").strip()
        old_tier = (session.metadata or {}).get("pricing_tier")
        old_strategy = session.pricing_strategy
        old_price = (
            session.effective_hourly_rate
            if old_strategy == ResourceType.PRICING_HOURLY
            else session.get_current_segment_cost()
        )

        if pricing_tier_id:
            tier = session.resource_unit.resource_type.find_pricing_tier(pricing_tier_id)
            if not tier:
                return Response(
                    {"error": "Invalid pricing tier for this device."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            new_price = Decimal(str(tier["price"]))
            new_tier_meta = {
                "id": tier["id"],
                "label": tier["label"],
                "price": str(new_price),
            }
        else:
            new_price = Decimal(str(session.resource_unit.resource_type.base_price))
            new_tier_meta = None

        # Lock elapsed time and cost under the previous tier as a separate billing segment
        now_ts = timezone.now()
        meta = dict(session.metadata or {})
        total_active_ms_so_far = session.get_active_ms(now_ts)
        prev_offset_ms = int(meta.get("segment_active_offset_ms") or 0)
        seg_ms = max(0, total_active_ms_so_far - prev_offset_ms)
        seg_minutes = (Decimal(seg_ms) / Decimal(60000)).quantize(Decimal("0.01"))
        seg_cost = session.get_current_segment_cost(now_ts)

        billing_segments = list(meta.get("billing_segments") or [])
        billing_segments.append(
            {
                "station": session.resource_unit.code,
                "deviceType": session.resource_unit.resource_type.code,
                "deviceName": session.resource_unit.resource_type.name,
                "pricingStrategy": old_strategy,
                "pricingTier": old_tier.get("label") if isinstance(old_tier, dict) else None,
                "startedAt": meta.get("current_segment_started_at") or session.start_time.isoformat(),
                "endedAt": now_ts.isoformat(),
                "durationMinutes": float(seg_minutes),
                "hourlyRate": str(old_price.quantize(Decimal("0.01"))),
                "cost": str(seg_cost),
                "changeType": "tier_change",
            }
        )
        meta["billing_segments"] = billing_segments
        meta["segment_active_offset_ms"] = total_active_ms_so_far
        meta["current_segment_started_at"] = now_ts.isoformat()

        if new_tier_meta:
            if old_strategy == ResourceType.PRICING_HOURLY:
                session.custom_price_per_hour = new_price
                session.fixed_price = None
            else:
                session.fixed_price = new_price
                session.custom_price_per_hour = None
        else:
            session.custom_price_per_hour = None
            session.fixed_price = None

        if (
            session.session_type == Session.SESSION_PREPAID
            and session.duration_hours
            and old_strategy == ResourceType.PRICING_HOURLY
        ):
            closed_cost_total = sum(
                (Decimal(str(seg.get("cost", "0"))) for seg in billing_segments),
                Decimal("0.00"),
            )
            consumed_hours = Decimal(total_active_ms_so_far) / Decimal(3600000)
            remaining_hours = max(Decimal("0"), Decimal(str(session.duration_hours)) - consumed_hours)
            session.prepaid_amount_usd = round_money(
                closed_cost_total + (remaining_hours * new_price)
            )

        if new_tier_meta:
            meta["pricing_tier"] = new_tier_meta
        else:
            meta.pop("pricing_tier", None)

        tier_changes = list(meta.get("tier_changes", []))
        tier_changes.append(
            {
                "from_tier": old_tier["label"] if old_tier else None,
                "to_tier": new_tier_meta["label"] if new_tier_meta else None,
                "from_price": str(old_price),
                "to_price": str(new_price),
                "segment_minutes": float(seg_minutes),
                "segment_cost": str(seg_cost),
                "by": request.user.username,
                "at": now_ts.isoformat(),
            }
        )
        meta["tier_changes"] = tier_changes
        session.metadata = meta
        session.save(
            update_fields=[
                "custom_price_per_hour",
                "fixed_price",
                "prepaid_amount_usd",
                "metadata",
            ]
        )

        description = (
            f"Changed session pricing tier to {new_tier_meta['label']} (${new_price})."
            if new_tier_meta
            else f"Reset session pricing tier to standard (${new_price})."
        )
        self._audit(
            AuditLog.ACTION_UPDATE,
            str(session),
            description,
            {
                "session_id": session.id,
                "old_tier": old_tier,
                "new_tier": new_tier_meta,
                "old_price": str(old_price),
                "new_price": str(new_price),
            },
        )
        return Response(self.get_serializer(session).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def end(self, request, pk=None):
        session = self.get_object()
        discount = request.data.get("discount")
        parsed_discount = Decimal("0.00")

        if discount not in (None, ""):
            try:
                parsed_discount = Decimal(str(discount))
            except (InvalidOperation, ValueError):
                return Response(
                    {"error": "Discount must be a valid amount."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if parsed_discount < 0:
                return Response(
                    {"error": "Discount cannot be negative."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        if parsed_discount > 0:
            if not request.user.has_staff_permission("can_apply_discount"):
                return Response(
                    {"error": "You do not have permission to apply discounts."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            session.discount = parsed_discount
            self._audit(
                AuditLog.ACTION_UPDATE,
                str(session),
                "Applied session discount.",
                {"session_id": session.id, "discount": str(parsed_discount)},
            )

        # Phase 1: paymentCurrency is required to finalize any session
        payment_currency = request.data.get("paymentCurrency")
        if not payment_currency or not str(payment_currency).strip():
            return Response(
                {"error": "paymentCurrency is required to finalize a session."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        payment_currency = str(payment_currency).strip().upper()

        from api.models.core_model import CurrencySettings
        settings = CurrencySettings.get_solo()

        session.end_session()

        # Phase 2: always freeze a rate — never NULL; 1 for USD, configured rate for local
        session.exchange_rate = frozen_rate_for_currency(payment_currency, settings)
        session.original_payment_currency = payment_currency
        # Phase 6: server computes the paid amount from the frozen rate — never trust the client
        session.original_payment_amount = amount_in_payment_currency(
            session.final_cost, payment_currency, session.exchange_rate, settings
        )
        session.save(update_fields=["original_payment_currency", "original_payment_amount", "exchange_rate"])

        self._audit(
            AuditLog.ACTION_UPDATE,
            str(session),
            "Ended session.",
            {
                "session_id": session.id,
                "final_cost": str(session.final_cost),
                "final_duration_minutes": str(session.final_duration_minutes),
            },
        )
        return Response(self.get_serializer(session).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def add_order(self, request, pk=None):
        session = self.get_object()
        if session.end_time:
            return Response(
                {"error": "Cannot add orders to completed sessions."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        quantity = self._parse_positive_quantity(request.data.get("quantity", 1))
        if quantity is None:
            return Response(
                {"error": "Quantity must be greater than zero."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        inventory_item_id = request.data.get("inventoryItemId")
        item_name = request.data.get("name")
        unit_price = request.data.get("price")
        raw_cost = request.data.get("costPrice", request.data.get("unitCost"))
        currency_settings = get_currency_settings()
        base_currency = get_base_currency(currency_settings)
        price_currency = (request.data.get("priceCurrency") or base_currency).strip().upper()
        note = str(request.data.get("note") or "").strip()[:200]
        inventory_item = None
        is_custom = False

        if inventory_item_id:
            inventory_item = (
                InventoryItem.objects.select_for_update()
                .filter(id=inventory_item_id, is_active=True)
                .first()
            )
            if not inventory_item:
                return Response(
                    {"error": "Inventory item not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            if inventory_item.track_stock:
                if inventory_item.quantity_in_stock < quantity:
                    return Response(
                        {"error": f"Insufficient stock for {inventory_item.name}."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                inventory_item.quantity_in_stock -= quantity
                inventory_item.save(update_fields=["quantity_in_stock"])
            item_name = inventory_item.name
            unit_price = inventory_item.sale_price
            unit_cost = inventory_item.cost_price if inventory_item.track_stock else Decimal("0.00")
        else:
            is_custom = True
            if not has_staff_permission(request.user, "can_add_custom_item"):
                return Response(
                    {"error": "You do not have permission to add custom-priced session orders."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            item_name = str(item_name or "").strip()
            if not item_name or unit_price in (None, ""):
                return Response(
                    {"error": "Missing item name or price."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            try:
                unit_price = Decimal(str(unit_price))
            except (InvalidOperation, ValueError):
                return Response(
                    {"error": "Price must be a valid amount."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if unit_price < 0:
                return Response(
                    {"error": "Price cannot be negative."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if raw_cost in (None, ""):
                unit_cost = Decimal("0.00")
            else:
                try:
                    unit_cost = Decimal(str(raw_cost))
                except (InvalidOperation, ValueError):
                    return Response(
                        {"error": "Cost must be a valid amount."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if unit_cost < 0:
                    return Response(
                        {"error": "Cost cannot be negative."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            if price_currency != base_currency:
                try:
                    unit_price = convert_money(unit_price, price_currency, base_currency, settings=currency_settings)
                    unit_cost = convert_money(unit_cost, price_currency, base_currency, settings=currency_settings)
                except DjangoValidationError as exc:
                    return Response({"error": exc.message}, status=status.HTTP_400_BAD_REQUEST)

        if not item_name or unit_price is None:
            return Response(
                {"error": "Missing item name or price."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            unit_price = Decimal(str(unit_price))
        except (InvalidOperation, ValueError):
            return Response(
                {"error": "Price must be a valid amount."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if unit_price < 0:
            return Response(
                {"error": "Price cannot be negative."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        is_made_to_order = (
            (not inventory_item.track_stock)
            if inventory_item
            else (unit_cost == Decimal("0.00"))
        )
        order = SessionOrder.objects.create(
            session=session,
            inventory_item=inventory_item,
            item_name=item_name,
            quantity=quantity,
            unit_price=unit_price,
            unit_cost=unit_cost,
            total_price=Decimal("0.00"),
            is_made_to_order=is_made_to_order,
            note=note,
        )
        audit_desc = (
            f"Added custom item '{item_name}' (${unit_price}) to session."
            if is_custom
            else "Added order to session."
        )
        self._audit(
            AuditLog.ACTION_CREATE,
            str(session),
            audit_desc,
            {
                "session_id": session.id,
                "order_id": order.id,
                "inventory_item_id": inventory_item.id if inventory_item else None,
                "name": item_name,
                "is_custom": is_custom,
                "note": note,
                "quantity": quantity,
                "unit_price": str(unit_price),
                "unit_cost": str(unit_cost),
                "track_stock": inventory_item.track_stock if inventory_item else False,
                "stock_after": (
                    inventory_item.quantity_in_stock
                    if (inventory_item and inventory_item.track_stock)
                    else None
                ),
            },
        )
        session = self.get_queryset().get(id=session.id)
        return Response(self.get_serializer(session).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def remove_order(self, request, pk=None):
        session = self.get_object()
        if session.end_time:
            return Response(
                {"error": "Cannot remove orders from completed sessions."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        order_id = request.data.get("orderId")
        try:
            order = session.orders.get(id=order_id)
        except SessionOrder.DoesNotExist:
            return Response(
                {"error": "Order not found in this session."},
                status=status.HTTP_404_NOT_FOUND,
            )

        # Optional "quantity": take back only some units of this order line.
        raw_quantity = request.data.get("quantity")
        if raw_quantity in (None, ""):
            remove_quantity = order.quantity
        else:
            try:
                remove_quantity = int(raw_quantity)
            except (TypeError, ValueError):
                remove_quantity = 0
            if remove_quantity < 1 or remove_quantity > order.quantity:
                return Response(
                    {"error": f"Quantity must be between 1 and {order.quantity}."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        stock_after = None
        if order.inventory_item:
            inventory_item = InventoryItem.objects.select_for_update().get(
                id=order.inventory_item.id
            )
            if inventory_item.track_stock:
                inventory_item.quantity_in_stock += remove_quantity
                inventory_item.save(update_fields=["quantity_in_stock"])
                stock_after = inventory_item.quantity_in_stock

        self._audit(
            AuditLog.ACTION_DELETE,
            str(session),
            "Removed order from session.",
            {
                "session_id": session.id,
                "order_id": order.id,
                "inventory_item_id": order.inventory_item_id,
                "quantity": remove_quantity,
                "stock_after": stock_after,
            },
        )
        if remove_quantity < order.quantity:
            order.quantity -= remove_quantity
            order.save(update_fields=["quantity", "total_price"])
        else:
            order.delete()
        session = self.get_queryset().get(id=session.id)
        return Response(self.get_serializer(session).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def correct(self, request, pk=None):
        session = self.get_object()
        if not session.end_time:
            return Response(
                {"error": "Only completed sessions can be corrected."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        reason = (request.data.get("reason") or "").strip()
        if not reason:
            return Response(
                {"error": "Correction reason is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        old_values = self._correction_snapshot(session)

        if "name" in request.data or "customerName" in request.data:
            customer_name = (
                request.data.get("name")
                if "name" in request.data
                else request.data.get("customerName")
            )
            customer_name = (customer_name or "").strip()
            if not customer_name:
                return Response(
                    {"error": "Customer name is required."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            session.customer_name = customer_name

        if "resourceUnitId" in request.data or "stationId" in request.data:
            lookup = {"is_active": True}
            if request.data.get("resourceUnitId"):
                lookup["id"] = request.data.get("resourceUnitId")
            else:
                lookup["code"] = request.data.get("stationId")
            resource_unit = (
                ResourceUnit.objects.select_related("resource_type")
                .filter(**lookup)
                .first()
            )
            if not resource_unit:
                return Response(
                    {"error": "Resource unit not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            if (
                resource_unit.id != session.resource_unit_id
                and resource_unit.status != ResourceUnit.STATUS_ACTIVE
            ):
                return Response(
                    {"error": f"Station {resource_unit.code} is stopped."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            session.resource_unit = resource_unit

        if "startTime" in request.data:
            parsed, error = self._parse_datetime_value(
                request.data.get("startTime"), "startTime"
            )
            if error:
                return error
            session.start_time = parsed

        if "endTime" in request.data:
            end_time = request.data.get("endTime")
            if end_time in (None, ""):
                return Response(
                    {"error": "End time is required for completed session corrections."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            else:
                parsed, error = self._parse_datetime_value(end_time, "endTime")
                if error:
                    return error
                session.end_time = parsed

        if session.end_time and session.start_time > session.end_time:
            return Response(
                {"error": "Start time must be before end time."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if "discount" in request.data:
            discount, error = self._parse_money(request.data.get("discount"), "discount")
            if error:
                return error
            session.discount = discount

        session.save(
            update_fields=[
                "customer_name",
                "resource_unit",
                "start_time",
                "end_time",
                "discount",
            ]
        )

        def _rollback_error(message, status_code=status.HTTP_400_BAD_REQUEST):
            transaction.set_rollback(True)
            return Response({"error": message}, status=status_code)

        for order_id in request.data.get("removeOrderIds", []):
            try:
                order = session.orders.select_related("inventory_item").get(id=order_id)
            except SessionOrder.DoesNotExist:
                return _rollback_error(
                    f"Order {order_id} was not found in this session.",
                    status.HTTP_404_NOT_FOUND,
                )
            if order.inventory_item:
                item = InventoryItem.objects.select_for_update().get(id=order.inventory_item_id)
                if item.track_stock:
                    item.quantity_in_stock += order.quantity
                    item.save(update_fields=["quantity_in_stock"])
            order.delete()

        for item in request.data.get("updateOrders", []):
            try:
                order = session.orders.select_related("inventory_item").get(
                    id=item.get("orderId")
                )
            except SessionOrder.DoesNotExist:
                return _rollback_error(
                    f"Order {item.get('orderId')} was not found in this session.",
                    status.HTTP_404_NOT_FOUND,
                )
            quantity = self._parse_positive_quantity(item.get("quantity"))
            if quantity is None:
                return _rollback_error("Order quantity must be greater than zero.")
            diff = quantity - order.quantity
            if diff and order.inventory_item:
                inventory_item = InventoryItem.objects.select_for_update().get(
                    id=order.inventory_item_id
                )
                if inventory_item.track_stock:
                    if diff > 0 and inventory_item.quantity_in_stock < diff:
                        return _rollback_error(
                            f"Insufficient stock for {inventory_item.name}."
                        )
                    inventory_item.quantity_in_stock -= diff
                    inventory_item.save(update_fields=["quantity_in_stock"])
            order.quantity = quantity
            order.save(update_fields=["quantity", "total_price"])

        for item in request.data.get("addOrders", []):
            quantity = self._parse_positive_quantity(item.get("quantity", 1))
            if quantity is None:
                return _rollback_error("Order quantity must be greater than zero.")
            inventory_item = (
                InventoryItem.objects.select_for_update()
                .filter(id=item.get("inventoryItemId"), is_active=True)
                .first()
            )
            if not inventory_item:
                return _rollback_error(
                    "Inventory item not found.",
                    status.HTTP_404_NOT_FOUND,
                )
            if inventory_item.track_stock:
                if inventory_item.quantity_in_stock < quantity:
                    return _rollback_error(
                        f"Insufficient stock for {inventory_item.name}."
                    )
                inventory_item.quantity_in_stock -= quantity
                inventory_item.save(update_fields=["quantity_in_stock"])
            SessionOrder.objects.create(
                session=session,
                inventory_item=inventory_item,
                item_name=inventory_item.name,
                quantity=quantity,
                unit_price=inventory_item.sale_price,
                unit_cost=inventory_item.cost_price if inventory_item.track_stock else Decimal("0.00"),
                total_price=Decimal("0.00"),
                is_made_to_order=(not inventory_item.track_stock),
                note=str(item.get("note") or "").strip()[:200],
            )

        session.refresh_from_db()
        self._recalculate_completed_session(session)
        session = self.get_queryset().get(id=session.id)
        new_values = self._correction_snapshot(session)

        self._audit(
            AuditLog.ACTION_UPDATE,
            str(session),
            f"Corrected session. Reason: {reason}",
            {
                "session_id": session.id,
                "reason": reason,
                "old_value": old_values,
                "new_value": new_values,
            },
        )
        return Response(self.get_serializer(session).data)
