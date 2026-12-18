from datetime import timedelta
from decimal import Decimal

from django.db.models import Count, Sum
from django.utils.dateparse import parse_date
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import ValidationError
from api.business_day import business_date_of, business_today, day_bounds, get_start_hour
from api.currency import get_base_currency, round_money
from api.date_filters import get_date_range_from_request
from api.models import MonthlyExpense, Session, Sale
from api.models.core_model import CurrencySettings
from .permissions_view import IsOwner


def _month_start(value):
    return value.replace(day=1)


def _money(value):
    return float(value or 0)


def _is_known(payment_currency, exchange_rate):
    """Return True when the transaction has a trustworthy frozen rate."""
    return payment_currency not in (None, "", "UNKNOWN") and exchange_rate is not None


def _is_line_made_to_order(line):
    if getattr(line, "is_made_to_order", False):
        return True
    inv = getattr(line, "inventory_item", None)
    if inv is not None and not inv.track_stock:
        return True
    return False


def _invoice_usd_revenue_session(session, base_currency="USD"):
    """Base-currency revenue for a completed session using its own frozen rate.

    Returns None when the rate is missing/unknown (legacy, Phase 4 backfill).
    """
    if not _is_known(session.original_payment_currency, session.exchange_rate):
        return None
    if session.original_payment_currency == base_currency:
        return session.final_cost or Decimal("0")
    if session.exchange_rate > 0 and session.original_payment_amount:
        return round_money(session.original_payment_amount / session.exchange_rate)
    return session.final_cost or Decimal("0")


def _invoice_usd_revenue_sale(sale, base_currency="USD"):
    """Base-currency revenue for a sale using its own frozen rate.

    Returns None when the rate is missing/unknown.
    """
    if not _is_known(sale.payment_currency, sale.exchange_rate):
        return None
    if sale.payment_currency == base_currency:
        return sale.total_price or Decimal("0")
    if sale.exchange_rate > 0 and sale.paid_amount:
        return round_money(sale.paid_amount / sale.exchange_rate)
    return sale.total_price or Decimal("0")


def _session_orders_total(session):
    return sum((order.total_price for order in session.orders.all()), Decimal("0"))


def _session_orders_cost(session):
    return sum(
        (
            Decimal("0")
            if _is_line_made_to_order(order)
            else (order.quantity * order.unit_cost)
            for order in session.orders.all()
        ),
        Decimal("0"),
    )


def _sale_tracked_cost(sale):
    items = list(sale.items.all())
    if not items:
        return sale.total_cost or Decimal("0")
    return sum(
        (
            Decimal("0")
            if _is_line_made_to_order(item)
            else (item.quantity * item.unit_cost)
            for item in items
        ),
        Decimal("0"),
    )


def _session_split_revenue(session):
    """Split a completed session's final_cost into (playtime_rev, session_sales_rev)
    such that playtime_rev + session_sales_rev == final_cost (zero double counting)."""
    final_cost = Decimal(str(session.final_cost or 0))
    raw_orders = _session_orders_total(session)
    effective_orders = min(final_cost, raw_orders)
    playtime = max(Decimal("0"), final_cost - effective_orders)
    return playtime, effective_orders


def _day_revenue(day, start_hour, source="all"):
    start, end = day_bounds(day, start_hour=start_hour)
    if source == "all":
        session_total = Session.objects.filter(end_time__gte=start, end_time__lt=end).aggregate(
            total=Sum("final_cost")
        )["total"] or Decimal("0")
        sale_total = Sale.objects.filter(timestamp__gte=start, timestamp__lt=end).aggregate(
            total=Sum("total_price")
        )["total"] or Decimal("0")
        return _money(session_total + sale_total)

    day_sessions = Session.objects.filter(end_time__gte=start, end_time__lt=end).prefetch_related("orders")
    if source == "sessions":
        playtime_total = sum((_session_split_revenue(s)[0] for s in day_sessions), Decimal("0"))
        return _money(playtime_total)

    # source == "sales": standalone sales + café orders added inside completed sessions
    sale_total = Sale.objects.filter(timestamp__gte=start, timestamp__lt=end).aggregate(
        total=Sum("total_price")
    )["total"] or Decimal("0")
    session_sales_total = sum((_session_split_revenue(s)[1] for s in day_sessions), Decimal("0"))
    return _money(sale_total + session_sales_total)


class AnalyticsView(APIView):
    permission_classes = [IsOwner]

    def get(self, request):
        source = (request.query_params.get("source") or "all").strip().lower()
        if source not in ("all", "sessions", "sales"):
            raise ValidationError({"source": "Use all, sessions, or sales."})
        include_sessions = source in ("all", "sessions")
        include_sales = source in ("all", "sales")

        start_date, end_date = get_date_range_from_request(request)
        detail_raw = request.query_params.get("detail_date") or end_date.isoformat()
        detail_date = parse_date(detail_raw)
        if not detail_date:
            raise ValidationError({"detail_date": "Use YYYY-MM-DD."})
        if detail_date < start_date or detail_date > end_date:
            detail_date = end_date

        start_hour = get_start_hour()
        range_start, range_end = day_bounds(start_date, end_date, start_hour=start_hour)

        sessions = Session.objects.all()
        # Fetch completed sessions in range for all modes so source="sales" includes session-attached café orders
        completed_in_range = list(
            sessions.filter(
                end_time__gte=range_start,
                end_time__lt=range_end,
            )
            .select_related("resource_unit", "resource_unit__resource_type")
            .prefetch_related("orders__inventory_item")
        )
        completed = completed_in_range if include_sessions else []
        standalone_sales = (
            list(
                Sale.objects.filter(
                    timestamp__gte=range_start,
                    timestamp__lt=range_end,
                )
                .select_related("user")
                .prefetch_related("items__inventory_item")
            )
            if include_sales
            else []
        )

        # Current currency & comparison exchange rate (strictly for ≈ comparison display)
        currency_settings = CurrencySettings.get_solo()
        base_currency = get_base_currency(currency_settings)
        comparison_currency = currency_settings.comparison_currency_code
        today_rate = (
            float(currency_settings.local_units_per_usd or 1)
            if currency_settings.local_currency_enabled
            else None
        )

        # Revenue & Cost Breakdown (conserving playtime + session_sales == session final_cost)
        playtime_revenue_total = Decimal("0")
        session_sales_revenue_total = Decimal("0")
        session_sales_cost_total = Decimal("0")
        standalone_revenue_total = Decimal("0")
        standalone_cost_total = Decimal("0")

        # Professional separation: Tracked Inventory (known unit cost) vs Made-to-Order Café (price only)
        tracked_sales_revenue = Decimal("0")
        tracked_sales_cost = Decimal("0")
        made_to_order_revenue = Decimal("0")
        made_to_order_quantity = 0
        mto_by_name = {}

        revenue_usd = Decimal("0")
        unknown_transaction_count = 0

        for obj in completed_in_range:
            play_rev, ord_rev = _session_split_revenue(obj)
            ord_cost = _session_orders_cost(obj)
            playtime_revenue_total += play_rev
            session_sales_revenue_total += ord_rev
            session_sales_cost_total += ord_cost

            if include_sales:
                for order in obj.orders.all():
                    if _is_line_made_to_order(order):
                        made_to_order_revenue += order.total_price
                        made_to_order_quantity += order.quantity
                        entry = mto_by_name.setdefault(
                            order.item_name, {"name": order.item_name, "quantity": 0, "revenue": Decimal("0")}
                        )
                        entry["quantity"] += order.quantity
                        entry["revenue"] += order.total_price
                    else:
                        tracked_sales_revenue += order.total_price
                        tracked_sales_cost += order.quantity * order.unit_cost

            rev_usd = _invoice_usd_revenue_session(obj, base_currency=base_currency)
            if source == "all":
                if rev_usd is None:
                    unknown_transaction_count += 1
                else:
                    revenue_usd += rev_usd
            elif source == "sessions":
                if rev_usd is None:
                    unknown_transaction_count += 1
                else:
                    revenue_usd += max(Decimal("0"), rev_usd - ord_rev)
            elif source == "sales" and ord_rev > 0:
                if rev_usd is None:
                    unknown_transaction_count += 1
                else:
                    revenue_usd += min(rev_usd, ord_rev)

        for obj in standalone_sales:
            sale_cost = _sale_tracked_cost(obj)
            standalone_revenue_total += obj.total_price or Decimal("0")
            standalone_cost_total += sale_cost

            sale_items = list(obj.items.all())
            if not sale_items:
                tracked_sales_revenue += obj.total_price or Decimal("0")
                tracked_sales_cost += sale_cost
            else:
                for item in sale_items:
                    if _is_line_made_to_order(item):
                        made_to_order_revenue += item.total_price
                        made_to_order_quantity += item.quantity
                        entry = mto_by_name.setdefault(
                            item.item_name, {"name": item.item_name, "quantity": 0, "revenue": Decimal("0")}
                        )
                        entry["quantity"] += item.quantity
                        entry["revenue"] += item.total_price
                    else:
                        tracked_sales_revenue += item.total_price
                        tracked_sales_cost += item.quantity * item.unit_cost

            rev_usd = _invoice_usd_revenue_sale(obj, base_currency=base_currency)
            if rev_usd is None:
                unknown_transaction_count += 1
            else:
                revenue_usd += rev_usd

        top_made_to_order = [
            {
                "name": row["name"],
                "quantity": row["quantity"],
                "revenue": _money(row["revenue"]),
            }
            for row in sorted(
                mto_by_name.values(),
                key=lambda r: (-r["revenue"], -r["quantity"], r["name"]),
            )[:5]
        ]

        if source == "all":
            total_revenue_dec = playtime_revenue_total + session_sales_revenue_total + standalone_revenue_total
            total_cost_dec = session_sales_cost_total + standalone_cost_total
        elif source == "sessions":
            total_revenue_dec = playtime_revenue_total
            total_cost_dec = Decimal("0")
        else:  # source == "sales"
            total_revenue_dec = standalone_revenue_total + session_sales_revenue_total
            total_cost_dec = standalone_cost_total + session_sales_cost_total

        total_revenue = float(total_revenue_dec)
        total_cost = float(total_cost_dec)

        expense_months = MonthlyExpense.objects.filter(
            month__gte=_month_start(start_date),
            month__lte=_month_start(end_date),
        )
        monthly_expenses = sum((expense.total for expense in expense_months), Decimal("0"))

        net_profit = total_revenue - total_cost
        net_profit_after_expenses = net_profit - float(monthly_expenses)

        most_used = (
            sessions.filter(start_time__gte=range_start, start_time__lt=range_end)
            .values("resource_unit__code", "resource_unit__resource_type__name")
            .annotate(count=Count("id"))
            .order_by("-count")[:5]
            if include_sessions
            else []
        )
        active_count = sessions.filter(end_time__isnull=True).count()

        daily_breakdown = []
        cursor = start_date
        while cursor <= end_date:
            day_all_sessions = [
                session
                for session in completed_in_range
                if business_date_of(session.end_time, start_hour) == cursor
            ]
            day_sessions = day_all_sessions if include_sessions else []
            day_sales = [
                sale
                for sale in standalone_sales
                if business_date_of(sale.timestamp, start_hour) == cursor
            ]

            day_playtime = sum((_session_split_revenue(s)[0] for s in day_all_sessions), Decimal("0"))
            day_session_orders_rev = sum((_session_split_revenue(s)[1] for s in day_all_sessions), Decimal("0"))
            day_session_orders_cost = sum((_session_orders_cost(s) for s in day_all_sessions), Decimal("0"))
            day_session_orders_count = sum((len(list(s.orders.all())) for s in day_all_sessions), 0)
            sales_revenue = sum((sale.total_price for sale in day_sales), Decimal("0"))
            sales_cost = sum((_sale_tracked_cost(sale) for sale in day_sales), Decimal("0"))

            day_tracked_rev = Decimal("0")
            day_tracked_cost = Decimal("0")
            day_mto_rev = Decimal("0")
            day_mto_qty = 0
            if include_sales:
                for s in day_all_sessions:
                    for ord_item in s.orders.all():
                        if _is_line_made_to_order(ord_item):
                            day_mto_rev += ord_item.total_price
                            day_mto_qty += ord_item.quantity
                        else:
                            day_tracked_rev += ord_item.total_price
                            day_tracked_cost += ord_item.quantity * ord_item.unit_cost
                for sale in day_sales:
                    s_items = list(sale.items.all())
                    if not s_items:
                        day_tracked_rev += sale.total_price or Decimal("0")
                        day_tracked_cost += _sale_tracked_cost(sale)
                    else:
                        for it in s_items:
                            if _is_line_made_to_order(it):
                                day_mto_rev += it.total_price
                                day_mto_qty += it.quantity
                            else:
                                day_tracked_rev += it.total_price
                                day_tracked_cost += it.quantity * it.unit_cost

            if source == "all":
                session_revenue = day_playtime + day_session_orders_rev
                total_day_revenue = session_revenue + sales_revenue
                total_day_cost = day_session_orders_cost + sales_cost
            elif source == "sessions":
                session_revenue = day_playtime
                total_day_revenue = day_playtime
                total_day_cost = Decimal("0")
            else:  # sales
                session_revenue = Decimal("0")
                total_day_revenue = sales_revenue + day_session_orders_rev
                total_day_cost = sales_cost + day_session_orders_cost

            actual_usd = Decimal("0")
            actual_local = Decimal("0")
            day_revenue_usd = Decimal("0")

            for session in day_all_sessions:
                play_rev, ord_rev = _session_split_revenue(session)
                cur = session.original_payment_currency
                rev = _invoice_usd_revenue_session(session, base_currency=base_currency)
                if source == "all":
                    if cur == base_currency and _is_known(cur, session.exchange_rate):
                        actual_usd += session.original_payment_amount or session.final_cost or Decimal("0")
                    elif cur not in (None, "", base_currency, "UNKNOWN") and _is_known(cur, session.exchange_rate):
                        actual_local += session.original_payment_amount or Decimal("0")
                    if rev is not None:
                        day_revenue_usd += rev
                elif source == "sessions":
                    if rev is not None:
                        day_revenue_usd += max(Decimal("0"), rev - ord_rev)
                    if cur == base_currency and _is_known(cur, session.exchange_rate):
                        actual_usd += play_rev
                    elif cur not in (None, "", base_currency, "UNKNOWN") and _is_known(cur, session.exchange_rate):
                        actual_local += round_money(play_rev * session.exchange_rate)
                elif source == "sales" and ord_rev > 0:
                    if rev is not None:
                        day_revenue_usd += min(rev, ord_rev)
                    if cur == base_currency and _is_known(cur, session.exchange_rate):
                        actual_usd += ord_rev
                    elif cur not in (None, "", base_currency, "UNKNOWN") and _is_known(cur, session.exchange_rate):
                        actual_local += round_money(ord_rev * session.exchange_rate)

            for sale in day_sales:
                cur = sale.payment_currency
                if cur == base_currency and _is_known(cur, sale.exchange_rate):
                    actual_usd += sale.paid_amount or sale.total_price or Decimal("0")
                elif cur not in (None, "", base_currency, "UNKNOWN") and _is_known(cur, sale.exchange_rate):
                    actual_local += sale.paid_amount or Decimal("0")
                rev = _invoice_usd_revenue_sale(sale, base_currency=base_currency)
                if rev is not None:
                    day_revenue_usd += rev

            daily_breakdown.append(
                {
                    "date": cursor.isoformat(),
                    "sessionsCount": len(day_sessions),
                    # Refunds are negative sales: counted in the money, not as sales.
                    "salesCount": sum(1 for sale in day_sales if not sale.refund_of_id),
                    "sessionOrdersCount": day_session_orders_count if include_sales else 0,
                    "sessionRevenue": _money(session_revenue),
                    "playtimeRevenue": _money(day_playtime) if include_sessions else 0.0,
                    "sessionProductRevenue": _money(day_session_orders_rev),
                    "sessionProductCost": _money(day_session_orders_cost),
                    "salesRevenue": _money(sales_revenue),
                    "salesCapital": _money(sales_cost),
                    "trackedSalesRevenue": _money(day_tracked_rev),
                    "trackedSalesCost": _money(day_tracked_cost),
                    "madeToOrderRevenue": _money(day_mto_rev),
                    "madeToOrderQuantity": day_mto_qty,
                    "totalRevenue": _money(total_day_revenue),
                    "totalCost": _money(total_day_cost),
                    "grossProfit": _money(total_day_revenue - total_day_cost),
                    "revenueUsd": _money(day_revenue_usd),
                    "actualUsdReceived": _money(actual_usd),
                    "actualLocalReceived": _money(actual_local),
                }
            )
            cursor += timedelta(days=1)

        detail_sessions = []
        for session in completed:
            if business_date_of(session.end_time, start_hour) != detail_date:
                continue
            play_rev, ord_rev = _session_split_revenue(session)
            detail_sessions.append(
                {
                    "id": session.id,
                    "name": session.customer_name,
                    "stationId": session.resource_unit.code,
                    "deviceType": session.resource_unit.resource_type.name,
                    "startTime": session.start_time.isoformat(),
                    "endTime": session.end_time.isoformat() if session.end_time else None,
                    "durationMinutes": _money(session.final_duration_minutes),
                    "discount": _money(session.discount),
                    "playtimeRevenue": _money(play_rev),
                    "sessionProductRevenue": _money(ord_rev),
                    "sessionProductCost": _money(_session_orders_cost(session)),
                    "finalTotal": _money(play_rev if source == "sessions" else session.final_cost),
                    "paymentCurrency": session.original_payment_currency or "UNKNOWN",
                    "paidAmount": _money(session.original_payment_amount) if session.original_payment_amount is not None else None,
                    "exchangeRate": float(session.exchange_rate) if session.exchange_rate is not None else None,
                    "pricingTier": (session.metadata or {}).get("pricing_tier"),
                    "dailyNumber": (session.metadata or {}).get("daily_number"),
                    "autoNameKind": (session.metadata or {}).get("auto_name_kind"),
                    "groupId": ((session.metadata or {}).get("bulk_group") or {}).get("group_id"),
                    "groupNumber": ((session.metadata or {}).get("bulk_group") or {}).get("group_number"),
                    "billingSegments": session.get_billing_segments(session.end_time),
                    "orders": [
                        {
                            "id": order.id,
                            "name": order.item_name,
                            "quantity": order.quantity,
                            "unitPrice": _money(order.unit_price),
                            "unitCost": 0.0 if _is_line_made_to_order(order) else _money(order.unit_cost),
                            "totalPrice": _money(order.total_price),
                            "totalCost": 0.0 if _is_line_made_to_order(order) else _money(order.quantity * order.unit_cost),
                            "isMadeToOrder": _is_line_made_to_order(order),
                            "note": order.note,
                        }
                        for order in session.orders.all()
                    ],
                }
            )

        detail_sales = []
        for sale in standalone_sales:
            if business_date_of(sale.timestamp, start_hour) != detail_date:
                continue
            sale_items = list(sale.items.all())
            sale_tracked_cost = _sale_tracked_cost(sale)
            has_mto = any(_is_line_made_to_order(it) for it in sale_items)
            has_tracked = (not sale_items) or any(not _is_line_made_to_order(it) for it in sale_items)
            detail_sales.append(
                {
                    "id": sale.id,
                    "isRefund": bool(sale.refund_of_id),
                    "refundOf": sale.refund_of_id,
                    "reason": sale.reason,
                    "timestamp": sale.timestamp.isoformat(),
                    "username": sale.user.username,
                    "totalPrice": _money(sale.total_price),
                    "totalCost": _money(sale_tracked_cost),
                    "profit": _money((sale.total_price or Decimal("0")) - sale_tracked_cost),
                    "hasMadeToOrderItems": has_mto,
                    "hasTrackedItems": has_tracked,
                    "isAllMadeToOrder": has_mto and not has_tracked,
                    "paymentCurrency": sale.payment_currency or "UNKNOWN",
                    "paidAmount": _money(sale.paid_amount) if sale.paid_amount is not None else None,
                    "exchangeRate": float(sale.exchange_rate) if sale.exchange_rate is not None else None,
                    "items": [
                        {
                            "id": item.id,
                            "name": item.item_name,
                            "quantity": item.quantity,
                            "unitPrice": _money(item.unit_price),
                            "unitCost": 0.0 if _is_line_made_to_order(item) else _money(item.unit_cost),
                            "totalPrice": _money(item.total_price),
                            "totalCost": 0.0 if _is_line_made_to_order(item) else _money(item.quantity * item.unit_cost),
                            "isMadeToOrder": _is_line_made_to_order(item),
                            "note": item.note,
                        }
                        for item in sale_items
                    ],
                }
            )

        detail_session_sales = []
        if include_sales:
            for session in completed_in_range:
                if business_date_of(session.end_time, start_hour) != detail_date:
                    continue
                for order in session.orders.all():
                    mto = _is_line_made_to_order(order)
                    order_cost = Decimal("0") if mto else (order.quantity * order.unit_cost)
                    detail_session_sales.append(
                        {
                            "id": order.id,
                            "sessionId": session.id,
                            "sessionName": session.customer_name,
                            "stationId": session.resource_unit.code,
                            "timestamp": (order.timestamp or session.end_time).isoformat(),
                            "name": order.item_name,
                            "quantity": order.quantity,
                            "unitPrice": _money(order.unit_price),
                            "unitCost": _money(Decimal("0") if mto else order.unit_cost),
                            "totalPrice": _money(order.total_price),
                            "totalCost": _money(order_cost),
                            "profit": _money(order.total_price - order_cost),
                            "isMadeToOrder": mto,
                            "note": order.note,
                        }
                    )

        actual_usd_total = sum((day["actualUsdReceived"] for day in daily_breakdown), 0)
        actual_local_total = sum((day["actualLocalReceived"] for day in daily_breakdown), 0)

        today = business_today(start_hour)

        return Response(
            {
                "source": source,
                "baseCurrency": base_currency,
                "comparisonCurrency": comparison_currency,
                "comparisonEnabled": bool(
                    currency_settings.local_currency_enabled
                    and currency_settings.local_units_per_usd
                ),
                "comparisonRate": today_rate,
                "businessToday": today.isoformat(),
                "todayRevenue": _day_revenue(today, start_hour, source),
                "yesterdayRevenue": _day_revenue(today - timedelta(days=1), start_hour, source),
                "activeSessions": active_count,
                # revenueBase / revenueUsd: each invoice converted into base currency at its own frozen rate
                "revenueBase": float(revenue_usd),
                "revenueUsd": float(revenue_usd),
                # completedRevenue: legacy aggregate (includes unknowns) — kept for compat
                "completedRevenue": total_revenue,
                "playtimeRevenue": _money(playtime_revenue_total) if include_sessions else 0.0,
                "sessionSalesRevenue": _money(session_sales_revenue_total) if include_sales else 0.0,
                "standaloneSalesRevenue": _money(standalone_revenue_total) if include_sales else 0.0,
                "totalCafeRevenue": _money(standalone_revenue_total + session_sales_revenue_total) if include_sales else 0.0,
                "trackedSalesRevenue": _money(tracked_sales_revenue) if include_sales else 0.0,
                "trackedSalesCost": _money(tracked_sales_cost) if include_sales else 0.0,
                "trackedSalesProfit": _money(tracked_sales_revenue - tracked_sales_cost) if include_sales else 0.0,
                "madeToOrderRevenue": _money(made_to_order_revenue) if include_sales else 0.0,
                "madeToOrderQuantity": made_to_order_quantity if include_sales else 0,
                "topMadeToOrderItems": top_made_to_order if include_sales else [],
                "unknownTransactionCount": unknown_transaction_count,
                # todayRate: current rate so frontend can show ≈ local equivalent
                "todayRate": today_rate,
                "totalCost": total_cost,
                "inventoryNetProfit": net_profit,
                "monthlyExpenses": float(monthly_expenses),
                "netProfit": net_profit_after_expenses,
                "actualUsdReceived": _money(actual_usd_total),
                "actualLocalReceived": _money(actual_local_total),
                "mostUsedResources": list(most_used),
                "dailyBreakdown": daily_breakdown,
                "detail": {
                    "date": detail_date.isoformat(),
                    "sessions": detail_sessions,
                    "sales": detail_sales,
                    "sessionSales": detail_session_sales,
                },
                "dateRange": {
                    "start": start_date.isoformat(),
                    "end": end_date.isoformat(),
                },
            }
        )
