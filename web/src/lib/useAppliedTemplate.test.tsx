import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useAppliedTemplate } from "./useAppliedTemplate";

function Probe({
  rows,
  label,
  onApply,
}: {
  rows: string[] | null;
  label: string;
  onApply: (rows: string[], label: string) => void;
}) {
  useAppliedTemplate(rows, (next) => onApply(next, label));
  return null;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function render(props: { rows: string[] | null; label: string; onApply: (rows: string[], label: string) => void }) {
  if (!root) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => {
    root?.render(<Probe {...props} />);
  });
}

test("useAppliedTemplate applies the same reference once across a new apply function", async () => {
  const onApply = vi.fn();
  const rows = ["a"];
  await render({ rows, label: "v1", onApply });
  expect(onApply).toHaveBeenCalledTimes(1);
  expect(onApply.mock.calls[0]?.[0]).toBe(rows);
  expect(onApply.mock.calls[0]?.[1]).toBe("v1");

  await render({ rows, label: "v2", onApply });
  expect(onApply).toHaveBeenCalledTimes(1);
});

test("useAppliedTemplate applies a new reference with the latest closure", async () => {
  const onApply = vi.fn();
  const first = ["a"];
  const second = ["b"];
  await render({ rows: first, label: "v1", onApply });
  await render({ rows: second, label: "v2", onApply });
  expect(onApply).toHaveBeenCalledTimes(2);
  expect(onApply.mock.calls[1]?.[0]).toBe(second);
  expect(onApply.mock.calls[1]?.[1]).toBe("v2");
});

test("null and an empty list reset so the same reference applies again", async () => {
  const onApply = vi.fn();
  const rows = ["a"];
  await render({ rows, label: "v1", onApply });
  await render({ rows: null, label: "cleared", onApply });
  expect(onApply).toHaveBeenCalledTimes(1);

  await render({ rows, label: "again", onApply });
  expect(onApply).toHaveBeenCalledTimes(2);
  expect(onApply.mock.calls[1]?.[0]).toBe(rows);
  expect(onApply.mock.calls[1]?.[1]).toBe("again");

  await render({ rows: [], label: "empty", onApply });
  expect(onApply).toHaveBeenCalledTimes(2);
  await render({ rows, label: "after-empty", onApply });
  expect(onApply).toHaveBeenCalledTimes(3);
  expect(onApply.mock.calls[2]?.[0]).toBe(rows);
  expect(onApply.mock.calls[2]?.[1]).toBe("after-empty");
});
