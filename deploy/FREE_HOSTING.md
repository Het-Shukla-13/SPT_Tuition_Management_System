# Free hosting runbook (Cloudflare Pages + Render + Neon)

How to put Chalkboard online for free, click by click. It's written for the
owner, not for a developer: follow the steps in order and tick them off.
The paid-server setup (Oracle VM with Docker) is in [RUNBOOK.md](RUNBOOK.md)
and still works. This page is the free alternative.

Never paste a real password, key or token into this file, a commit, a chat
or a screenshot. They go only into the websites' "environment variable" or
"secret" boxes.

## The pieces

| What | Where | Free plan in short |
|---|---|---|
| Website (what people open) | **Cloudflare Pages**, e.g. `https://spt-tuition.pages.dev` | Unlimited visits; 100,000 API calls/day through the proxy |
| API server (Django) | **Render** free web service, Singapore | Sleeps after 15 min without visits; ~1 min to wake |
| Database | **Neon** free Postgres, Singapore | 0.5 GB; sleeps after 5 min idle; monthly compute allowance |
| Uploaded files (PDFs, photos) and backups | Your **Google Drive** (private folder) | Your Drive's space |
| Email (login codes, invites) | **Brevo** HTTPS API | 300 emails/day |
| Nightly backup + cleanup | **GitHub Actions** (`.github/workflows/nightly-jobs.yml`) | Free |
| Keep the server awake | **UptimeRobot** (or cron-job.org) | Free |

How a request travels: browser -> `https://<you>.pages.dev/api/...` ->
Cloudflare Pages Function (`frontend/functions/api/[[path]].ts`) ->
`https://<service>.onrender.com/api/...` -> Django -> Neon.

The browser only ever talks to the `pages.dev` address. That matters: the
login cookies are "first-party only", and Safari throws away cookies from
another site. The Function adds a shared secret (`X-Proxy-Secret`) to every
request it relays, and the backend refuses anything without it (health checks
excepted), so nobody can bypass the proxy and call Render directly.

You'll make up one value yourself: the **proxy secret**. Generate it
on your PC (keep the window private) and use the same value in Render and
Cloudflare:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Also generate the **Django secret key** (a different value, 50+ characters):

```powershell
python -c "import secrets; print(secrets.token_urlsafe(64))"
```

---

## 1. Neon (database)

1. Go to <https://neon.com>, sign up (GitHub or Google login is fine).
2. **Create project**: name `chalkboard`, Postgres version **18** (or the
   newest offered), region **AWS Asia Pacific (Singapore)**.
3. On the project dashboard click **Connect**. In the dialog:
   - Branch `main`, database `neondb`, role `neondb_owner`.
   - **Turn "Connection pooling" OFF.** The host must NOT contain `-pooler`.
     (The app sets a 30-second limit per query when it connects; Neon's pooler
     rejects that setting. If you ever must use the pooler, set
     `DB_STATEMENT_TIMEOUT_MS=0` on Render.)
   - Copy the connection string. It looks like
     `postgresql://neondb_owner:<password>@ep-xxxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
     (it may also end in `&channel_binding=require`, that's fine).
     Keep `sslmode=require`. This is your **DATABASE_URL**.
4. Optional but recommended: **Settings -> Compute** -> set the compute size
   to the minimum (0.25 CU), so the free monthly compute allowance lasts.

Neon sleeps after 5 minutes without queries and wakes in about a second when
the app needs it. That's normal.

## 2. Brevo (email)

Render's free plan blocks normal email sending (SMTP), so the app uses
Brevo's web API instead.

1. Sign up at <https://www.brevo.com> (free plan).
2. **Senders, Domains & Dedicated IPs -> Senders -> Add a sender**: name
   `Sai Personal Tuitions`, email = the Gmail address emails should come from.
   Brevo emails that address a link: open it to verify the sender.
3. **SMTP & API -> API keys -> Generate a new API key** (name `chalkboard`).
   Copy it once: this is **BREVO_API_KEY**.
4. If Brevo asks you to "authorise IPs" for API keys, leave that feature off
   (Render's address changes).

Note: emails sent "from" a Gmail address through Brevo can land in spam,
because Gmail didn't send them. Ask people to check spam the first time and
mark it "Not spam". An own domain (later) fixes this properly.

## 3. Google (Drive storage and Google sign-in)

You set up Google Cloud in earlier phases. Check these three things in
<https://console.cloud.google.com> (same project):

1. **Google Auth Platform -> Audience -> Publishing status must be
   "In production"**. Click **Publish app** if it says "Testing".
   IMPORTANT: while it says "Testing", Google expires the Drive refresh token
   after 7 days and uploads/backups stop working. The app only uses the
   `drive.file` scope (it sees only files it created), which is
   non-sensitive, so publishing needs no Google review. Users may see an
   "unverified app" notice once when connecting; that's expected.
2. **Clients -> your Web client (Google sign-in)** -> **Authorized JavaScript
   origins** -> **Add URI** -> `https://<your-project>.pages.dev` (exactly,
   no trailing slash). Save. Its Client ID is **GOOGLE_OAUTH_CLIENT_ID** (and
   **VITE_GOOGLE_CLIENT_ID** for the website). It is not a secret.
3. **Drive connection** (once, on your PC, in the backend folder with the
   virtual environment active; `backend/.env` must contain
   `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET` of the Desktop
   client):

   ```powershell
   python manage.py google_drive_connect
   ```

   A browser opens: sign in with the Google account whose Drive should hold
   the files and allow access. The command writes
   `GOOGLE_DRIVE_REFRESH_TOKEN` and `GOOGLE_DRIVE_FOLDER_ID` into
   `backend/.env` (it never prints them). You'll copy the four
   `GOOGLE_DRIVE_*` values from that file into Render and GitHub below.
   Close the file afterwards and never share it.

   If you had already connected Drive while the app was in "Testing", run
   the command again after publishing, to get a long-lived token.

## 4. Render (API server)

The repository contains `render.yaml`, which describes the whole service.

1. Sign up at <https://render.com> with GitHub, and allow it access to the
   `SPT_Tuition_Management_System` repository.
2. **New -> Blueprint** -> pick the repository -> branch `main`.
   Render reads `render.yaml` and shows service `spt-backend` (free plan,
   Singapore). If the name is taken, Render will tell you; pick another name
   and remember the address it gets.
3. Render asks for the values marked secret. Paste:

   | Variable | Value |
   |---|---|
   | `DJANGO_SECRET_KEY` | the Django secret key you generated |
   | `FRONTEND_URL` | `https://<your-project>.pages.dev` (used in email links) |
   | `PROXY_SHARED_SECRET` | the proxy secret you generated |
   | `DATABASE_URL` | Neon connection string (direct, `sslmode=require`) |
   | `BREVO_API_KEY` | Brevo API key |
   | `DEFAULT_FROM_EMAIL` | `Sai Personal Tuitions <your.verified@gmail.com>` |
   | `GOOGLE_OAUTH_CLIENT_ID` | Web client ID |
   | `GOOGLE_DRIVE_CLIENT_ID` | from `backend/.env` |
   | `GOOGLE_DRIVE_CLIENT_SECRET` | from `backend/.env` |
   | `GOOGLE_DRIVE_REFRESH_TOKEN` | from `backend/.env` |
   | `GOOGLE_DRIVE_FOLDER_ID` | from `backend/.env` |
   | `SENTRY_DSN` | leave empty (or your Sentry DSN) |

   Fixed values (already in `render.yaml`, no action): production settings,
   `EMAIL_BACKEND=anymail.backends.brevo.EmailBackend`, `TRUSTED_PROXY_COUNT=0`,
   `GUNICORN_WORKERS=2`, `GUNICORN_THREADS=4`, `GUNICORN_TIMEOUT=120`,
   `DB_CONNECT_TIMEOUT=15`, `DB_STATEMENT_TIMEOUT_MS=30000`,
   `ENABLE_API_DOCS=False`, `LOG_FORMAT=json`.
   `DJANGO_ALLOWED_HOSTS` isn't needed: the app automatically allows the
   `*.onrender.com` address Render gives it.
4. **Apply**. The first build takes 5-10 minutes. Every start runs the
   database migrations, then starts the server. When the dashboard says
   **Live**, open `https://<service>.onrender.com/api/v1/health/`: it should
   show `"Service is running."`. Any other `/api/...` address on onrender.com
   answers "Direct access to the API is not allowed." That's the proxy
   protection working.
5. From now on, every push to `main` redeploys automatically.

Memory: 2 workers x 4 threads uses roughly 250-350 MB of the 512 MB. If
Render ever reports "out of memory", set `GUNICORN_WORKERS=1` and
`GUNICORN_THREADS=8` in the service's Environment tab.

The Django admin pages (`/admin/`) are not reachable in this setup (only
`/api/` is relayed). Use the app itself, or the commands in section 9.

## 5. Cloudflare Pages (website)

1. Sign up at <https://dash.cloudflare.com>.
2. **Workers & Pages -> Create -> Pages -> Connect to Git** -> GitHub ->
   pick the repository.
3. Build settings:
   - Production branch: `main`
   - Framework preset: **None** (or Vite)
   - Root directory: `frontend`
   - Build command: `npm run build`
   - Build output directory: `dist`
4. **Environment variables** (Production):

   | Variable | Type | Value |
   |---|---|---|
   | `BACKEND_ORIGIN` | Text | `https://<service>.onrender.com` (no trailing slash) |
   | `PROXY_SECRET` | **Secret** (Encrypt) | the proxy secret (same as Render's `PROXY_SHARED_SECRET`) |
   | `VITE_GOOGLE_CLIENT_ID` | Text | the Web client ID (read at build time) |
   | `NODE_VERSION` | Text | `22` |

5. **Save and Deploy**. You get `https://<project>.pages.dev`. If you choose
   a different project name than planned, update `FRONTEND_URL` on Render and
   the Google "Authorized JavaScript origins".
6. Changing a variable later: Settings -> Variables and Secrets, then
   **Deployments -> ... -> Retry deployment** (variables apply to new builds).

What's in the repo for this: `frontend/functions/api/[[path]].ts` (the proxy
for every `/api/*` request, uploads streamed; Cloudflare accepts request
bodies up to 100 MB, our limit is 20 MB) and `frontend/public/_headers`. No
redirect file is needed for page reloads: Pages serves the app for any page
address automatically.

## 6. GitHub Actions (nightly backup and cleanup)

Render's free plan can't run scheduled jobs, so GitHub runs them:

- 02:30 India time: `backup_database` (dump of Neon -> your private Google Drive
  folder; keeps the newest 14).
- 03:15 India time: `purge_expired_records` (old login codes, ended sessions).

On GitHub: repository -> **Settings -> Secrets and variables -> Actions ->
New repository secret**, add:

| Secret | Value |
|---|---|
| `DATABASE_URL` | Neon connection string (the same direct one) |
| `GOOGLE_DRIVE_CLIENT_ID` | same as Render |
| `GOOGLE_DRIVE_CLIENT_SECRET` | same as Render |
| `GOOGLE_DRIVE_REFRESH_TOKEN` | same as Render |
| `GOOGLE_DRIVE_FOLDER_ID` | same as Render |
| `BACKUP_ENCRYPTION_PASSPHRASE` | optional: a long passphrase. Also keeps an encrypted copy of each dump as a workflow artifact for 7 days |

No Django secret key is needed: the jobs generate a throwaway one each run.
Optional **variable** (Variables tab): `PG_CLIENT_VERSION` (default `18`; it
must be at least Neon's Postgres version).

Then: **Actions -> Nightly jobs -> Run workflow** -> `backup_database` -> Run.
It should finish green and a `db-backup-....dump` file appears in the Drive
folder. Run `purge_expired_records` the same way once.

Good to know:
- GitHub runs scheduled workflows only from the default branch (`main`), so
  the schedule starts once this file is merged to `main`. Runs can start
  5-30 minutes late; that's normal.
- In a public repository GitHub pauses schedules after 60 days without any
  commit. If the backups stop, open Actions -> Nightly jobs -> **Enable workflow**.
- The repository is public, so a backup is never uploaded unencrypted:
  artifacts of public repositories can be downloaded by any GitHub user.
- GitHub emails you when a run fails. Don't ignore those emails.

## 7. UptimeRobot (keep the server awake)

Render puts the server to sleep after 15 minutes without visits; the first
visit then waits up to a minute. A free monitor that visits every 5 minutes
keeps it awake during the day.

1. Sign up at <https://uptimerobot.com> (free).
2. **New monitor**: type HTTP(s), URL
   `https://<service>.onrender.com/api/v1/health/`, interval 5 minutes.
   Add your email for alerts.

Use `/api/v1/health/` (not `/health/ready/`): it doesn't touch the database,
so Neon can still sleep when nobody uses the app and the free compute
allowance lasts. `/api/v1/health/ready/` checks the database too; open it by
hand when you want to know if everything is fine.

One service awake all month is about 744 hours, inside Render's 750 free
hours. Don't create a second free Render service in the same account.

## 8. Create the owner account

Do this once, from your PC (Render's free plan has no shell). In the backend
folder, with the virtual environment active and the PostgreSQL 18 client
tools installed, in PowerShell:

```powershell
$env:DJANGO_SETTINGS_MODULE = "config.settings.development"
$env:DATABASE_URL = "<Neon connection string>"
python manage.py createsuperuser        # your email + a strong password
Remove-Item Env:DATABASE_URL            # back to your local database
```

(If your Render plan offers **Shell**, `python manage.py createsuperuser`
there does the same.)

## 9. Smoke test (after every first deploy or big change)

1. `https://<service>.onrender.com/api/v1/health/ready/` shows database and
   cache "ok".
2. Open `https://<project>.pages.dev`, log in with the owner account (email +
   password, then the emailed code on a new device). The email arrives.
3. Reload the page: you stay logged in (the cookie works). Try this on an
   iPhone/Safari too.
4. Open a deep link directly, e.g. `https://<project>.pages.dev/staff/students`,
   and reload: the page loads, not a 404.
5. Upload a PDF (up to 20 MB) and a student photo, then open/download them.
   They appear in the Drive folder.
6. Sign in with Google (once the account is linked).
7. Invite a test user: the invite email arrives and its link opens the
   `pages.dev` site.
8. **Client IP check** (confirms the proxy setup): on the Account page, open
   the browser's developer tools -> Network, find the `sessions/` request and
   look at `ip_address` of the current session. It must be YOUR public IP
   (compare with <https://ifconfig.me>), not a Cloudflare/Render address like
   `2a06:98c0:...` or `10.x.x.x`. If it's wrong, check that `PROXY_SECRET`
   (Cloudflare) and `PROXY_SHARED_SECRET` (Render) are set and identical.
9. Run both GitHub jobs by hand (section 6) and check the Drive folder.
10. Log out and log in again.

## 10. Cold starts (the "Waking up the server..." message)

If nobody has used the app for a while (and UptimeRobot is off or paused),
the first visit shows "Waking up the server... this can take up to a minute."
That's the free plan; just wait. If it shows an error after a minute, click
**Try again**. If it never comes up, check Render's **Logs** tab and the
**Events** tab (a failed deploy keeps the previous version running).

## 11. Restore a backup into Neon

Replaces ALL data with the backup (one transaction: if it fails, nothing
changes). On your PC, in the backend folder with the virtual environment
active and the PostgreSQL 18 client tools installed (`PG_BIN_DIR` in
`backend/.env` if they aren't on PATH, e.g. `C:/Program Files/PostgreSQL/18/bin`):

```powershell
$env:DJANGO_SETTINGS_MODULE = "config.settings.development"
$env:DATABASE_URL = "<Neon connection string>"
python manage.py restore_database --list                     # backups in Drive
python manage.py restore_database --drive gdrive/<id> --confirm neondb
Remove-Item Env:DATABASE_URL
```

The Drive values in your `backend/.env` must be the same as Render's (they
are, if you ran `google_drive_connect` as in section 3). From an encrypted
GitHub artifact instead: download the zip from the workflow run, then
`gpg --decrypt db-backup-....dump.gpg > db-backup.dump` (asks for the
passphrase) and `python manage.py restore_database db-backup.dump --confirm neondb`.

Neon itself can also restore the database to an earlier moment for a short
time window (Neon console -> Branches -> Restore); check the current window
of the free plan there. It's the fastest fix for "I deleted something an
hour ago".

Test a restore every few months into a spare Neon branch or your local
database. An untested backup isn't a backup.

## 12. Changing or rotating secrets

- Proxy secret: generate a new one, set it in Render (`PROXY_SHARED_SECRET`)
  and Cloudflare (`PROXY_SECRET`, then retry the latest deployment). Until
  both match, the app shows errors.
- Neon password: Neon -> Roles -> Reset password; update `DATABASE_URL` in
  Render and GitHub.
- Brevo key, Django secret key (logs everybody out), Drive token: replace the
  value in Render (and GitHub for Drive). Render restarts by itself.

## 13. Limits of the free plans (as of late 2026; check the providers' pages)

- **Render**: 512 MB RAM, sleeps after 15 min idle, ~1 min cold start, 750
  instance hours/month per account, disk is wiped on every restart (fine:
  files live in Drive), outbound SMTP blocked, no cron jobs, no shell, no
  pre-deploy step. Builds may be slow at busy times.
- **Neon**: 0.5 GB storage per project, a monthly compute allowance (about
  100 compute-unit hours), sleeps after 5 min without queries (wakes in about
  a second), short restore window.
- **Cloudflare Pages**: 500 builds/month; Functions share Workers' free quota of
  100,000 requests/day (every API call counts once); 100 MB upload limit.
- **Brevo**: 300 emails/day.
- **GitHub Actions**: free for public repositories; schedules may run late
  and pause after 60 days without commits.
- **UptimeRobot**: 50 monitors at 5-minute intervals.

When the institute outgrows this (more users, files or emails), move to the
Docker setup in [RUNBOOK.md](RUNBOOK.md) on a paid or Oracle server: same
code, same backups.
