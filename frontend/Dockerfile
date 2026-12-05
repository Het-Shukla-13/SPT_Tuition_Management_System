# Local image for the frontend, used by the root docker-compose.yml
# (`docker compose up --build`). Cloudflare Pages doesn't use it: it runs
# `npm run build` itself and serves dist/ with the functions/ proxy.

# ── Stage 1: build the static app ─────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
# Google Sign-In client ID (public), baked in at build time. Empty hides the button.
ARG VITE_GOOGLE_CLIENT_ID=""
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID
RUN npm run build

# ── Stage 2: serve dist/ and proxy /api/ to the backend ───────────────────
FROM nginx:1.29-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
