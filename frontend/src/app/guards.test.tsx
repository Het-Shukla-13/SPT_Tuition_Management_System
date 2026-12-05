import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ME_KEY } from "@/features/auth/session";
import type { User } from "@/lib/api/types";
import { API, fail, http, setupMockServer } from "@/test/render";

import { FullPageLoader, RequireAuth, SLOW_START_MS } from "./guards";

function user(role: User["role"]): User {
  return { id: 1, first_name: "Test", last_name: "User", role } as User;
}

function LoginProbe() {
  const location = useLocation();
  return <p>login page {location.search}</p>;
}

function renderAt(path: string, me: User | null | undefined) {
  const queryClient = new QueryClient();
  // undefined = not known yet: the guard runs the real start-up check.
  if (me !== undefined) queryClient.setQueryData(ME_KEY, me);
  const router = createMemoryRouter(
    [
      { path: "/login", element: <LoginProbe /> },
      {
        path: "/staff",
        element: <RequireAuth roles={["ADMIN", "TEACHER"]} />,
        children: [
          { index: true, element: <p>staff home</p> },
          {
            element: <RequireAuth roles={["ADMIN"]} />,
            children: [{ path: "fees", element: <p>fees page</p> }],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("RequireAuth", () => {
  it("sends logged-out visitors to login and remembers where they were going", () => {
    renderAt("/staff/fees?page=2", null);
    expect(screen.getByText(/login page/)).toHaveTextContent(
      `?next=${encodeURIComponent("/staff/fees?page=2")}`,
    );
  });

  it("lets the right role in", () => {
    renderAt("/staff/fees", user("ADMIN"));
    expect(screen.getByText("fees page")).toBeInTheDocument();
  });

  it("shows 'not allowed' (not a blank page) to a teacher on an admin page", () => {
    renderAt("/staff/fees", user("TEACHER"));
    expect(screen.getByRole("heading", { name: /isn't for your account/ })).toBeInTheDocument();
    expect(screen.queryByText("fees page")).not.toBeInTheDocument();
  });

  it("keeps parents out of the staff area", () => {
    renderAt("/staff", user("PORTAL"));
    expect(screen.getByRole("link", { name: "Go to my home" })).toHaveAttribute("href", "/portal");
  });
});

describe("start-up while the server wakes up", () => {
  const server = setupMockServer();
  afterEach(() => vi.useRealTimers());

  it("explains a slow start instead of looking broken", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.post(`${API}/auth/token/refresh/`, async () => {
        await gate; // a sleeping free-tier server takes its time
        return fail(401, "TOKEN_NOT_VALID", "Not logged in.");
      }),
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    renderAt("/staff", undefined);

    await act(() => vi.advanceTimersByTimeAsync(SLOW_START_MS - 500));
    expect(screen.queryByText(/Waking up the server/)).not.toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Waking up the server… this can take up to a minute.",
    );

    vi.useRealTimers();
    release();
    expect(await screen.findByText(/login page/)).toBeInTheDocument();
  });

  it("plain loading screens never mention the server", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(<FullPageLoader />);
    await act(() => vi.advanceTimersByTimeAsync(SLOW_START_MS * 2));
    expect(screen.queryByText(/Waking up the server/)).not.toBeInTheDocument();
  });
});
