import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError, api, formatApiErrorMessage, setToken } from "./api";

beforeEach(() => {
  setToken(null);
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("401 clears the session token", async () => {
  setToken("old-token");
  vi.mocked(fetch).mockResolvedValue(
    new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    }),
  );
  await expect(api("/api/auth/me")).rejects.toMatchObject({ status: 401 });
  expect(localStorage.getItem("myat_kaung_token")).toBeNull();
});

test("non-JSON error body becomes an ApiError message", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response("<html>bad gateway</html>", { status: 502 }));
  await expect(api("/api/broken")).rejects.toEqual(new ApiError("<html>bad gateway</html>", 502));
});

test("timeout aborts with Myanmar ApiError status 0", async () => {
  vi.useFakeTimers();
  vi.mocked(fetch).mockImplementation((_input, init) => {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      });
    });
  });
  const pending = expect(api("/api/slow")).rejects.toEqual(new ApiError("ဆာဗာ ပြန်မဖြေပါ", 0));
  await vi.advanceTimersByTimeAsync(30_000);
  await pending;
});

test("zod flatten fieldErrors become one Myanmar line", () => {
  const message = formatApiErrorMessage({
    formErrors: [],
    fieldErrors: {
      saleDate: ["ရက်စွဲ မမှန်ပါ"],
      quantity: ["လိုအပ်သည်"],
    },
  });
  expect(message).toContain("saleDate");
  expect(message).toContain("ရက်စွဲ မမှန်ပါ");
  expect(message).toContain("quantity");
  expect(message.includes("{")).toBe(false);
});

test("a POST with no answer is resent with the same key, and the next entry gets a new one", async () => {
  const ok = () => new Response("{}", { status: 201 });
  vi.mocked(fetch)
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(ok())
    .mockResolvedValueOnce(ok());
  const send = () => api("/api/cash/expenses", { method: "POST", json: { amount: "5" } });
  await expect(send()).rejects.toThrow("Failed to fetch");
  await send();
  await send();
  const keys = vi
    .mocked(fetch)
    .mock.calls.map(([, init]) => (init?.headers as Record<string, string>)["Idempotency-Key"]);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[1]);
});

test("a late 401 for an old token keeps the new sign-in", async () => {
  setToken("old-token");
  let answer!: (res: Response) => void;
  vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const late = expect(api("/api/items")).rejects.toMatchObject({ status: 401 });
  setToken("new-token");
  answer(new Response("{}", { status: 401 }));
  await late;
  expect(localStorage.getItem("myat_kaung_token")).toBe("new-token");
});

test("identical POSTs sent together share one key", async () => {
  vi.mocked(fetch).mockImplementation(async () => new Response("{}", { status: 201 }));
  const send = () => api("/api/cash/expenses", { method: "POST", json: { amount: "7" } });
  await Promise.all([send(), send()]);
  const keys = vi
    .mocked(fetch)
    .mock.calls.map(([, init]) => (init?.headers as Record<string, string>)["Idempotency-Key"]);
  expect(keys[1]).toBe(keys[0]);
});
