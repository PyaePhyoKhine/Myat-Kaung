import assert from "node:assert/strict";
import test from "node:test";
import {
  clearLoginFailures,
  loginBlocked,
  loginEmailKey,
  recordLoginFailure,
  resetLoginRateLimitForTests,
} from "./loginRateLimit.js";

test("login rate limit blocks after 8 failures and clears after success", () => {
  resetLoginRateLimitForTests();
  const key = "user@shop.test|127.0.0.1";
  const now = 1_000_000;
  for (let i = 0; i < 7; i += 1) recordLoginFailure(key, now);
  assert.equal(loginBlocked(key, now + 1), false);
  recordLoginFailure(key, now + 2);
  assert.equal(loginBlocked(key, now + 3), true);
  clearLoginFailures(key);
  assert.equal(loginBlocked(key, now + 4), false);
});

test("email-only rate key blocks regardless of IP", () => {
  resetLoginRateLimitForTests();
  const key = loginEmailKey("User@Shop.test");
  const now = 2_000_000;
  for (let i = 0; i < 8; i += 1) recordLoginFailure(key, now);
  assert.equal(loginBlocked(key, now + 1), true);
  assert.equal(loginEmailKey("user@shop.test"), key);
});
