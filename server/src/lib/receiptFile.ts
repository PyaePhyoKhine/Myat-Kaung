import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { link, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { RequestError } from "./http.js";

export const receiptFinalDirectory = path.resolve("var", "receipts");
export const receiptStagingDirectory = path.resolve("var", "receipts-staging");

export const RECEIPT_MAX_BYTES = 1_500_000;

const UUID_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ReceiptKind = "jpeg" | "png" | "webp" | "pdf";

const ALLOWED: Record<ReceiptKind, { extensions: string[]; mime: string }> = {
  jpeg: { extensions: [".jpg", ".jpeg"], mime: "image/jpeg" },
  png: { extensions: [".png"], mime: "image/png" },
  webp: { extensions: [".webp"], mime: "image/webp" },
  pdf: { extensions: [".pdf"], mime: "application/pdf" },
};

export type ReceiptInput = { fileName: string; mimeType: string; dataBase64: string };

export type PreparedReceipt = {
  bytes: Buffer;
  originalName: string;
  mimeType: string;
  extension: string;
};

export type StoredReceipt = PreparedReceipt & { storedName: string };

type ReceiptIo = {
  mkdir: typeof mkdir;
  writeFile: typeof writeFile;
  unlink: typeof unlink;
};

const defaultIo: ReceiptIo = { mkdir, writeFile, unlink };

function sniff(bytes: Buffer): ReceiptKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (bytes.length >= 5 && bytes.toString("ascii", 0, 5) === "%PDF-") return "pdf";
  return null;
}

function displayName(fileName: string): { base: string; extension: string } {
  const normalized = fileName.replace(/\\/g, "/").trim();
  const base = path.posix.basename(normalized);
  if (!base || base === "." || base === ".." || base.includes("/") || base.includes("\0")) {
    throw new RequestError(400, "ပြေစာဖိုင်အမည် မမှန်ပါ");
  }
  const extension = path.posix.extname(base).toLowerCase();
  return { base, extension };
}

export function prepareReceipt(input: ReceiptInput): PreparedReceipt {
  const bytes = Buffer.from(input.dataBase64.replace(/\s/g, ""), "base64");
  if (!bytes.length || bytes.length > RECEIPT_MAX_BYTES) {
    throw new RequestError(400, "ပြေစာဖိုင် အရွယ်အစား မမှန်ပါ");
  }
  const kind = sniff(bytes);
  if (!kind) throw new RequestError(400, "ပြေစာဖိုင်အမျိုးအစားကို မဖတ်နိုင်ပါ");
  const rule = ALLOWED[kind];
  const named = displayName(input.fileName);
  if (!rule.extensions.includes(named.extension)) {
    throw new RequestError(400, "ပြေစာဖိုင် extension နှင့် ဖိုင်အကြောင်းအရာ မကိုက်ပါ");
  }
  const declared = input.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (declared !== rule.mime) {
    throw new RequestError(400, "ပြေစာ MIME အမျိုးအစားနှင့် ဖိုင်အကြောင်းအရာ မကိုက်ပါ");
  }
  return { bytes, originalName: named.base, mimeType: rule.mime, extension: named.extension };
}

export function isSafeReceiptStoredName(storedName: string): boolean {
  return UUID_NAME.test(storedName);
}

export async function cleanupReceiptFiles(dir: string, storedNames: string[], io: ReceiptIo = defaultIo): Promise<void> {
  await Promise.all(storedNames.filter(isSafeReceiptStoredName).map(async (storedName) => {
    await io.unlink(path.join(dir, storedName)).catch(() => undefined);
  }));
}

export async function persistPreparedReceipts(
  receipts: PreparedReceipt[],
  dir: string,
  io: ReceiptIo = defaultIo,
): Promise<StoredReceipt[]> {
  const stored: StoredReceipt[] = [];
  let pending: string | null = null;
  try {
    await io.mkdir(dir, { recursive: true });
    for (const prepared of receipts) {
      const storedName = randomUUID();
      if (!isSafeReceiptStoredName(storedName)) throw new RequestError(500, "ပြေစာဖိုင်အမည် မဖန်တီးနိုင်ပါ");
      pending = storedName;
      await io.writeFile(path.join(dir, storedName), prepared.bytes);
      stored.push({ ...prepared, storedName });
      pending = null;
    }
    return stored;
  } catch (error) {
    await cleanupReceiptFiles(dir, [...stored.map((file) => file.storedName), ...(pending ? [pending] : [])], io);
    throw error;
  }
}

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function sameHash(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function containedReceiptPath(root: string, storedName: string): string {
  if (!isSafeReceiptStoredName(storedName)) throw new RequestError(400, "ပြေစာဖိုင်အမည် မမှန်ပါ");
  const rootResolved = path.resolve(root);
  const target = path.resolve(rootResolved, storedName);
  const relative = path.relative(rootResolved, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new RequestError(400, "ပြေစာဖိုင်လမ်းကြောင်း မမှန်ပါ");
  return target;
}

async function sameFilesystem(left: string, right: string): Promise<void> {
  const [a, b] = await Promise.all([stat(left), stat(right)]);
  if (a.dev !== b.dev) throw new RequestError(500, "ပြေစာ staging နှင့် final သည် filesystem တူရမည်");
}

export async function stagePreparedReceipt(prepared: PreparedReceipt, stagingDir: string): Promise<{
  storedName: string;
  sha256: string;
  sizeBytes: number;
  originalName: string;
  mimeType: string;
}> {
  await mkdir(stagingDir, { recursive: true });
  const storedName = randomUUID();
  const target = containedReceiptPath(stagingDir, storedName);
  const sha256 = sha256Hex(prepared.bytes);
  await writeFile(target, prepared.bytes, { flag: "wx" });
  const verified = await readVerifiedReceipt(stagingDir, storedName, sha256, prepared.bytes.length);
  return {
    storedName,
    sha256: verified.sha256,
    sizeBytes: verified.sizeBytes,
    originalName: prepared.originalName,
    mimeType: prepared.mimeType,
  };
}

export async function readVerifiedReceipt(
  dir: string,
  storedName: string,
  expectedSha256: string,
  expectedSize: number,
): Promise<{ sha256: string; sizeBytes: number }> {
  const bytes = await readFile(containedReceiptPath(dir, storedName));
  const sha256 = sha256Hex(bytes);
  if (bytes.length !== expectedSize || !sameHash(sha256, expectedSha256) || !sniff(bytes)) {
    throw new RequestError(409, "ပြေစာ checksum မကိုက်ပါ");
  }
  return { sha256, sizeBytes: bytes.length };
}

export type ReceiptFileCheck = "absent" | "match" | "mismatch" | "unreadable";

export async function checkReceiptFile(
  dir: string,
  storedName: string,
  expectedSha256: string | null,
  expectedSize: number,
): Promise<ReceiptFileCheck> {
  if (!isSafeReceiptStoredName(storedName)) return "mismatch";
  let bytes: Buffer;
  try {
    bytes = await readFile(containedReceiptPath(dir, storedName));
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    return code === "ENOENT" ? "absent" : "unreadable";
  }
  if (!sniff(bytes)) return "mismatch";
  if (expectedSha256 == null) return bytes.length === expectedSize ? "match" : "mismatch";
  if (bytes.length !== expectedSize || !sameHash(sha256Hex(bytes), expectedSha256)) return "mismatch";
  return "match";
}

/** Publishes the staging name into the final directory without overwriting an existing file. */
export async function publishStagedReceipt(
  stagingDir: string,
  finalDir: string,
  storedName: string,
): Promise<"moved" | "already-final"> {
  await mkdir(finalDir, { recursive: true });
  await sameFilesystem(stagingDir, finalDir);
  const source = containedReceiptPath(stagingDir, storedName);
  const dest = containedReceiptPath(finalDir, storedName);
  try {
    await link(source, dest);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "EEXIST") return "already-final";
    throw error;
  }
  await unlink(source);
  return "moved";
}

export async function persistReceipts(
  receipts: ReceiptInput[],
  dir: string,
  io: ReceiptIo = defaultIo,
): Promise<StoredReceipt[]> {
  const stored: StoredReceipt[] = [];
  let pending: string | null = null;
  try {
    await io.mkdir(dir, { recursive: true });
    for (const receipt of receipts) {
      const prepared = prepareReceipt(receipt);
      const storedName = randomUUID();
      if (!isSafeReceiptStoredName(storedName)) throw new RequestError(500, "ပြေစာဖိုင်အမည် မဖန်တီးနိုင်ပါ");
      pending = storedName;
      await io.writeFile(path.join(dir, storedName), prepared.bytes);
      stored.push({ ...prepared, storedName });
      pending = null;
    }
    return stored;
  } catch (error) {
    await cleanupReceiptFiles(dir, [...stored.map((file) => file.storedName), ...(pending ? [pending] : [])], io);
    throw error;
  }
}
