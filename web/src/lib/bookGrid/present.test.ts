import { beforeEach, expect, test, vi } from "vitest";
import { fetchPresentLineIds } from "./present";

const h = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("../../api", () => ({ api: h.api }));

beforeEach(() => {
  h.api.mockReset();
});

test("fetchPresentLineIds makes no request for an empty id list", async () => {
  const present = await fetchPresentLineIds("/api/sales/lines/present", []);
  expect(present).toEqual(new Set());
  expect(h.api).not.toHaveBeenCalled();
});

test("fetchPresentLineIds requests 150, 150, then 1 ids and unions the results", async () => {
  const ids = Array.from({ length: 301 }, (_, i) => `id-${i}`);
  const batches = [
    ["id-0", "shared"],
    ["shared", "id-150"],
    ["id-300"],
  ];
  let n = 0;
  h.api.mockImplementation(() => Promise.resolve({ ids: batches[n++] }));

  const present = await fetchPresentLineIds("/api/sales/lines/present", ids);

  expect(h.api).toHaveBeenCalledTimes(3);
  expect(h.api).toHaveBeenNthCalledWith(
    1,
    `/api/sales/lines/present?ids=${encodeURIComponent(ids.slice(0, 150).join(","))}`,
  );
  expect(h.api).toHaveBeenNthCalledWith(
    2,
    `/api/sales/lines/present?ids=${encodeURIComponent(ids.slice(150, 300).join(","))}`,
  );
  expect(h.api).toHaveBeenNthCalledWith(
    3,
    `/api/sales/lines/present?ids=${encodeURIComponent(ids.slice(300).join(","))}`,
  );
  expect([...present]).toEqual(["id-0", "shared", "id-150", "id-300"]);
});

test("fetchPresentLineIds propagates a request error", async () => {
  const ids = Array.from({ length: 151 }, (_, i) => `id-${i}`);
  const err = new Error("down");
  h.api.mockResolvedValueOnce({ ids: ["id-0"] }).mockRejectedValueOnce(err);

  await expect(fetchPresentLineIds("/api/purchases/lines/present", ids)).rejects.toBe(err);
  expect(h.api).toHaveBeenCalledTimes(2);
});
