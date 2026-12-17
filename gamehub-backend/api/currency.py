from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from django.core.exceptions import ValidationError

from api.models import CurrencySettings


USD_CURRENCY = CurrencySettings.BASE_CURRENCY_USD
SYP_CURRENCY = CurrencySettings.BASE_CURRENCY_SYP
MONEY_QUANT = Decimal("0.01")
# 12 decimals: 1/13800 rounded to 6 decimals was off by up to 0.6% on USD payments.
RATE_QUANT = Decimal("0.000000000001")


def round_money(amount):
    return Decimal(str(amount)).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)


def get_currency_settings():
    return CurrencySettings.get_solo()


def get_base_currency(settings=None):
    settings = settings or get_currency_settings()
    return (settings.base_currency_code or USD_CURRENCY).strip().upper()


def _normalize_currency(currency_code, default=USD_CURRENCY):
    return (currency_code or default or "").strip().upper()


def _require_enabled_local(settings):
    if not settings.local_currency_enabled:
        raise ValidationError("Comparison currency is not enabled.")
    if not settings.local_units_per_usd:
        raise ValidationError("Comparison exchange rate is not configured.")
    if settings.local_units_per_usd <= 0:
        raise ValidationError("Comparison exchange rate must be greater than 0.")
    if get_base_currency(settings) == USD_CURRENCY and not settings.local_currency_code:
        raise ValidationError("Comparison currency code is not configured.")


def usd_to_local(usd_amount, settings=None):
    settings = settings or get_currency_settings()
    _require_enabled_local(settings)
    return round_money(Decimal(str(usd_amount)) * settings.local_units_per_usd)


def local_to_usd(local_amount, settings=None):
    settings = settings or get_currency_settings()
    _require_enabled_local(settings)
    return round_money(Decimal(str(local_amount)) / settings.local_units_per_usd)


def base_to_comparison(amount, settings=None):
    settings = settings or get_currency_settings()
    base = get_base_currency(settings)
    if base == SYP_CURRENCY:
        return local_to_usd(amount, settings)
    return usd_to_local(amount, settings)


def frozen_rate_for_currency(payment_currency, settings=None):
    """
    Return the exchange rate to freeze on a transaction (payment_units per 1 base_unit).
    Always returns a Decimal — never None.
      base currency (USD or SYP)     → Decimal("1")
      comparison currency (USD base) → settings.local_units_per_usd
      comparison currency (SYP base) → 1 / settings.local_units_per_usd
    """
    settings = settings or get_currency_settings()
    base = get_base_currency(settings)
    code = _normalize_currency(payment_currency, default=base)
    if code == base:
        return Decimal("1")
    if settings.local_units_per_usd and settings.local_units_per_usd > 0:
        if base == USD_CURRENCY:
            local_code = _normalize_currency(settings.local_currency_code, default="")
            if local_code and code == local_code:
                return Decimal(str(settings.local_units_per_usd))
        elif base == SYP_CURRENCY and code == USD_CURRENCY:
            return (Decimal("1") / Decimal(str(settings.local_units_per_usd))).quantize(
                RATE_QUANT, rounding=ROUND_HALF_UP
            )
    return Decimal("1")


def convert_money(amount, from_currency, to_currency, settings=None):
    settings = settings or get_currency_settings()
    base = get_base_currency(settings)
    from_code = _normalize_currency(from_currency, default=base)
    to_code = _normalize_currency(to_currency, default=base)

    try:
        decimal_amount = Decimal(str(amount))
    except (InvalidOperation, ValueError):
        raise ValidationError("Amount must be a valid decimal value.")

    if from_code == to_code:
        return round_money(decimal_amount)

    # local_units_per_usd always expresses: 1 USD = rate <local_code> (SYP by default when base is SYP)
    non_usd_code = (
        SYP_CURRENCY
        if base == SYP_CURRENCY
        else _normalize_currency(settings.local_currency_code, default="")
    )
    if from_code == USD_CURRENCY and non_usd_code and to_code == non_usd_code:
        return usd_to_local(decimal_amount, settings)
    if non_usd_code and from_code == non_usd_code and to_code == USD_CURRENCY:
        return local_to_usd(decimal_amount, settings)

    raise ValidationError("Unsupported currency conversion.")


def amount_in_payment_currency(base_amount, payment_currency, rate, settings=None):
    """What the customer pays in `payment_currency` for `base_amount`.

    Converts with the configured rate directly instead of multiplying by the
    rounded frozen rate, so a SYP bill paid in USD comes out exact.
    """
    base_amount = Decimal(str(base_amount or 0))
    if rate == 1:
        return round_money(base_amount)
    settings = settings or get_currency_settings()
    try:
        return convert_money(base_amount, get_base_currency(settings), payment_currency, settings)
    except ValidationError:
        return round_money(base_amount * rate)
