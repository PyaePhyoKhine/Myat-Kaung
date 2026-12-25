import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { Dialog } from "./Dialog";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function openDialog(onClose: () => void) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <Dialog open onClose={onClose} title="စမ်းသပ်">
        <button type="button">တစ်</button>
        <input aria-label="မှတ်ချက်" />
      </Dialog>,
    );
  });
}

test("dialog focuses inside, traps Tab, and closes on Escape", async () => {
  let closed = 0;
  await openDialog(() => {
    closed += 1;
  });

  const panel = document.querySelector<HTMLElement>("[role='dialog']");
  expect(panel).not.toBeNull();
  expect(panel?.contains(document.activeElement)).toBe(true);

  const items = [...(panel?.querySelectorAll<HTMLElement>("button, input") ?? [])];
  expect(items.length).toBeGreaterThan(1);
  const first = items[0];
  const last = items[items.length - 1];

  last.focus();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  });
  expect(document.activeElement).toBe(first);

  first.focus();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, shiftKey: true }));
  });
  expect(document.activeElement).toBe(last);

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(closed).toBe(1);
});
