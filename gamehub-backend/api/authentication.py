"""Token login with an expiry, plus helpers to issue and revoke tokens."""
from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from rest_framework.authentication import TokenAuthentication
from rest_framework.authtoken.models import Token
from rest_framework.exceptions import AuthenticationFailed


def token_lifetime():
    return timedelta(hours=settings.TOKEN_TTL_HOURS)


def token_is_expired(token):
    return timezone.now() - token.created >= token_lifetime()


class ExpiringTokenAuthentication(TokenAuthentication):
    def authenticate_credentials(self, key):
        user, token = super().authenticate_credentials(key)
        if token_is_expired(token):
            token.delete()
            raise AuthenticationFailed("Session expired. Please log in again.")
        return user, token


def issue_token(user):
    """Return the user's current token, replacing it if it has expired."""
    token = Token.objects.filter(user=user).first()
    if token and token_is_expired(token):
        token.delete()
        token = None
    if token is None:
        token = Token.objects.create(user=user)
    return token


def revoke_tokens(user):
    """Log the user out everywhere."""
    Token.objects.filter(user=user).delete()


def rotate_token(user):
    """Revoke every old token and issue a fresh one."""
    revoke_tokens(user)
    return Token.objects.create(user=user)
