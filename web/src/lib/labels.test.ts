import { expect, test } from "vitest";
import { auditActionLabel, auditResourceLabel } from "./labels";

test("audit labels use the Burmese map and fall back to the raw value", () => {
  expect(auditActionLabel("CREATE")).toBe("ဖန်တီး");
  expect(auditActionLabel("update")).toBe("ပြင်");
  expect(auditActionLabel("DELETE")).toBe("ဖျက်");
  expect(auditActionLabel("LOGIN")).toBe("LOGIN");
  expect(auditActionLabel("")).toBe("");

  expect(auditResourceLabel("sale_transaction")).toBe("အရောင်းဘောက်ချာ");
  expect(auditResourceLabel("supplier")).toBe("ဖြန့်ဖြူးရောင်းချသူ");
  expect(auditResourceLabel("not_a_resource")).toBe("not_a_resource");
});
