import { z } from "zod";

// Zod 3's .int() accepted any integral JavaScript number, including values
// outside Number.MAX_SAFE_INTEGER. Keep that request acceptance in Zod 4,
// but clamp to PostgreSQL Int4 so oversized values do not become DB errors.
const INT4_MIN = -2147483648;
const INT4_MAX = 2147483647;

const legacyIntegerCheck = {
  error: "Expected integer, received float",
} as const;

function isPgInt4(value: number): boolean {
  return Number.isInteger(value) && value >= INT4_MIN && value <= INT4_MAX;
}

export const integerNumber = () => z.number().refine(isPgInt4, legacyIntegerCheck);

export const coercedIntegerNumber = () => z.coerce.number().refine(isPgInt4, legacyIntegerCheck);
