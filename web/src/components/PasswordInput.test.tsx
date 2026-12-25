import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { PasswordInput } from "./PasswordInput";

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

function Harness() {
  const [value, setValue] = useState("");
  return <PasswordInput value={value} onChange={(event) => setValue(event.target.value)} />;
}

test("toggles password visibility and keeps the typed value", async () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<Harness />);
  });
  const input = host.querySelector("input");
  const toggle = host.querySelector("button");
  if (!input || !toggle) throw new Error("password control missing");
  expect(input.type).toBe("password");
  expect(toggle.tabIndex).toBe(-1);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, "secret-1");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    toggle.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    toggle.click();
  });
  expect(input.type).toBe("text");
  expect(input.value).toBe("secret-1");
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  await act(async () => {
    toggle.click();
  });
  expect(input.type).toBe("password");
  expect(input.value).toBe("secret-1");
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
});
