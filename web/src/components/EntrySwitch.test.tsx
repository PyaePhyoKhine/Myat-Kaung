import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test } from "vitest";
import { EntrySwitch } from "./EntrySwitch";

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

async function labels(kind: "purchase" | "sale") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <EntrySwitch kind={kind} />
      </MemoryRouter>,
    );
  });
  return [...(host.querySelectorAll("a") ?? [])].map((link) => link.textContent);
}

test("sale and purchase entry switches show voucher, book, and loan tabs", async () => {
  expect(await labels("sale")).toEqual(["ဘောက်ချာ", "စာအုပ်", "ချေးစာရင်း"]);
  if (root) await act(async () => root?.unmount());
  host?.remove();
  expect(await labels("purchase")).toEqual(["ဘောက်ချာ", "စာအုပ်", "ချေးစာရင်း"]);
});
