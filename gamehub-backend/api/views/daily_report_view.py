from datetime import timedelta
from decimal import Decimal
from io import BytesIO

from django.http import HttpResponse
from django.utils.dateparse import parse_date
from django.utils.timezone import get_current_timezone, now
from openpyxl import Workbook
from openpyxl.styles import Font
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError

from api.business_day import business_today, day_bounds, get_start_hour
from api.currency import get_base_currency
from api.models.core_model import DailyReport
from api.models.gaming_model import Session, SessionOrder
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


def _empty_figures():
    return {field: Decimal("0") for field in FIGURE_FIELDS}


def _figures_by_day(start=None, end=None, start_hour=None):
    """Report figures for every business day with activity in [start, end).

    Three queries cover any number of days, instead of several per day, so
    opening the reports page stays fast after months of data.
    """
    hour = get_start_hour() if start_hour is None else start_hour
    base_currency = get_base_currency()

    def in_range(queryset, field):
        if start is not None:
            queryset = queryset.filter(**{f"{field}__gte": start})
        if end is not None:
            queryset = queryset.filter(**{f"{field}__lt": end})
        return queryset

    days = {}
    # Same as business_date_of(), with the timezone looked up once instead of per row.
    tz = get_current_timezone()
    shift = timedelta(hours=hour)

    def day_of(timestamp):
        day = (timestamp.astimezone(tz) - shift).date()
        if day not in days:
            days[day] = _empty_figures()
        return days[day]

    sessions = in_range(Session.objects.filter(end_time__isnull=False), "end_time").values_list(
        "end_time", "final_cost", "original_payment_currency", "original_payment_amount", "exchange_rate"
    )
    for end_time, final_cost, cur, paid, rate in sessions:
        figures = day_of(end_time)
        figures["revenue_sessions"] += final_cost or Decimal("0")
        if cur == base_currency and _is_known(cur, rate):
            figures["actual_usd_received"] += paid or final_cost or Decimal("0")
        elif cur not in (None, "", base_currency, "UNKNOWN") and _is_known(cur, rate):
            figures["actual_local_received"] += paid or Decimal("0")

    orders = in_range(
        SessionOrder.objects.filter(session__end_time__isnull=False), "session__end_time"
    ).values_list("session__end_time", "quantity", "unit_cost")
    for end_time, quantity, unit_cost in orders:
        day_of(end_time)["orders_cost"] += Decimal(str(quantity)) * (unit_cost or Decimal("0"))

    sales = in_range(Sale.objects.all(), "timestamp").values_list(
        "timestamp", "total_price", "total_cost", "payment_currency", "paid_amount", "exchange_rate"
    )
    for timestamp, total_price, total_cost, cur, paid, rate in sales:
        figures = day_of(timestamp)
        figures["revenue_standalone"] += total_price or Decimal("0")
        figures["standalone_cost"] += total_cost or Decimal("0")
        if cur == base_currency and _is_known(cur, rate):
            figures["actual_usd_received"] += paid or total_price or Decimal("0")
        elif cur not in (None, "", base_currency, "UNKNOWN") and _is_known(cur, rate):
            figures["actual_local_received"] += paid or Decimal("0")

    for figures in days.values():
        figures["total_revenue"] = figures["revenue_sessions"] + figures["revenue_standalone"]
        figures["total_cost"] = figures["orders_cost"] + figures["standalone_cost"]
        figures["net_profit"] = figures["total_revenue"] - figures["total_cost"]
        for field in FIGURE_FIELDS:
            figures[field] = Decimal(figures[field]).quantize(CENT)
    return days


def _day_figures(target_date):
    start, end = day_bounds(target_date)
    figures = _figures_by_day(start, end).get(target_date)
    return figures or {field: value.quantize(CENT) for field, value in _empty_figures().items()}


def _figures_changed(report, figures):
    return any(getattr(report, field) != figures[field] for field in FIGURE_FIELDS)


def sync_past_daily_reports():
    """Keep an automatic report for every finished day (< today) up to date.

    Only reports whose figures actually changed are written. An automatic
    report whose day lost all its activity (deleted sessions/sales) drops to 0.
    """
    start_hour = get_start_hour()
    today = business_today(start_hour)
    today_start, _ = day_bounds(today, start_hour=start_hour)

    figures_by_day = {
        day: figures
        for day, figures in _figures_by_day(end=today_start, start_hour=start_hour).items()
        if day < today
    }
    existing_by_date = {
        report.date: report for report in DailyReport.objects.filter(date__lt=today)
    }
    base_currency = get_base_currency()
    stamp = now().isoformat()
    zero = {field: value.quantize(CENT) for field, value in _empty_figures().items()}

    to_create = []
    to_update = []
    for target_date, figures in figures_by_day.items():
        if target_date not in existing_by_date:
            to_create.append(
                DailyReport(
                    date=target_date,
                    metadata={
                        "auto_closed": True,
                        "locked_at": stamp,
                        "closed_by": "auto",
                        "base_currency": base_currency,
                    },
                    **figures,
                )
            )
    for target_date, report in existing_by_date.items():
        if not (report.metadata or {}).get("auto_closed"):
            continue
        figures = figures_by_day.get(target_date, zero)
        if not _figures_changed(report, figures):
            continue
        for field, value in figures.items():
            setattr(report, field, value)
        meta = dict(report.metadata or {})
        meta["locked_at"] = stamp
        meta.setdefault("base_currency", base_currency)
        report.metadata = meta
        to_update.append(report)

    if to_create:
        # Two people opening the page at once must not trip the unique date.
        DailyReport.objects.bulk_create(to_create, ignore_conflicts=True)
    if to_update:
        DailyReport.objects.bulk_update(to_update, [*FIGURE_FIELDS, "metadata"])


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
