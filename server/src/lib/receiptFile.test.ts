import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RequestError } from "./http.js";
import { persistReceipts, prepareReceipt, publishStagedReceipt, sha256Hex, stagePreparedReceipt, RECEIPT_MAX_BYTES, type ReceiptInput } from "./receiptFile.js";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");

function input(bytes: Buffer, fileName: string, mimeType: string): ReceiptInput {
  return { fileName, mimeType, dataBase64: bytes.toString("base64") };
}

test("receipt validation accepts a JPEG signature and a PDF signature", () => {
  const image = prepareReceipt(input(jpeg, "..\\..\\receipt.JPG", "image/jpeg; charset=binary"));
  assert.equal(image.originalName, "receipt.JPG");
  assert.equal(image.mimeType, "image/jpeg");
  const document = prepareReceipt(input(pdf, "receipt.pdf", "application/pdf"));
  assert.equal(document.mimeType, "application/pdf");
});

test("receipt validation rejects unsupported, mismatched, oversized, and unsafe names", () => {
  assert.throws(() => prepareReceipt(input(Buffer.from("hello"), "note.txt", "text/plain")), /extension|အမျိုးအစား/);
  assert.throws(() => prepareReceipt(input(jpeg, "photo.jpg", "application/pdf")), /MIME/);
  assert.throws(() => prepareReceipt(input(png, "photo.jpg", "image/jpeg")), /extension|MIME/);
  const oversized = Buffer.concat([jpeg, Buffer.alloc(RECEIPT_MAX_BYTES)]);
  assert.throws(() => prepareReceipt(input(oversized, "big.jpg", "image/jpeg")), /အရွယ်အစား/);
  assert.throws(() => prepareReceipt(input(jpeg, "..", "image/jpeg")), RequestError);
});

test("duplicate receipt names are stored separately and a write failure removes the written file", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mk-receipt-"));
  try {
    const stored = await persistReceipts(
      [input(jpeg, "receipt.jpg", "image/jpeg"), input(jpeg, "receipt.jpg", "image/jpeg")],
      dir,
    );
    assert.equal(stored.length, 2);
    assert.notEqual(stored[0]!.storedName, stored[1]!.storedName);
    assert.equal((await readFile(path.join(dir, stored[0]!.storedName))).length, jpeg.length);
    let writes = 0;
    await assert.rejects(() => persistReceipts([input(png, "a.png", "image/png"), input(png, "b.png", "image/png")], dir, {
      mkdir: async () => undefined,
      writeFile: async (file) => {
        writes += 1;
        if (writes === 2) throw new Error("disk full");
        await import("node:fs/promises").then((fs) => fs.writeFile(file, png));
      },
      unlink: async (file) => {
        await import("node:fs/promises").then((fs) => fs.unlink(file));
      },
    }));
    const names = new Set((await import("node:fs/promises").then((fs) => fs.readdir(dir))));
    assert.equal([...names].filter((name) => !stored.some((file) => file.storedName === name)).length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("staged receipts keep their checksum and do not overwrite a final file", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mk-stage-"));
  const staging = path.join(root, "staging");
  const finalDir = path.join(root, "final");
  try {
    const prepared = prepareReceipt(input(jpeg, "receipt.jpg", "image/jpeg"));
    const staged = await stagePreparedReceipt(prepared, staging);
    assert.equal(staged.sha256, sha256Hex(jpeg));
    assert.equal(staged.sizeBytes, jpeg.length);
    assert.equal((await readFile(path.join(staging, staged.storedName))).equals(jpeg), true);
    await publishStagedReceipt(staging, finalDir, staged.storedName);
    assert.equal((await readFile(path.join(finalDir, staged.storedName))).equals(jpeg), true);
    await assert.rejects(readFile(path.join(staging, staged.storedName)));
    await writeFile(path.join(staging, staged.storedName), jpeg, { flag: "wx" });
    const blocked = path.join(finalDir, staged.storedName);
    const before = await readFile(blocked);
    assert.equal(await publishStagedReceipt(staging, finalDir, staged.storedName), "already-final");
    assert.equal((await readFile(blocked)).equals(before), true);
    assert.equal((await readFile(path.join(staging, staged.storedName))).equals(jpeg), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
