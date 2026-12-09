from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from rest_framework import viewsets
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.authtoken.views import ObtainAuthToken

from api.authentication import issue_token, rotate_token
from api.models import User, FeatureFlag, StaffPermission
from api.passwords import password_problems
from .auth_view import _shop_name_from_flags, _set_shop_name
from api.serializers import UserSerializer
from api.throttles import LoginRateThrottle
from .permissions_view import IsOwner, is_owner_user


class UserViewSet(viewsets.ModelViewSet):
    serializer_class = UserSerializer
    queryset = User.objects.all().order_by("id")
    permission_classes = [IsOwner]

    def _is_last_owner(self, user):
        return (
            user.role == User.ROLE_OWNER
            and User.objects.filter(role=User.ROLE_OWNER).exclude(id=user.id).count() == 0
        )

    def perform_update(self, serializer):
        user = self.get_object()
        data = serializer.validated_data
        # Own credentials go through /auth/me/, which asks for the current
        # password and hands back a fresh token so the owner stays logged in.
        if user.id == self.request.user.id:
            if data.get("password"):
                raise ValidationError({"password": "Change your own password from My Profile."})
            if data.get("username", user.username) != user.username:
                raise ValidationError({"username": "Change your own username from My Profile."})
        if self._is_last_owner(user):
            if data.get("role", user.role) != User.ROLE_OWNER:
                raise ValidationError({"role": "The last owner account cannot be demoted."})
            if data.get("is_active", user.is_active) is False:
                raise ValidationError({"is_active": "The last owner account cannot be disabled."})
        serializer.save()

    def perform_destroy(self, instance):
        if instance.id == self.request.user.id:
            raise ValidationError({"user": "You cannot delete your own account."})
        if self._is_last_owner(instance):
            raise ValidationError({"user": "The last owner account cannot be deleted."})
        instance.delete()


class CustomObtainAuthToken(ObtainAuthToken):
    throttle_classes = [LoginRateThrottle]

    def post(self, request, *args, **kwargs):
        serializer = self.serializer_class(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        user = serializer.validated_data["user"]
        token = issue_token(user)

        return Response(
            {
                "token": token.key,
                "user_id": user.pk,
                "username": user.username,
                "role": user.role,
                "is_superuser": user.is_superuser,
            }
        )


def build_permissions(user):
    permission_fields = StaffPermission.PERMISSION_FIELDS
    if user.is_superuser or user.role == User.ROLE_OWNER:
        return {
            "manage_users": True,
            "manage_settings": True,
            "manage_feature_flags": True,
            "view_audit_logs": True,
            "manage_inventory": True,
            "manage_sessions": True,
            "view_analytics": True,
            **{permission: True for permission in permission_fields},
        }

    if user.role == User.ROLE_STAFF:
        try:
            perms = user.staff_permissions
            granular = {
                permission: getattr(perms, permission)
                for permission in permission_fields
            }
        except StaffPermission.DoesNotExist:
            granular = {permission: False for permission in permission_fields}

        return {
            "manage_users": False,
            "manage_settings": False,
            "manage_feature_flags": False,
            "view_audit_logs": granular["can_view_audit_logs"],
            "manage_inventory": granular["can_manage_inventory"],
            "manage_sessions": any([
                granular["can_start_session"], granular["can_end_session"],
                granular["can_pause_session"], granular["can_resume_session"],
                granular["can_add_session_order"],
                granular["can_remove_session_order"],
            ]),
            "view_analytics": False,
            **granular,
        }

    return {
        "manage_users": False,
        "manage_settings": False,
        "manage_feature_flags": False,
        "view_audit_logs": False,
        "manage_inventory": False,
        "manage_sessions": False,
        "view_analytics": False,
    }


def _serialize_profile(user):
    permissions = build_permissions(user)
    flags = FeatureFlag.objects.all()
    feature_flags = {flag.key: flag.enabled for flag in flags}
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "role": user.role,
        "is_superuser": user.is_superuser,
        "permissions": permissions,
        "features": feature_flags,
        "shop_name": _shop_name_from_flags(),
    }


def _update_own_profile(request):
    """Owner-only profile edit (username, email, password, shop name). A new
    username or password requires the current password. Staff accounts are
    managed by the owner through /users/."""
    user = request.user
    data = request.data
    if not is_owner_user(user):
        raise PermissionDenied("Only the owner can edit account details.")

    wants_username_change = "username" in data and (data.get("username") or "").strip() != user.username
    wants_password_change = bool(data.get("new_password"))

    if wants_username_change or wants_password_change:
        current_password = data.get("current_password") or ""
        if not current_password or not user.check_password(current_password):
            raise ValidationError({"current_password": "Current password is incorrect."})

    if "email" in data:
        email = (data.get("email") or "").strip()
        if email:
            try:
                validate_email(email)
            except DjangoValidationError:
                raise ValidationError({"email": "Enter a valid email address."})
        user.email = email

    if wants_username_change:
        new_username = data.get("username").strip()
        if not new_username:
            raise ValidationError({"username": "Username cannot be blank."})
        if User.objects.filter(username__iexact=new_username).exclude(id=user.id).exists():
            raise ValidationError({"username": "This username is already taken."})
        user.username = new_username

    if wants_password_change:
        new_password = data.get("new_password")
        if "confirm_password" in data and data.get("confirm_password") != new_password:
            raise ValidationError({"confirm_password": "Passwords do not match."})
        if user.check_password(new_password):
            raise ValidationError({"new_password": "The new password must differ from the current one."})
        problems = password_problems(new_password, user)
        if problems:
            raise ValidationError({"new_password": problems})
        user.set_password(new_password)

    user.save()

    if "shop_name" in data:
        _set_shop_name(data.get("shop_name"))

    # A new password logs out every other device: old tokens are revoked and
    # this client receives a fresh one.
    new_token = rotate_token(user) if wants_password_change else None
    return user, new_token


@api_view(["GET", "PATCH"])
@permission_classes([IsAuthenticated])
def current_user_profile(request):
    new_token = None
    if request.method == "PATCH":
        user, new_token = _update_own_profile(request)
    else:
        user = request.user
    payload = _serialize_profile(user)
    if new_token is not None:
        payload["token"] = new_token.key
    return Response(payload)
