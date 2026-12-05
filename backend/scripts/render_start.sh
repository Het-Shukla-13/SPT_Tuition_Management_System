#!/bin/sh
# Start command for Render (render.yaml -> dockerCommand).
# Applies migrations (without the per-query time limit, since they can run
# long) and makes sure the cache table exists, then starts the API.
# A script instead of an inline `sh -c "..."`: Render keeps the quotes of an
# inline command, so the shell would look for one program named after the
# whole string.
set -e

DB_STATEMENT_TIMEOUT_MS=0 python manage.py migrate --noinput
DB_STATEMENT_TIMEOUT_MS=0 python manage.py createcachetable

exec gunicorn config.wsgi:application --config gunicorn.conf.py
