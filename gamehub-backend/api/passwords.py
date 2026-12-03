from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError


def password_problems(password, user=None):
    """Run AUTH_PASSWORD_VALIDATORS and return their messages (empty if strong enough)."""
    try:
        validate_password(password, user=user)
    except DjangoValidationError as exc:
        return list(exc.messages)
    return []
