import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useBookDraftAutosave } from "./useBookDraftAutosave";

type Save = (date: string, sequence: number, rows: string[], activeRow: number) => void;

function Probe({
  rows,
  date,
  sequence,
  activeRow,
  save,
}: {
  rows: string[];
  date: string;
  sequence: number;
  activeRow: number;
  save: Save;
}) {
  useBookDraftAutosave({ rows, date, sequence, activeRow, save });
  return null;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
});

async function render(props: {
  rows: string[];
  date: string;
  sequence: number;
  activeRow: number;
  save: Save;
}) {
  if (!root) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => {
    root?.render(<Probe {...props} />);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

test("useBookDraftAutosave waits 450ms and then saves date, sequence, rows, and activeRow", async () => {
  const save = vi.fn();
  const rows = ["line-a"];
  await render({ rows, date: "2026-08-01", sequence: 4, activeRow: 2, save });

  await advance(449);
  expect(save).not.toHaveBeenCalled();

  await advance(1);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith("2026-08-01", 4, rows, 2);
});

test("changing rows within 450ms restarts the draft timer", async () => {
  const save = vi.fn();
  const first = ["line-a"];
  const second = ["line-a", "line-b"];
  await render({ rows: first, date: "2026-08-01", sequence: 4, activeRow: 1, save });
  await advance(400);
  await render({ rows: second, date: "2026-08-01", sequence: 4, activeRow: 1, save });
  await advance(449);
  expect(save).not.toHaveBeenCalled();

  await advance(1);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith("2026-08-01", 4, second, 1);
});

test("changing date, sequence, or activeRow within 450ms restarts the draft timer", async () => {
  const save = vi.fn();
  const rows = ["line-a"];
  await render({ rows, date: "2026-08-01", sequence: 1, activeRow: 0, save });
  await advance(400);
  await render({ rows, date: "2026-08-02", sequence: 1, activeRow: 0, save });
  await advance(400);
  expect(save).not.toHaveBeenCalled();
  await render({ rows, date: "2026-08-02", sequence: 2, activeRow: 0, save });
  await advance(400);
  expect(save).not.toHaveBeenCalled();
  await render({ rows, date: "2026-08-02", sequence: 2, activeRow: 3, save });
  await advance(449);
  expect(save).not.toHaveBeenCalled();

  await advance(1);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith("2026-08-02", 2, rows, 3);
});

test("a new save function does not restart the timer", async () => {
  const firstSave = vi.fn();
  const secondSave = vi.fn();
  const rows = ["line-a"];
  await render({ rows, date: "2026-08-01", sequence: 4, activeRow: 2, save: firstSave });
  await advance(400);
  await render({ rows, date: "2026-08-01", sequence: 4, activeRow: 2, save: secondSave });
  await advance(50);

  expect(firstSave).not.toHaveBeenCalled();
  expect(secondSave).toHaveBeenCalledTimes(1);
  expect(secondSave).toHaveBeenCalledWith("2026-08-01", 4, rows, 2);
});

test("unmount cancels a pending draft save", async () => {
  const save = vi.fn();
  await render({ rows: ["line-a"], date: "2026-08-01", sequence: 4, activeRow: 0, save });
  await act(async () => root?.unmount());
  root = null;
  await advance(500);
  expect(save).not.toHaveBeenCalled();
});
