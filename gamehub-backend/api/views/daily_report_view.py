from decimal import Decimal
from io import BytesIO

from django.http import HttpResponse
from django.utils.dateparse import parse_date
from django.utils.timezone import now
from openpyxl import Workbook
from openpyxl.styles import Font
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError

from api.business_day import business_date_of, business_today, day_bounds, get_start_hour
from api.currency import get_base_currency
from api.models.core_model import DailyReport
from api.models.gaming_model import Session
from api.models.sales_model import Sale
from api.pagination import StandardResultsSetPagination
from .permissions_view import CanViewShiftReport, PermissionByActionMixin

CENT = Decimal("0.01")

FIGURE_FIELDS = (
    "revenue_sessions",
    "revenue_standalone",
    "total_revenue",
    "orders_cost",
    "standalone_cost",
    "total_cost",
    "actual_usd_received",
    "actual_local_received",
    "net_profit",
)

EXPORT_COLUMNS = (
    ("date", "Date", "التاريخ"),
    ("revenue_sessions", "Session revenue", "إيراد الجلسات"),
    ("revenue_standalone", "Sales revenue", "إيراد المبيعات"),
    ("total_revenue", "Total revenue", "إجمالي الإيراد"),
    ("total_cost", "Total cost", "إجمالي التكلفة"),
    ("net_profit", "Net profit", "صافي الربح"),
    ("actual_usd_received", "Expected USD", "الدولار المتوقع"),
    ("actual_local_received", "Expected local", "المحلي المتوقع"),
)


class DailyReportSerializer(serializers.ModelSerializer):
    base_currency = serializers.SerializerMethodField()
    is_locked = serializers.SerializerMethodField()
    closed_by = serializers.SerializerMethodField()

    class Meta:
        model = DailyReport
        fields = "__all__"

    def get_base_currency(self, obj):
        return (obj.metadata or {}).get("base_currency") or get_base_currency()

    def get_is_locked(self, obj):
        return bool(obj.metadata.get("locked_at"))

    def get_closed_by(self, obj):
        return obj.metadata.get("closed_by") or obj.metadata.get("generated_by")


def _is_known(payment_currency, exchange_rate):
    return payment_currency not in (None, "", "UNKNOWN") and exchange_rate is not None


def _day_sessions(target_date):
    start, end = day_bounds(target_date)
    return Session.objects.filter(end_time__gte=start, end_time__lt=end)


def _day_figures(target_date):
    start, end = day_bounds(target_date)
    sessions = list(_day_sessions(target_date).prefetch_related("orders"))
    sales = list(Sale.objects.filter(timestamp__gte=start, timestamp__lt=end))

    revenue_sessions = sum((s.final_cost or Decimal("0") for s in sessions), Decimal("0"))
    revenue_standalone = sum((s.total_price or Decimal("0") for s in sales), Decimal("0"))

    orders_cost = Decimal("0")
    for session in sessions:
        for order in session.orders.all():
            orders_cost += Decimal(str(order.quantity)) * (order.unit_cost or Decimal("0"))
    standalone_cost = sum((s.total_cost or Decimal("0") for s in sales), Decimal("0"))

    base_currency = get_base_currency()
    actual_usd = Decimal("0")
    actual_local = Decimal("0")
    for session in sessions:
        cur = session.original_payment_currency
        if cur == base_currency and _is_known(cur, session.exchange_rate):
            actual_usd += session.original_payment_amount or session.final_cost or Decimal("0")
        elif cur not in (None, "", base_currency, "UNKNOWN") and _is_known(cur, session.exchange_rate):
            actual_local += session.original_payment_amount or Decimal("0")
    for sale in sales:
        cur = sale.payment_currency
        if cur == base_currency and _is_known(cur, sale.exchange_rate):
            actual_usd += sale.paid_amount or sale.total_price or Decimal("0")
        elif cur not in (None, "", base_currency, "UNKNOWN") and _is_known(cur, sale.exchange_rate):
            actual_local += sale.paid_amount or Decimal("0")

    total_revenue = revenue_sessions + revenue_standalone
    total_cost = orders_cost + standalone_cost
    figures = {
        "revenue_sessions": revenue_sessions,
        "revenue_standalone": revenue_standalone,
        "total_revenue": total_revenue,
        "orders_cost": orders_cost,
        "standalone_cost": standalone_cost,
        "total_cost": total_cost,
        "actual_usd_received": actual_usd,
        "actual_local_received": actual_local,
        "net_profit": total_revenue - total_cost,
    }
    return {key: Decimal(value).quantize(CENT) for key, value in figures.items()}


def _figures_changed(report, figures):
    return any(getattr(report, field) != figures[field] for field in FIGURE_FIELDS)


def sync_past_daily_reports():
    """Ensure every completed past day (< today) with activity has an up-to-date DailyReport."""
    start_hour = get_start_hour()
    today = business_today(start_hour)
    today_start, _ = day_bounds(today, start_hour=start_hour)

    past_dates = set()
    for end_ts in Session.objects.filter(
        end_time__isnull=False, end_time__lt=today_start
    ).values_list("end_time", flat=True):
        day = business_date_of(end_ts, start_hour)
        if day < today:
            past_dates.add(day)

    for sale_ts in Sale.objects.filter(timestamp__lt=today_start).values_list(
        "timestamp", flat=True
    ):
        day = business_date_of(sale_ts, start_hour)
        if day < today:
            past_dates.add(day)

    if not past_dates:
        return

    existing_by_date = {
        report.date: report
        for report in DailyReport.objects.filter(date__in=past_dates)
    }
    base_currency = get_base_currency()

    for target_date in sorted(past_dates):
        figures = _day_figures(target_date)
        report = existing_by_date.get(target_date)
        if report is None:
            DailyReport.objects.create(
                date=target_date,
                metadata={
                    "auto_closed": True,
                    "locked_at": now().isoformat(),
                    "closed_by": "auto",
                    "base_currency": base_currency,
                },
                **figures,
            )
        elif (report.metadata or {}).get("auto_closed") and _figures_changed(
            report, figures
        ):
            for field, value in figures.items():
                setattr(report, field, value)
            meta = dict(report.metadata or {})
            meta["locked_at"] = now().isoformat()
            meta.setdefault("base_currency", base_currency)
            report.metadata = meta
            report.save(update_fields=[*FIGURE_FIELDS, "metadata"])


class DailyReportViewSet(PermissionByActionMixin, viewsets.ReadOnlyModelViewSet):
    serializer_class = DailyReportSerializer
    queryset = DailyReport.objects.all().order_by("-date")
    pagination_class = StandardResultsSetPagination
    permission_action_map = {
        "list": [CanViewShiftReport],
        "retrieve": [CanViewShiftReport],
        "export": [CanViewShiftReport],
    }

    def get_queryset(self):
        queryset = super().get_queryset()
        for param, lookup in (("start", "date__gte"), ("end", "date__lte")):
            raw = self.request.query_params.get(param)
            if raw:
                parsed = parse_date(raw)
                if not parsed:
                    raise ValidationError({param: "Use YYYY-MM-DD format."})
                queryset = queryset.filter(**{lookup: parsed})
        return queryset

    def list(self, request, *args, **kwargs):
        sync_past_daily_reports()
        return super().list(request, *args, **kwargs)

    @action(detail=False, methods=["get"])
    def export(self, request):
        sync_past_daily_reports()
        arabic = request.query_params.get("lang") == "ar"
        base_currency = get_base_currency()
        base_ar = "ل.س" if base_currency == "SYP" else "دولار"
        columns = tuple(
            (
                key,
                f"Expected {base_currency}" if key == "actual_usd_received" else en_label,
                f"المتوقع ({base_ar})" if key == "actual_usd_received" else ar_label,
            )
            for key, en_label, ar_label in EXPORT_COLUMNS
        )
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "التقارير" if arabic else "Daily reports"
        sheet.sheet_view.rightToLeft = arabic

        sheet.append([arabic_label if arabic else label for _, label, arabic_label in columns])
        for cell in sheet[1]:
            cell.font = Font(bold=True)

        for row in self.get_serializer(self.get_queryset(), many=True).data:
            sheet.append(
                [
                    row[key] if key == "date" or row[key] is None
                    else float(row[key])
                    for key, _, _ in columns
                ]
            )
        sheet.freeze_panes = "A2"
        for column in sheet.columns:
            sheet.column_dimensions[column[0].column_letter].width = 18

        buffer = BytesIO()
        workbook.save(buffer)
        response = HttpResponse(
            buffer.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = 'attachment; filename="daily-reports.xlsx"'
        return response
