import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CellAutocomplete } from "./CellAutocomplete";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

const OPTIONS = [
  { id: "a", label: "Alpha" },
  { id: "b", label: "Beta" },
];

function rect(box: { top: number; bottom: number; left?: number; width?: number }): DOMRect {
  const left = box.left ?? 16;
  const width = box.width ?? 160;
  return {
    top: box.top,
    bottom: box.bottom,
    left,
    right: left + width,
    width,
    height: box.bottom - box.top,
    x: left,
    y: box.top,
    toJSON() {
      return {};
    },
  };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.innerWidth = 1200;
  window.innerHeight = 800;
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function renderCombo(
  onGridKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void,
  requireIntentToEnter = false,
  openOnTypeOnly = false,
) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const onSelect = vi.fn();
  await act(async () => {
    root?.render(
      <CellAutocomplete
        value=""
        options={OPTIONS}
        onSelect={onSelect}
        onGridKeyDown={onGridKeyDown}
        requireIntentToEnter={requireIntentToEnter}
        openOnTypeOnly={openOnTypeOnly}
      />,
    );
  });
  const input = host.querySelector("input");
  if (!input) throw new Error("input missing");
  return { input, onSelect };
}

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function key(input: HTMLInputElement, init: KeyboardEventInit) {
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
  });
}

function menu() {
  return document.body.querySelector<HTMLElement>(".cell-combo__menu");
}

async function openAt(input: HTMLInputElement, box: { top: number; bottom: number }) {
  input.getBoundingClientRect = () => rect(box);
  await act(async () => {
    input.focus();
  });
  const list = menu();
  if (!list) throw new Error("menu missing");
  return list;
}

test("opens below the input when there is room underneath", async () => {
  const { input } = await renderCombo();
  const list = await openAt(input, { top: 10, bottom: 40 });
  expect(list.style.top).toBe("42px");
  expect(list.style.bottom).toBe("");
  expect(list.style.maxHeight).toBe("384px");
  expect([...list.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Alpha", "Beta"]);
});

test("opens above the input when the row sits at the bottom", async () => {
  const { input } = await renderCombo();
  const list = await openAt(input, { top: 740, bottom: 770 });
  expect(list.style.bottom).toBe("62px");
  expect(list.style.top).toBe("");
  expect(list.style.maxHeight).toBe("384px");
  expect(list.querySelector("button")?.textContent).toBe("Alpha");
});

test("caps the menu at the open side and never below 120px", async () => {
  window.innerHeight = 200;
  const { input } = await renderCombo();
  const list = await openAt(input, { top: 100, bottom: 130 });
  expect(list.style.bottom).toBe("102px");
  expect(list.style.maxHeight).toBe("120px");
});

test("Enter in an open menu selects the option and does not reach the grid", async () => {
  const onGridKeyDown = vi.fn();
  const { input, onSelect } = await renderCombo(onGridKeyDown);
  await openAt(input, { top: 10, bottom: 40 });
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(onSelect).toHaveBeenCalledWith(OPTIONS[0]);
  expect(onGridKeyDown).not.toHaveBeenCalled();
  expect(menu()).toBeNull();
});

test("requireIntentToEnter does not select an untouched empty cell", async () => {
  const onGridKeyDown = vi.fn();
  const { input, onSelect } = await renderCombo(onGridKeyDown, true);
  await openAt(input, { top: 10, bottom: 40 });
  await key(input, { key: "Enter" });
  expect(onSelect).not.toHaveBeenCalled();
  expect(onGridKeyDown).toHaveBeenCalled();
});

test("requireIntentToEnter selects after ArrowDown", async () => {
  const onGridKeyDown = vi.fn();
  const { input, onSelect } = await renderCombo(onGridKeyDown, true);
  await openAt(input, { top: 10, bottom: 40 });
  await key(input, { key: "ArrowDown" });
  await key(input, { key: "Enter" });
  expect(onSelect).toHaveBeenCalledWith(OPTIONS[1]);
  expect(onGridKeyDown).not.toHaveBeenCalled();
});

test("requireIntentToEnter selects after typing a match, then the next Enter moves on", async () => {
  const onGridKeyDown = vi.fn();
  const { input, onSelect } = await renderCombo(onGridKeyDown, true);
  await openAt(input, { top: 10, bottom: 40 });
  await typeInto(input, "Al");
  await key(input, { key: "Enter" });
  expect(onSelect).toHaveBeenCalledWith(OPTIONS[0]);
  expect(onGridKeyDown).not.toHaveBeenCalled();
  await key(input, { key: "Enter" });
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onGridKeyDown).toHaveBeenCalled();
});

test("without requireIntentToEnter, Enter still selects the first option", async () => {
  const onGridKeyDown = vi.fn();
  const { input, onSelect } = await renderCombo(onGridKeyDown, false);
  await openAt(input, { top: 10, bottom: 40 });
  await key(input, { key: "Enter" });
  expect(onSelect).toHaveBeenCalledWith(OPTIONS[0]);
  expect(onGridKeyDown).not.toHaveBeenCalled();
});

test("openOnTypeOnly does not open the list on focus", async () => {
  const { input } = await renderCombo(undefined, false, true);
  input.getBoundingClientRect = () => rect({ top: 10, bottom: 40 });
  await act(async () => {
    input.focus();
  });
  expect(menu()).toBeNull();
  expect(input.getAttribute("aria-expanded")).toBe("false");
});

test("openOnTypeOnly opens the list after typing", async () => {
  const { input } = await renderCombo(undefined, false, true);
  input.getBoundingClientRect = () => rect({ top: 10, bottom: 40 });
  await act(async () => {
    input.focus();
  });
  await typeInto(input, "Al");
  const list = menu();
  expect(list).not.toBeNull();
  expect([...(list?.querySelectorAll("button") ?? [])].map((button) => button.textContent)).toEqual(["Alpha"]);
});

test("openOnTypeOnly opens a closed menu on ArrowDown", async () => {
  const { input } = await renderCombo(undefined, false, true);
  input.getBoundingClientRect = () => rect({ top: 10, bottom: 40 });
  await act(async () => {
    input.focus();
  });
  expect(menu()).toBeNull();
  await key(input, { key: "ArrowDown" });
  expect([...(menu()?.querySelectorAll("button") ?? [])].map((button) => button.textContent)).toEqual(["Alpha", "Beta"]);
});

test("openOnTypeOnly Enter on an untouched cell reaches the grid and does not select", async () => {
  const onGridKeyDown = vi.fn();
  const { input, onSelect } = await renderCombo(onGridKeyDown, false, true);
  input.getBoundingClientRect = () => rect({ top: 10, bottom: 40 });
  await act(async () => {
    input.focus();
  });
  await key(input, { key: "Enter" });
  expect(onSelect).not.toHaveBeenCalled();
  expect(onGridKeyDown).toHaveBeenCalled();
});

test("without openOnTypeOnly the menu still opens on focus", async () => {
  const { input } = await renderCombo();
  const list = await openAt(input, { top: 10, bottom: 40 });
  expect(list.getAttribute("role")).toBe("listbox");
  expect(list.querySelector("button")?.textContent).toBe("Alpha");
});
