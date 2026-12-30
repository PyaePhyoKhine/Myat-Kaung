import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/*
 * Given to a browser after a successful login. A browser that holds one has its own
 * failure counter, so strangers guessing a password cannot lock the owner out.
 * It is not a login token: the password is still required.
 */
const sign = (email: string, nonce: string) =>
  createHmac("sha256", process.env.JWT_SECRET ?? "")
    .update(`device\n${email.trim().toLowerCase()}\n${nonce}`)
    .digest("base64url");

export function issueDeviceToken(email: string): string {
  const nonce = randomBytes(16).toString("base64url");
  return `${nonce}.${sign(email, nonce)}`;
}

/** The device id when this server issued the token for this email, otherwise null. */
export function deviceIdFrom(email: string, token: string | undefined): string | null {
  const [nonce, mac] = token?.split(".") ?? [];
  if (!nonce || !mac) return null;
  const expected = Buffer.from(sign(email, nonce));
  const given = Buffer.from(mac);
  return given.length === expected.length && timingSafeEqual(given, expected) ? nonce : null;
}
