import { expect, test } from "vitest";
import { returnSavedNotice, returnStockEffect } from "./returnNotice";

test("sales return notice says the goods return to a resale FIFO layer", () => {
  const notice = returnSavedNotice("sales");
  expect(notice).toMatch(/FIFO အလွှာထဲ ပြန်ထည့်သည်/);
  expect(returnStockEffect("sales")).toBe("ပြန်ရောင်းနိုင်သောလက်ကျန်သို့ ပြန်ဝင်မည်");
});

test("purchase return notice says inventory is removed, not restocked", () => {
  const notice = returnSavedNotice("purchases");
  expect(notice).toMatch(/ကုန်လက်ကျန်မှ နှုတ်/);
  expect(/FIFO အလွှာထဲ ပြန်ထည့်သည်/.test(notice)).toBe(false);
  expect(returnStockEffect("purchases")).toBe("ကုန်လက်ကျန်မှ နှုတ်မည်");
});
