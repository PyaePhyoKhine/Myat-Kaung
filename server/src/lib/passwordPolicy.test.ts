import assert from "node:assert/strict";
import test from "node:test";
import { passwordPolicyError } from "./passwordPolicy.js";

test("password policy accepts 8 characters and rejects short or email passwords", () => {
  assert.equal(passwordPolicyError("1234567"), "စကားဝှက် အနည်းဆုံး ၈ လုံး လိုအပ်သည်");
  assert.equal(passwordPolicyError("shop-pass", "shop-pass"), "စကားဝှက်ကို email နဲ့ မတူအောင် ထားပါ");
  assert.equal(passwordPolicyError("shop-pass-8", "user@shop.test"), null);
  assert.equal(passwordPolicyError("x".repeat(73)), "စကားဝှက် ရှည်လွန်းသည်");
});
