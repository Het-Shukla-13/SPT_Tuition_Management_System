"""Local development settings."""

from .base import *  # noqa: F403
from .base import MIDDLEWARE, REST_FRAMEWORK, env

DEBUG = env.bool("DJANGO_DEBUG", default=True)
ALLOWED_HOSTS = env.list("DJANGO_ALLOWED_HOSTS", default=["localhost", "127.0.0.1"])

# `docker compose up` runs this settings module under gunicorn, which (unlike
# runserver) doesn't serve static files, so the admin and Swagger would load
# without CSS. The compose file sets DJANGO_SERVE_STATIC=True to let WhiteNoise
# serve them, exactly as in production.
if env.bool("DJANGO_SERVE_STATIC", default=False):
    MIDDLEWARE = [*MIDDLEWARE]
    MIDDLEWARE.insert(
        MIDDLEWARE.index("django.middleware.security.SecurityMiddleware") + 1,
        "whitenoise.middleware.WhiteNoiseMiddleware",
    )

# The browsable API is handy while developing; never enabled in production.
REST_FRAMEWORK["DEFAULT_RENDERER_CLASSES"] = [
    "rest_framework.renderers.JSONRenderer",
    "rest_framework.renderers.BrowsableAPIRenderer",
]

# Local http://localhost has no HTTPS; keep Swagger's body-token flow working.
REFRESH_COOKIE_SECURE = env.bool("REFRESH_COOKIE_SECURE", default=False)
REFRESH_TOKEN_IN_BODY = env.bool("REFRESH_TOKEN_IN_BODY", default=True)
