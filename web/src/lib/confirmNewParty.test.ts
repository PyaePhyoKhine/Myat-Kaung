import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { confirmNewParty, forgetDeclinedParty } from "./confirmNewParty";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(window, "confirm").mockReturnValue(false);
  forgetDeclinedParty();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("accepts once and does not prompt again within 10 seconds", () => {
  const ask = vi.fn(() => true);
  expect(confirmNewParty("customers", "Aye", ask)).toBe(true);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask).toHaveBeenCalledWith(`"Aye" ကို ဝယ်သူ/ဖောက်သည် စာရင်းထဲ မတွေ့ပါ။ အသစ်အဖြစ် ထည့်မလား?`);

  vi.advanceTimersByTime(9_999);
  expect(confirmNewParty("customers", "  aye  ", ask)).toBe(true);
  expect(ask).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(1);
  expect(confirmNewParty("customers", "Aye", ask)).toBe(true);
  expect(ask).toHaveBeenCalledTimes(2);
});

test("a declined name is not asked again until forgetDeclinedParty", () => {
  const ask = vi.fn(() => false);
  expect(confirmNewParty("suppliers", "Bo", ask)).toBe(false);
  expect(confirmNewParty("suppliers", "Bo", ask)).toBe(false);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask).toHaveBeenCalledWith(`"Bo" ကို ဖြန့်ဖြူးရောင်းချသူ စာရင်းထဲ မတွေ့ပါ။ အသစ်အဖြစ် ထည့်မလား?`);

  forgetDeclinedParty();
  expect(confirmNewParty("suppliers", "Bo", ask)).toBe(false);
  expect(ask).toHaveBeenCalledTimes(2);
});

test("different names are asked separately", () => {
  const ask = vi.fn(() => false);
  expect(confirmNewParty("customers", "Cho", ask)).toBe(false);
  expect(confirmNewParty("customers", "Daw", ask)).toBe(false);
  expect(ask).toHaveBeenCalledTimes(2);
});

test("does not open a second confirm while the first one is still showing", () => {
  const ask = vi.fn(() => {
    expect(confirmNewParty("customers", "Hla", ask)).toBe(false);
    return true;
  });
  expect(confirmNewParty("customers", "Hla", ask)).toBe(true);
  expect(ask).toHaveBeenCalledTimes(1);
});

test("defaults to window.confirm", () => {
  vi.mocked(window.confirm).mockReturnValueOnce(true);
  expect(confirmNewParty("suppliers", "Ei")).toBe(true);
  expect(window.confirm).toHaveBeenCalledWith(`"Ei" ကို ဖြန့်ဖြူးရောင်းချသူ စာရင်းထဲ မတွေ့ပါ။ အသစ်အဖြစ် ထည့်မလား?`);
});
