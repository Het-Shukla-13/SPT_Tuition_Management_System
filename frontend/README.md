# Chalkboard frontend

The web app for Sai Personal Tuitions: a staff workspace (admin, teacher) and a
phone-first portal for parents and students. React 19 + TypeScript + Vite,
served as static files on the same address as the Django API.

## Run it locally

```powershell
# 1. the backend, in another terminal (see ../backend/README.md)
cd ../backend; .venv\Scripts\activate; python manage.py runserver

# 2. the frontend
cd frontend
npm install
npm run dev          # http://localhost:5173
```

The dev server forwards `/api` to Django on `127.0.0.1:8000`, so the app and the
API share one origin, like production behind Caddy (needed for the login cookie).
Point it elsewhere with `VITE_API_PROXY_TARGET`.

Dev-only previews (no login): `/dev/ui` (every shared component), `/dev/staff`,
`/dev/portal`.

Or run the whole app (database, backend, frontend) in Docker with one command
from the repo root: `docker compose up --build`, then open http://localhost:8080
(see "Run everything with Docker" in the root README). That uses this folder's
`Dockerfile`: a production build served by nginx (`nginx.conf`), which relays
`/api/` and `/admin/` to the backend container. Cloudflare Pages doesn't use it.

## Commands

| Command             | What                                                            |
| ------------------- | --------------------------------------------------------------- |
| `npm run dev`       | Dev server with hot reload                                      |
| `npm run build`     | Type-check + production build into `dist/`                      |
| `npm test`          | Unit tests (Vitest + Testing Library + MSW)                     |
| `npm run check`     | Everything CI runs: format, lint, types, tests                  |
| `npm run api:types` | Regenerate `src/lib/api/schema.d.ts` from `openapi/schema.yaml` |

After a backend API change, export the schema and regenerate the types:

```powershell
cd ../backend; python manage.py spectacular --file ../frontend/openapi/schema.yaml
cd ../frontend; npm run api:types
```

## Hosting on Cloudflare Pages (free)

The live site runs on Cloudflare Pages; the full click-by-click setup is in
`deploy/FREE_HOSTING.md` (on the backend branch). What lives here:

- `functions/api/[[path]].ts`: a Pages Function that relays every `/api/*`
  request to the Django backend on Render, so the browser only talks to the
  Pages origin and the HttpOnly login cookies stay first-party (Safari blocks
  cross-site cookies). Its header logic is in `proxy/forward.ts` (unit-tested;
  type-checked with `tsconfig.functions.json` against the Workers types).
- No `_redirects` file: Vite's build has no `404.html`, so Pages already serves
  `index.html` for unknown paths (SPA deep links and reloads), and `/api/*`
  always goes to the Function first.
- `public/_headers`: basic security headers for the static pages.
- While the start-up login check is slow (a sleeping free server), the loading
  screen says "Waking up the server…", and `wakeServer()` pings the API at
  start so it is awake by the time someone logs in.

Pages settings: root directory `frontend`, build command `npm run build`,
output directory `dist`. Variables: `BACKEND_ORIGIN` and `PROXY_SECRET`
(runtime, for the Function), `VITE_GOOGLE_CLIENT_ID` (build time).

## Architecture

```
src/
├── app/            router, route guards, layouts (StaffShell, PortalShell), providers
├── components/
│   ├── ui/         primitives: Button, Input, NativeSelect, Dialog, Table, Card, Skeleton
│   └── shared/     reusable blocks: DataTable, FilterBar, PageHeader, FormField, StatCard,
│                   StatusBadge, Money, ConfirmDialog, EmptyState, ErrorState, Logo
├── features/<area>/  one folder per business area: api.ts (query hooks), components/, pages/
├── lib/            api client (envelope, 401 → refresh → retry), session, formatting
└── styles/         design tokens: the ONLY place colours and fonts are defined
```

Rules:

1. Pages compose feature hooks and shared components. They never call axios.
2. All HTTP goes through `lib/api/client.ts` (`api.get/list/post/patch/delete/download`).
3. No raw colours: use the tokens from `styles/index.css` (`bg-primary`, `text-muted`...).
4. A UI pattern used twice moves into `components/shared/`.
5. Server data lives in TanStack Query; list filters and pages live in the URL (nuqs).

## Login model

- Access token (15 min) in memory only, never in localStorage.
- Refresh token in an HttpOnly cookie set by the backend; the app never sees it.
- On any 401 the client makes ONE shared refresh and retries; if that fails the
  session ends and the guards show the login page (remembering where you were).
- Logging out in one tab logs out the others.
