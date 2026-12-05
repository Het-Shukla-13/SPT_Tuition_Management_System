"""Phase 8b free hosting: proxy-only access, client IP via the proxy, Brevo email."""

import json
import os
import subprocess
import sys

import pytest
from django.conf import settings as django_settings
from django.http import HttpResponse
from django.test import RequestFactory
from rest_framework.test import APIClient

from apps.common.middleware import ProxySecretMiddleware
from apps.common.request_utils import client_ip

SECRET = "proxy-secret-for-tests-0123456789"


def _run(request):
    seen = {}

    def get_response(req):
        seen["ip"] = client_ip(req)
        seen["xff"] = req.META.get("HTTP_X_FORWARDED_FOR")
        return HttpResponse("ok")

    response = ProxySecretMiddleware(get_response)(request)
    return response, seen


class TestProxySecretMiddleware:
    def test_off_when_no_secret_configured(self, settings):
        settings.PROXY_SHARED_SECRET = ""
        response, seen = _run(RequestFactory().get("/api/v1/auth/me/"))
        assert response.status_code == 200 and seen

    @pytest.mark.parametrize("header", [None, "wrong", SECRET[:-1], SECRET + "x"])
    def test_requests_without_the_secret_are_refused(self, settings, header):
        settings.PROXY_SHARED_SECRET = SECRET
        extra = {"HTTP_X_PROXY_SECRET": header} if header is not None else {}
        response, seen = _run(RequestFactory().get("/api/v1/auth/me/", **extra))
        assert response.status_code == 403 and not seen
        assert json.loads(response.content) == {
            "success": False,
            "message": "Direct access to the API is not allowed.",
            "data": None,
            "errors": None,
            "error_code": "PERMISSION_DENIED",
            "meta": None,
        }

    def test_non_api_paths_are_refused_too(self, settings):
        settings.PROXY_SHARED_SECRET = SECRET
        response, _ = _run(RequestFactory().get("/admin/login/"))
        assert response.status_code == 403

    @pytest.mark.parametrize("path", ["/api/v1/health/", "/api/v1/health/ready/"])
    def test_health_checks_are_exempt(self, settings, path):
        settings.PROXY_SHARED_SECRET = SECRET
        response, _ = _run(RequestFactory().get(path))
        assert response.status_code == 200

    @pytest.mark.parametrize("proxy_count", [0, 1, 2, 3])
    def test_client_ip_comes_from_the_proxy_whatever_the_hop_count(
        self, settings, proxy_count
    ):
        settings.PROXY_SHARED_SECRET = SECRET
        settings.TRUSTED_PROXY_COUNT = proxy_count
        request = RequestFactory().get(
            "/api/v1/auth/me/",
            REMOTE_ADDR="10.0.0.7",
            HTTP_X_PROXY_SECRET=SECRET,
            HTTP_X_PROXY_CLIENT_IP="49.36.1.1",
            # What arrives after Cloudflare and Render append their own hops,
            # with a forged entry the visitor sent first.
            HTTP_X_FORWARDED_FOR="6.6.6.6, 49.36.1.1, 2a06:98c0:3600::103, 10.1.2.3",
        )
        response, seen = _run(request)
        assert response.status_code == 200
        assert seen == {"ip": "49.36.1.1", "xff": "49.36.1.1"}

    def test_invalid_client_ip_header_is_ignored(self, settings):
        settings.PROXY_SHARED_SECRET = SECRET
        settings.TRUSTED_PROXY_COUNT = 0
        request = RequestFactory().get(
            "/api/v1/auth/me/",
            REMOTE_ADDR="10.0.0.7",
            HTTP_X_PROXY_SECRET=SECRET,
            HTTP_X_PROXY_CLIENT_IP="not-an-ip, 1.2.3.4",
        )
        response, seen = _run(request)
        assert response.status_code == 200 and seen["ip"] == "10.0.0.7"


@pytest.mark.django_db
class TestProxySecretEndToEnd:
    def test_direct_api_call_refused_through_the_full_stack(self, settings):
        settings.PROXY_SHARED_SECRET = SECRET
        response = APIClient().post("/api/v1/auth/token/refresh/", {})
        assert response.status_code == 403
        assert response.json()["error_code"] == "PERMISSION_DENIED"
        assert response["X-Request-ID"]

    def test_health_still_answers(self, settings):
        settings.PROXY_SHARED_SECRET = SECRET
        assert APIClient().get("/api/v1/health/ready/").status_code == 200


# ── production settings (imported in a fresh interpreter) ─────────────────
def _import_production(**overrides):
    env = {
        **os.environ,
        "DJANGO_SETTINGS_MODULE": "config.settings.production",
        "DJANGO_SECRET_KEY": "x" * 60,
        "DJANGO_ALLOWED_HOSTS": "api.example.com",
        "DATABASE_URL": "postgres://u:p@db.invalid:5432/d?sslmode=require",
        "EMAIL_BACKEND": "anymail.backends.brevo.EmailBackend",
        "BREVO_API_KEY": "xkeysib-test",
        "RENDER_EXTERNAL_HOSTNAME": "",
        "DB_STATEMENT_TIMEOUT_MS": "30000",
        "SMS_BACKEND": "apps.accounts.services.sms.DisabledSMSBackend",
        **overrides,
    }
    code = (
        "import django; django.setup(); from django.conf import settings as s; "
        "print(s.EMAIL_BACKEND); print(','.join(s.ALLOWED_HOSTS)); "
        "print(s.DATABASES['default']['OPTIONS'].get('options', '-'))"
    )
    return subprocess.run(  # noqa: S603
        [sys.executable, "-c", code],
        cwd=django_settings.BASE_DIR,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


class TestProductionSettings:
    def test_brevo_api_backend_accepted(self):
        result = _import_production()
        assert result.returncode == 0, result.stderr
        lines = result.stdout.splitlines()
        assert lines[0] == "anymail.backends.brevo.EmailBackend"
        assert lines[2] == "-c statement_timeout=30000"

    def test_brevo_without_api_key_refused(self):
        result = _import_production(BREVO_API_KEY="")
        assert result.returncode != 0 and "BREVO_API_KEY" in result.stderr

    def test_render_hostname_is_allowed(self):
        result = _import_production(RENDER_EXTERNAL_HOSTNAME="spt.onrender.com")
        assert result.returncode == 0, result.stderr
        assert result.stdout.splitlines()[1] == "api.example.com,spt.onrender.com"

    def test_statement_timeout_zero_sends_no_options(self):
        # For connection poolers that reject the `options` startup parameter.
        result = _import_production(DB_STATEMENT_TIMEOUT_MS="0")
        assert result.returncode == 0, result.stderr
        assert result.stdout.splitlines()[2] == "-"
