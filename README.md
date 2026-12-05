# Chalkboard: Sai Personal Tuitions management system

A tuition-institute management platform: OTP / Google sign-in, student
management, test-paper and notes archives with per-student assignment,
fee ledgers, and admin/student dashboards.

| Part | Stack | Status |
|---|---|---|
| `backend/` | Python 3.12, Django 5.2 LTS, DRF, PostgreSQL, SimpleJWT, drf-spectacular | In progress |
| `frontend/` | TBD | After the backend is complete |

---

## Run everything with Docker

One command from the repo root starts the database, the backend and the
frontend (needs Docker Desktop running):

```powershell
docker compose up --build        # build + start; open http://localhost:8080
docker compose up --build -d     # same, in the background
docker compose logs -f backend   # backend logs: emails print here
docker compose exec backend python manage.py createsuperuser   # the first ADMIN
docker compose down              # stop (data is kept)
docker compose down -v           # stop and wipe the database + uploads
```

| Container | What | On your PC |
|---|---|---|
| `db` | PostgreSQL 18 (data in the `pgdata` volume) | `localhost:5433` |
| `backend` | `backend/Dockerfile` (gunicorn), development settings; applies migrations on every start | via the frontend |
| `frontend` | `frontend/Dockerfile`: the built app on nginx, relays `/api/` and `/admin/` to the backend | http://localhost:8080 |

- **Settings:** the backend reads `backend/.env` (see step 4 below), but the
  compose file overrides the database (the `db` container), the allowed hosts
  and `FRONTEND_URL` for this setup. Ports, the Google client ID and other
  options go in an optional root `.env`: copy [`.env.example`](.env.example).
- **Emails** (invite links, login codes) are not sent: they print in
  `docker compose logs -f backend`.
- **Use your existing local database** (with its test data) instead of the
  `db` container: in the root `.env` set
  `DOCKER_DATABASE_URL=postgres://tms_user:PASSWORD@host.docker.internal:5432/tms_db`,
  then `docker compose up -d --build`. Migrations are applied to it on start.
- **Uploads** go to the `media` volume, or to Google Drive if it's set up in
  `backend/.env`.
- Admin: http://localhost:8080/admin/ · Swagger: http://localhost:8080/api/docs/

This is for local use only. Remote hosting doesn't use the root compose file:
Render builds `backend/Dockerfile`, Cloudflare Pages runs `npm run build`, and
the self-hosted server stack is `deploy/docker-compose.yml`.

## Backend: local setup (Windows / PowerShell)

### 1. Prerequisites
- Python 3.12 (`py -3.12 --version`)
- PostgreSQL 16+ with pgAdmin

### 2. Create the database
In pgAdmin → Query Tool (connected as `postgres`), or in `psql -U postgres`:

```sql
CREATE USER tms_user WITH PASSWORD 'choose-a-strong-password';
CREATE DATABASE tms_db OWNER tms_user;
-- lets the test runner create/drop its throwaway test_tms_db database
ALTER USER tms_user CREATEDB;
```

### 3. Virtual environment and dependencies
```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements/dev.txt
```

### 4. Environment variables
```powershell
Copy-Item .env.example .env
python -c "from django.core.management.utils import get_random_secret_key as g; print(g())"
```
Open `.env`, paste the generated key into `DJANGO_SECRET_KEY`, and set the
password in `DATABASE_URL`.

### 5. Initialise and run
```powershell
python manage.py migrate
python manage.py createcachetable
python manage.py createsuperuser        # the first ADMIN account
python manage.py runserver
```

| URL | What |
|---|---|
| http://127.0.0.1:8000/api/docs/ | Swagger UI |
| http://127.0.0.1:8000/api/v1/health/ | Liveness check |
| http://127.0.0.1:8000/api/v1/health/ready/ | Readiness check (DB + cache) |
| http://127.0.0.1:8000/admin/ | Django admin |

### 6. Quality checks
```powershell
pytest                       # tests (uses a separate test_tms_db database)
pytest --cov                 # with coverage
ruff check . ; ruff format . # lint + format
pre-commit install           # (run from repo root, once) auto-check on commit
```

### 7. Production stack (Docker)
Everything production needs lives in [`deploy/`](deploy/): `docker-compose.yml`
(PostgreSQL 18, Django/gunicorn, the scheduler, Caddy for HTTPS), the
`Caddyfile`, a commented `.env.example`, and [`RUNBOOK.md`](deploy/RUNBOOK.md)
(deploy, logs, backups, restore, rollback, secret rotation, local trial).
CI (`.github/workflows/backend-ci.yml`) runs lint, tests, schema validation,
`pip-audit` and a production image build on every pull request.

Free hosting instead (Cloudflare Pages + Render + Neon, nightly jobs on
GitHub Actions): [`deploy/FREE_HOSTING.md`](deploy/FREE_HOSTING.md), with
`render.yaml` and `.github/workflows/nightly-jobs.yml`.

---

## Backend layout

```
backend/
├── config/
│   ├── settings/        base · development · production · test
│   ├── urls.py          /api/v1/…, /api/docs/, /admin/
│   └── wsgi.py / asgi.py
├── apps/
│   ├── common/          base models, response envelope, exceptions,
│   │                    pagination, request-ID middleware, health checks
│   ├── accounts/        User, OTP sign-up/login, sessions (per device), JWT refresh/logout,
│   │   │                admin user management (activate/deactivate/role)
│   │   ├── services/    otp, otp_delivery, otp_rate_limit, sms, sessions, tokens,
│   │   │                users, google
│   │   └── views/       auth, google, users
│   └── audit/           append-only audit log of sensitive actions
├── FAQ.md               business rules behind the API (keep in sync!)
├── tools/               dev-only helpers (Google Sign-In tester page)
├── requirements/        base · dev · prod
├── conftest.py          shared pytest fixtures
└── pyproject.toml       ruff + pytest config
```

### Conventions
- **Response envelope**: every endpoint returns
  `{success, message, data, errors, error_code, meta}`.
- **Secure by default**: every endpoint requires a JWT unless it explicitly opts out.
- **Integer primary keys** (Django default `BigAutoField`); access is enforced by permission checks.
- **Base models** (as in Labe1): `GlobalTimeStampedModel` (timestamps) and
  `AbstractTimeStampedModel` (timestamps + soft delete with `is_deleted` / `deleted_at`).
- **Business logic lives in `services.py`**, not in views or serializers.
- **Money uses `DecimalField`**, never floats.
- **Nothing with history is hard-deleted**: soft-delete or deactivate instead.
