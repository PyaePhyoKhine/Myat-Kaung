import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getToken, setToken } from "../api";
import { AuthProvider, useAuth } from "./AuthContext";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn());
  setToken("saved-token");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setToken(null);
  vi.unstubAllGlobals();
});

function Who() {
  const { user, loading } = useAuth();
  return <p>{loading ? "loading" : (user?.email ?? "signed-out")}</p>;
}

async function mount() {
  await act(async () => {
    root.render(
      <AuthProvider>
        <Who />
      </AuthProvider>,
    );
  });
}

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("a network failure keeps the token and signs in once the connection returns", async () => {
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await mount();
  expect(getToken()).toBe("saved-token");
  expect(host.textContent).not.toContain("signed-out");

  vi.mocked(fetch).mockResolvedValueOnce(
    reply(200, { user: { id: "u", email: "a@example.com", name: null, role: "ADMIN", buyerId: null } }),
  );
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(host.textContent).toContain("a@example.com");
});

test("a 401 still ends the session", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(reply(401, { error: "Unauthorized" }));
  await mount();
  expect(getToken()).toBeNull();
  expect(host.textContent).toBe("signed-out");
});
