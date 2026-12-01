from datetime import timedelta

from django.utils.dateparse import parse_date
from rest_framework.exceptions import ValidationError

from api.business_day import business_today


def get_date_range_from_request(request):
    today = business_today()
    period = (request.query_params.get("period") or "today").strip().lower()

    if period == "today":
        return today, today
    if period == "yesterday":
        yesterday = today - timedelta(days=1)
        return yesterday, yesterday
    if period == "day":
        day_raw = request.query_params.get("date") or request.query_params.get("start")
        parsed_day = parse_date(day_raw or "")
        if not parsed_day:
            raise ValidationError({"date": "Single day period requires a valid date (YYYY-MM-DD)."})
        return parsed_day, parsed_day
    if period == "this_week":
        start = today - timedelta(days=today.weekday())
        return start, today
    if period == "this_month":
        return today.replace(day=1), today
    if period == "custom":
        start_raw = request.query_params.get("start") or request.query_params.get("date_from")
        end_raw = request.query_params.get("end") or request.query_params.get("date_to")
        start = parse_date(start_raw or "")
        end = parse_date(end_raw or "")
        if not start or not end:
            raise ValidationError({"date_range": "Custom range requires valid start and end dates."})
        if start > end:
            raise ValidationError({"date_range": "Start date must be before or equal to end date."})
        return start, end

    raise ValidationError({"period": "Use today, yesterday, day, this_week, this_month, or custom."})
