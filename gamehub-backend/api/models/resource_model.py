from decimal import Decimal, InvalidOperation
import re
from django.core.exceptions import ValidationError
from django.db import models


ALLOWED_DEVICE_COLORS = (
    "rose",
    "blue",
    "emerald",
    "amber",
    "violet",
    "cyan",
    "orange",
    "slate",
    "pink",
    "teal",
)

DEVICE_CATEGORY_PC = "PC"
DEVICE_CATEGORY_CONSOLE = "CONSOLE"
DEVICE_CATEGORY_TABLE = "TABLE"
DEVICE_CATEGORY_OTHER = "OTHER"
ALLOWED_DEVICE_CATEGORIES = (
    DEVICE_CATEGORY_PC,
    DEVICE_CATEGORY_CONSOLE,
    DEVICE_CATEGORY_TABLE,
    DEVICE_CATEGORY_OTHER,
)


def normalize_device_category(value):
    cat = str(value or "").strip().upper()
    if not cat:
        return ""
    if cat not in ALLOWED_DEVICE_CATEGORIES:
        raise ValidationError(
            f"Unsupported device category '{cat}'. Choose one of: {', '.join(ALLOWED_DEVICE_CATEGORIES)}."
        )
    return cat


def infer_device_category(code="", name=""):
    combined = f"{code} {name}".lower()
    if any(k in combined for k in ("pc", "computer", "كمبيوتر", "حاسوب")):
        return DEVICE_CATEGORY_PC
    if any(k in combined for k in ("ps", "playstation", "xbox", "console", "بلايستيشن", "سوني")):
        return DEVICE_CATEGORY_CONSOLE
    if any(k in combined for k in ("billiard", "pool", "ping", "pong", "snooker", "table", "بلياردو", "بينغ", "طاولة")):
        return DEVICE_CATEGORY_TABLE
    return DEVICE_CATEGORY_OTHER


def normalize_device_color(value):
    color = str(value or "").strip().lower()
    if not color:
        return ""
    if color not in ALLOWED_DEVICE_COLORS:
        raise ValidationError(
            f"Unsupported device color '{color}'. Choose one of: {', '.join(ALLOWED_DEVICE_COLORS)}."
        )
    return color


def _slugify_tier_id(raw_value, fallback_index):
    slug = re.sub(r"[^a-z0-9_-]+", "_", str(raw_value or "").strip().lower()).strip("_")
    return (slug or f"tier_{fallback_index}")[:40]


def normalize_pricing_tiers(tiers):
    """Validate and normalize a device's optional pricing tiers list."""
    if tiers is None:
        return []
    if not isinstance(tiers, list):
        raise ValidationError("pricing_tiers must be a list.")

    normalized = []
    seen_ids = set()
    for idx, item in enumerate(tiers, start=1):
        if not isinstance(item, dict):
            raise ValidationError("Each pricing tier must be an object.")
        label = str(item.get("label") or "").strip()
        if not label:
            raise ValidationError("Each pricing tier must have a label.")
        if len(label) > 60:
            raise ValidationError("Pricing tier label cannot exceed 60 characters.")

        raw_price = item.get("price")
        if raw_price in (None, ""):
            raise ValidationError(f"Pricing tier '{label}' requires a price.")
        try:
            price = Decimal(str(raw_price))
        except (InvalidOperation, ValueError, TypeError):
            raise ValidationError(f"Pricing tier '{label}' must have a valid price.")
        if price < 0:
            raise ValidationError(f"Pricing tier '{label}' price cannot be negative.")

        base_id = _slugify_tier_id(item.get("id") or label, idx)
        tier_id = base_id
        suffix = 2
        while tier_id in seen_ids:
            tier_id = f"{base_id[:34]}_{suffix}"
            suffix += 1
        seen_ids.add(tier_id)

        normalized.append(
            {
                "id": tier_id,
                "label": label,
                "price": str(price.quantize(Decimal("0.01"))),
            }
        )
    return normalized


# Price matrix stored in pricing_tiers. Standard 1-2 controllers is base_price.
#   p3 = standard 3P    multi = standard 4P    vip = VIP (1-2P)
#   vip_p3 = VIP 3P     vip_p4 = VIP 4P
CONTROLLER_TIER_IDS = frozenset({"p3", "multi", "vip_p3", "vip_p4"})


def filter_pricing_tiers_for_category(tiers, category):
    """Controller-count prices (3P / 4P) only apply to consoles."""
    resolved = category or DEVICE_CATEGORY_OTHER
    if resolved == DEVICE_CATEGORY_CONSOLE:
        return list(tiers or [])
    return [
        t for t in (tiers or [])
        if str(t.get("id") or "").lower() not in CONTROLLER_TIER_IDS
    ]


class ResourceType(models.Model):
    PRICING_HOURLY = "HOURLY"
    PRICING_FIXED = "FIXED"
    PRICING_PER_GAME = "PER_GAME"

    PRICING_STRATEGIES = (
        (PRICING_HOURLY, "Hourly"),
        (PRICING_FIXED, "Fixed"),
        (PRICING_PER_GAME, "Per Game"),
    )

    name = models.CharField(max_length=120)
    code = models.CharField(max_length=30, unique=True)
    prefix = models.CharField(max_length=10)
    pricing_strategy = models.CharField(
        max_length=20, choices=PRICING_STRATEGIES, default=PRICING_HOURLY
    )
    base_price = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    metadata = models.JSONField(default=dict, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]

    def get_category(self):
        raw = (self.metadata or {}).get("category")
        try:
            normalized = normalize_device_category(raw)
            if normalized:
                return normalized
        except ValidationError:
            pass
        return infer_device_category(self.code, self.name)

    def get_color(self):
        raw = (self.metadata or {}).get("color")
        try:
            return normalize_device_color(raw)
        except ValidationError:
            return ""

    def get_pricing_tiers(self):
        raw = (self.metadata or {}).get("pricing_tiers")
        if not isinstance(raw, list):
            return []
        try:
            normalized = normalize_pricing_tiers(raw)
            return filter_pricing_tiers_for_category(normalized, self.get_category())
        except ValidationError:
            return []

    def find_pricing_tier(self, tier_id):
        target = str(tier_id or "").strip().lower()
        if not target:
            return None
        for tier in self.get_pricing_tiers():
            if tier["id"].lower() == target:
                return tier
        return None

    def __str__(self):
        return self.name

class ResourceUnit(models.Model):
    STATUS_ACTIVE = "ACTIVE"
    STATUS_STOPPED = "STOPPED"
    STATUS_AVAILABLE = STATUS_ACTIVE
    STATUS_MAINTENANCE = STATUS_STOPPED
    STATUS_DISABLED = STATUS_STOPPED

    STATUS_CHOICES = (
        (STATUS_ACTIVE, "Working"),
        (STATUS_STOPPED, "Stopped"),
    )

    resource_type = models.ForeignKey(
        ResourceType, related_name="units", on_delete=models.PROTECT
    )
    code = models.CharField(max_length=50, unique=True)
    display_name = models.CharField(max_length=120, blank=True)
    status = models.CharField(
        max_length=20, choices=STATUS_CHOICES, default=STATUS_ACTIVE
    )
    metadata = models.JSONField(default=dict, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["code"]

    def __str__(self):
        return self.display_name or self.code
