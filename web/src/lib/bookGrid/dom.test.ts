import { afterEach, expect, test, vi } from "vitest";
import { makeFocusCell } from "./dom";

afterEach(() => {
  document.body.replaceChildren();
});

test("makeFocusCell focuses the matching element and scrolls it into view", () => {
  const match = document.createElement("input");
  match.setAttribute("data-sgrid-row", "2");
  match.setAttribute("data-sgrid-col", "3");
  const other = document.createElement("input");
  other.setAttribute("data-pgrid-row", "2");
  other.setAttribute("data-pgrid-col", "3");
  const scroll = vi.fn();
  match.scrollIntoView = scroll;
  document.body.append(other, match);

  makeFocusCell("data-sgrid-row", "data-sgrid-col")(2, 3);

  expect(document.activeElement).toBe(match);
  expect(scroll).toHaveBeenCalledTimes(1);
  expect(scroll).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
});

test("makeFocusCell does nothing when no element matches", () => {
  const other = document.createElement("input");
  other.setAttribute("data-sgrid-row", "1");
  other.setAttribute("data-sgrid-col", "1");
  document.body.append(other);
  other.focus();

  expect(() => makeFocusCell("data-sgrid-row", "data-sgrid-col")(4, 2)).not.toThrow();
  expect(document.activeElement).toBe(other);
});
