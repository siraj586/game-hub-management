"""
URL configuration for gamehub_project project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/5.2/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.conf import settings
from django.contrib import admin
from django.urls import path, include
from api.views import CustomObtainAuthToken
from drf_spectacular.views import (
    SpectacularAPIView,
    SpectacularRedocView,
    SpectacularSwaggerView,
)
from rest_framework.permissions import AllowAny


urlpatterns = [
    path("api/auth/login/", CustomObtainAuthToken.as_view()),
    path("api/", include("api.urls")),
]

# Development only by default (see ENABLE_ADMIN in settings).
if settings.ENABLE_ADMIN:
    urlpatterns.append(path("admin/", admin.site.urls))

# Development only by default (see ENABLE_API_DOCS in settings).
if settings.ENABLE_API_DOCS:
    _docs = {"permission_classes": [AllowAny]}
    urlpatterns += [
        path("api/schema/", SpectacularAPIView.as_view(**_docs), name="schema"),
        path(
            "api/schema/swagger-ui/",
            SpectacularSwaggerView.as_view(url_name="schema", **_docs),
            name="swagger-ui",
        ),
        path(
            "api/schema/redoc/",
            SpectacularRedocView.as_view(url_name="schema", **_docs),
            name="redoc",
        ),
    ]

