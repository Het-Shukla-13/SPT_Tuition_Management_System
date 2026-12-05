import { useEffect, useState } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router";

import { LogoMark } from "@/components/shared/Logo";
import { ErrorState } from "@/components/shared/States";
import { Button } from "@/components/ui/button";
import { CurrentUserContext, homePathFor, useMe } from "@/features/auth/session";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import type { Role } from "@/lib/api/types";

/** After this long, a pending start-up check probably means the server is waking up. */
export const SLOW_START_MS = 4_000;

/**
 * Full-screen loading state. With `waitingForServer`, a note appears if it
 * takes long: the free server sleeps when unused and needs up to a minute to
 * start, which would otherwise look like a broken app.
 */
export function FullPageLoader({ waitingForServer = false }: { waitingForServer?: boolean }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waitingForServer) return;
    const timer = setTimeout(() => setSlow(true), SLOW_START_MS);
    return () => clearTimeout(timer);
  }, [waitingForServer]);

  return (
    <div
      className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center"
      aria-busy="true"
    >
      <LogoMark className="size-12 animate-pulse" />
      {slow ? (
        <p role="status" className="max-w-xs text-sm text-muted">
          Waking up the server… this can take up to a minute.
        </p>
      ) : (
        <span className="sr-only">Loading…</span>
      )}
    </div>
  );
}

/**
 * Protects a group of routes:
 * - not logged in → login page, remembering where you wanted to go;
 * - logged in with the wrong role → a "not allowed" page (never a blank screen);
 * - otherwise renders the routes, with the user available via useCurrentUser().
 */
export function RequireAuth({ roles }: { roles: Role[] }) {
  const { data: me, isPending, error, refetch } = useMe();
  const location = useLocation();

  if (isPending) return <FullPageLoader waitingForServer />;
  if (error) {
    return (
      <div className="mx-auto max-w-lg p-6 pt-24">
        <ErrorState error={error} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (!me) {
    const next = location.pathname + location.search;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  if (!roles.includes(me.role)) return <NotAllowed home={homePathFor(me.role)} />;

  return (
    <CurrentUserContext.Provider value={me}>
      <Outlet />
    </CurrentUserContext.Provider>
  );
}

/** `/` → the right home for whoever is logged in. */
export function HomeRedirect() {
  const { data: me, isPending } = useMe();
  if (isPending) return <FullPageLoader waitingForServer />;
  return <Navigate to={me ? homePathFor(me.role) : "/login"} replace />;
}

export function NotAllowed({ home }: { home: string }) {
  useDocumentTitle("Not allowed");
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
      <LogoMark className="size-12" />
      <h1 className="text-2xl font-extrabold">This page isn't for your account</h1>
      <p className="text-muted">
        Your login doesn't have access here. If you think it should, ask the institute office.
      </p>
      <Button asChild className="mt-2">
        <Link to={home}>Go to my home</Link>
      </Button>
    </main>
  );
}

export function NotFound() {
  useDocumentTitle("Page not found");
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
      <LogoMark className="size-12" />
      <h1 className="text-2xl font-extrabold">Page not found</h1>
      <p className="text-muted">The link may be old or mistyped.</p>
      <Button asChild className="mt-2">
        <Link to="/">Go home</Link>
      </Button>
    </main>
  );
}
