import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import bcrypt from "bcryptjs";
import express from "express";
import { Prisma } from "@prisma/client";
import type { Request } from "express";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const otherJpeg = Buffer.from([0xff, 0xd8, 0xff, 0x11, 0xd9]);

test(
  "connected purchase, sale, return, stock, cash, receipt, and sync workflows stay balanced",
  { timeout: 300_000 },
  async () => {
    assignDisposableDatabase();
    process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-workflow-secret";
    const { prisma, connectedDatabaseUrl } = await import("./prisma.js");
    const { ensureChartOfAccounts, removeJournal } = await import("./accounting.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const { replayItems } = await import("./fifo.js");
    const { createExpenseWithReceipts, inspectReceiptStorage, recoverExpenseReceipt, ReceiptCrash } = await import("./expenseReceipt.js");
    const authRoutes = (await import("../routes/auth.js")).default;
    const itemRoutes = (await import("../routes/items.js")).default;
    const supplierRoutes = (await import("../routes/suppliers.js")).default;
    const customerRoutes = (await import("../routes/customers.js")).default;
    const purchaseRoutes = (await import("../routes/purchases.js")).default;
    const saleRoutes = (await import("../routes/sales.js")).default;
    const returnRoutes = (await import("../routes/returns.js")).default;
    const openingRoutes = (await import("../routes/openingStock.js")).default;
    const stockRoutes = (await import("../routes/stock.js")).default;
    const inventoryRoutes = (await import("../routes/inventory.js")).default;
    const cashRoutes = (await import("../routes/cash.js")).default;
    const accountingRoutes = (await import("../routes/accounting.js")).default;

    const connected = new URL(connectedDatabaseUrl());
    assert.equal(connected.hostname === "localhost" || connected.hostname === "127.0.0.1", true);
    assert.equal(decodeURIComponent(connected.pathname.replace(/^\//, "")), "myat_kaung_test");
    const current = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
    assert.equal(current[0]?.name, "myat_kaung_test");
    if (current[0]?.name !== "myat_kaung_test") throw new Error("aborted: connected database is not myat_kaung_test");

    await ensureInventoryLocations();
    await ensureChartOfAccounts();

    const stamp = `wf-${Date.now()}`;
    const password = "correct-horse";
    const passwordHash = await bcrypt.hash(password, 10);
    const admin = await prisma.user.create({
      data: { email: `${stamp}-admin@example.com`, passwordHash, name: "Workflow Admin", role: "ADMIN" },
    });
    const entry = await prisma.user.create({
      data: { email: `${stamp}-entry@example.com`, passwordHash, name: "Workflow Entry", role: "ENTRY" },
    });
    const expenseAccount = await prisma.account.findFirst({
      where: { type: "EXPENSE", systemRole: null, active: true },
      select: { id: true },
    });
    const purchasesAccount = await prisma.account.findFirst({
      where: { systemRole: "PURCHASES", active: true },
      select: { id: true, code: true },
    });
    const varianceAccount = await prisma.account.findFirst({
      where: { systemRole: "PURCHASE_RETURN_VARIANCE", active: true },
      select: { id: true, code: true },
    });
    const cashMoney = await prisma.moneyAccount.findFirst({
      where: { active: true, account: { systemRole: "CASH" } },
      select: { id: true, accountId: true },
    });
    assert.ok(expenseAccount, "an ordinary expense account is required in myat_kaung_test");
    assert.ok(purchasesAccount, "account 5000 is required in myat_kaung_test");
    assert.ok(varianceAccount, "account 5300 is required in myat_kaung_test");
    assert.equal(purchasesAccount.code, "5000");
    assert.equal(varianceAccount.code, "5300");
    assert.ok(cashMoney, "the cash money account is required in myat_kaung_test");

    const app = express();
    app.use(express.json({ limit: "2mb" }));
    app.use("/api/auth", authRoutes);
    app.use("/api/items", itemRoutes);
    app.use("/api/suppliers", supplierRoutes);
    app.use("/api/customers", customerRoutes);
    app.use("/api/purchases", purchaseRoutes);
    app.use("/api/sales", saleRoutes);
    app.use("/api/returns", returnRoutes);
    app.use("/api/opening-stock", openingRoutes);
    app.use("/api/stock", stockRoutes);
    app.use("/api/inventory", inventoryRoutes);
    app.use("/api/cash", cashRoutes);
    app.use("/api/accounting", accountingRoutes);
    const server: Server = await new Promise((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const created: {
      supplierId?: string;
      customerId?: string;
      itemAId?: string;
      itemBId?: string;
      openingId?: string;
      purchaseId?: string;
      saleId?: string;
      returnIds: string[];
      purchaseReturnIds: string[];
      transferId?: string;
      adjustmentId?: string;
      expenseIds: string[];
      bankAccountId?: string;
      bankGlAccountId?: string;
      crashExpenseId?: string;
    } = { returnIds: [], purchaseReturnIds: [], expenseIds: [] };

    function money(value: Prisma.Decimal | string | number | null | undefined): string {
      return new Prisma.Decimal(value ?? 0).toFixed(2);
    }
    function qty(value: Prisma.Decimal | string | number | null | undefined): string {
      return new Prisma.Decimal(value ?? 0).toFixed(6);
    }
    async function call(pathName: string, options: { method?: string; token?: string; body?: unknown } = {}) {
      const response = await fetch(`${base}${pathName}`, {
        method: options.method ?? (options.body === undefined ? "GET" : "POST"),
        headers: {
          "content-type": "application/json",
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
    }
    function expectStatus(response: { status: number; body: Record<string, unknown> }, status: number, label: string) {
      assert.equal(response.status, status, `${label}: ${JSON.stringify(response.body).slice(0, 500)}`);
    }
    async function journalSignature(): Promise<Map<string, string>> {
      const rows = await prisma.$queryRaw<Array<{ id: string; debit: string; credit: string }>>`
        SELECT e.id,
               COALESCE(SUM(l.debit), 0)::text AS debit,
               COALESCE(SUM(l.credit), 0)::text AS credit
        FROM journal_entries e
        LEFT JOIN journal_lines l ON l.entry_id = e.id
        GROUP BY e.id
      `;
      return new Map(rows.map((row) => [row.id, `${money(row.debit)}|${money(row.credit)}`]));
    }
    async function unbalancedJournalIds(): Promise<string[]> {
      const rows = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT e.id
        FROM journal_entries e
        JOIN journal_lines l ON l.entry_id = e.id
        GROUP BY e.id
        HAVING SUM(l.debit) <> SUM(l.credit)
      `;
      return rows.map((row) => row.id);
    }
    async function glBalance(accountId: string): Promise<Prisma.Decimal> {
      const sum = await prisma.journalLine.aggregate({
        where: { accountId },
        _sum: { debit: true, credit: true },
      });
      return new Prisma.Decimal(sum._sum.debit ?? 0).sub(sum._sum.credit ?? 0);
    }
    async function postedJournal(sourceType: string, sourceId: string) {
      const entry = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType, sourceId } },
        include: { lines: { include: { account: { select: { id: true, code: true, systemRole: true } } } } },
      });
      assert.ok(entry, `${sourceType} journal ${sourceId} is missing`);
      const debit = entry.lines.reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0));
      const credit = entry.lines.reduce((sum, line) => sum.add(line.credit), new Prisma.Decimal(0));
      assert.equal(money(debit), money(credit), `${sourceType} journal is not balanced`);
      return entry;
    }
    function roleAmount(entry: Awaited<ReturnType<typeof postedJournal>>, role: string, side: "debit" | "credit"): string {
      const total = entry.lines
        .filter((line) => line.account.systemRole === role)
        .reduce((sum, line) => sum.add(line[side]), new Prisma.Decimal(0));
      return money(total);
    }
    async function stockOf(itemId: string) {
      const [ledger, layers] = await Promise.all([
        prisma.stockLedgerEntry.aggregate({ where: { itemId }, _sum: { qtyBase: true } }),
        prisma.inventoryCostLayer.aggregate({ where: { itemId }, _sum: { qtyRemaining: true, costRemaining: true } }),
      ]);
      return {
        qty: qty(ledger._sum.qtyBase),
        fifoQty: qty(layers._sum.qtyRemaining),
        fifoCost: money(layers._sum.costRemaining),
      };
    }
    async function ledgerBySource(itemId: string): Promise<Map<string, string>> {
      const rows = await prisma.stockLedgerEntry.groupBy({
        by: ["sourceType"],
        where: { itemId },
        _sum: { qtyBase: true },
      });
      return new Map(rows.map((row) => [row.sourceType, qty(row._sum.qtyBase)]));
    }
    async function allocationCost(sourceType: string, sourceId: string): Promise<string> {
      const rows = await prisma.inventoryCostAllocation.findMany({
        where: { sourceType, sourceId },
        select: { cost: true },
      });
      assert.equal(rows.length, 1, `${sourceType} ${sourceId} allocation count`);
      return money(rows[0]?.cost);
    }

    const root = await mkdtemp(path.join(os.tmpdir(), "mk-workflow-"));
    try {
      const loggedOut = await call("/api/purchases/lines", { body: {} });
      expectStatus(loggedOut, 401, "unauthenticated purchase");
      const adminLogin = await call("/api/auth/login", { body: { email: admin.email, password } });
      const entryLogin = await call("/api/auth/login", { body: { email: entry.email, password } });
      expectStatus(adminLogin, 200, "admin login");
      expectStatus(entryLogin, 200, "entry login");
      const token = String(adminLogin.body.token);
      const entryToken = String(entryLogin.body.token);

      const beforeJournals = await journalSignature();
      const beforeUnbalanced = await unbalancedJournalIds();
      const supplier = await call("/api/suppliers", { token, body: { name: `${stamp} supplier` } });
      const customer = await call("/api/customers", { token, body: { name: `${stamp} customer` } });
      expectStatus(supplier, 201, "supplier");
      expectStatus(customer, 201, "customer");
      created.supplierId = String(supplier.body.id);
      created.customerId = String(customer.body.id);

      const itemA = await call("/api/items", {
        token,
        body: {
          name: `${stamp} soap`,
          code: `${stamp}-a`.slice(0, 40),
          units: [
            { code: "pc", label: "piece", quantityInBase: "1", purchasePrice: "10", salePrice: "15", sortOrder: 0 },
            { code: "pk", label: "pack", quantityInBase: "6", purchasePrice: "60", salePrice: "90", sortOrder: 1 },
            { code: "ctn", label: "carton", quantityInBase: "48", purchasePrice: "480", salePrice: "720", sortOrder: 2 },
            { code: "dust", label: "dust", quantityInBase: "0.000001", purchasePrice: "1", salePrice: "1", sortOrder: 3 },
          ],
        },
      });
      const itemB = await call("/api/items", {
        token,
        body: {
          name: `${stamp} oil`,
          code: `${stamp}-b`.slice(0, 40),
          units: [{ code: "pc", label: "piece", quantityInBase: "1", purchasePrice: "20", salePrice: "30", sortOrder: 0 }],
        },
      });
      expectStatus(itemA, 201, "item A");
      expectStatus(itemB, 201, "item B");
      const unitsA = itemA.body.units as Array<{ id: string; code: string }>;
      const pieceA = unitsA.find((unit) => unit.code === "pc");
      const packA = unitsA.find((unit) => unit.code === "pk");
      const cartonA = unitsA.find((unit) => unit.code === "ctn");
      const dustA = unitsA.find((unit) => unit.code === "dust");
      const pieceB = (itemB.body.units as Array<{ id: string; code: string }>)[0];
      assert.ok(pieceA && packA && cartonA && dustA && pieceB);
      created.itemAId = String(itemA.body.id);
      created.itemBId = String(itemB.body.id);

      const dustEdit = await call(`/api/items/${created.itemAId}/units/${dustA.id}`, {
        token,
        method: "PATCH",
        body: { quantityInBase: "0.000002" },
      });
      expectStatus(dustEdit, 200, "unused conversion can be edited");
      const zeroBase = await call("/api/purchases/lines", {
        token,
        body: {
          supplierId: created.supplierId,
          purchaseDate: "2026-05-02",
          sequence: 9,
          itemId: created.itemAId,
          unitId: dustA.id,
          quantity: "0.000001",
          unitPrice: "1",
          locationId: "loc_main",
        },
      });
      expectStatus(zeroBase, 400, "base quantity that rounds to zero");
      assert.equal(await prisma.purchaseTransaction.count({
        where: { supplierId: created.supplierId, sequence: 9 },
      }), 0);

      const badOpening = await call("/api/opening-stock", {
        token,
        body: {
          voucherDate: "2026-05-21",
          locationId: "loc_main",
          note: `${stamp} bad opening`,
          payableAmount: "999",
          lines: [{ itemId: created.itemAId, unitId: pieceA.id, quantity: "2", unitCost: "8" }],
        },
      });
      expectStatus(badOpening, 400, "opening payable above value");
      const zeroOpening = await call("/api/opening-stock", {
        token,
        body: {
          voucherDate: "2026-05-21",
          locationId: "loc_main",
          note: `${stamp} zero opening`,
          lines: [{ itemId: created.itemAId, unitId: pieceA.id, quantity: "2", unitCost: "0" }],
        },
      });
      expectStatus(zeroOpening, 400, "zero opening cost");
      assert.equal(await prisma.openingStockVoucher.count({ where: { note: { startsWith: stamp } } }), 0);
      const openingAsAdjustment = await call("/api/stock/adjustments", {
        token,
        body: {
          itemId: created.itemAId,
          unitId: pieceA.id,
          adjustmentDate: "2026-05-21",
          adjustmentType: "OPENING",
          quantity: "2",
          locationId: "loc_main",
          note: `${stamp} opening adjustment`,
          unitCost: "8",
          costConfirmed: true,
        },
      });
      expectStatus(openingAsAdjustment, 400, "opening adjustment is rejected");
      assert.equal(await prisma.stockAdjustment.count({ where: { note: `${stamp} opening adjustment` } }), 0);

      const opening = await call("/api/opening-stock", {
        token,
        body: {
          voucherDate: "2026-05-01",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: created.itemAId, unitId: pieceA.id, quantity: "2", unitCost: "8" }],
        },
      });
      expectStatus(opening, 201, "opening stock");
      created.openingId = String(opening.body.id);
      const openingLines = opening.body.lines as Array<{ qtyBase: string; lineAmount: string }>;
      assert.equal(qty(openingLines[0]?.qtyBase), "2.000000");
      assert.equal(money(openingLines[0]?.lineAmount), "16.00");
      const openingJournal = await postedJournal("OPENING_STOCK", created.openingId);
      assert.equal(roleAmount(openingJournal, "INVENTORY", "debit"), "16.00");
      assert.equal(roleAmount(openingJournal, "OPENING_EQUITY", "credit"), "16.00");
      assert.equal((await stockOf(created.itemAId)).qty, "2.000000");

      const zeroPurchase = await call("/api/purchases/lines", {
        token,
        body: {
          supplierId: created.supplierId,
          purchaseDate: "2026-05-02",
          sequence: 2,
          itemId: created.itemAId,
          unitId: cartonA.id,
          quantity: "1",
          unitPrice: "0",
          locationId: "loc_main",
        },
      });
      expectStatus(zeroPurchase, 400, "zero purchase amount");
      assert.equal(await prisma.purchaseTransaction.count({
        where: { supplierId: created.supplierId, sequence: 2 },
      }), 0);

      const cartonLine = await call("/api/purchases/lines", {
        token,
        body: {
          supplierId: created.supplierId,
          purchaseDate: "2026-05-02",
          sequence: 1,
          itemId: created.itemAId,
          unitId: cartonA.id,
          quantity: "1",
          unitPrice: "480",
          locationId: "loc_main",
        },
      });
      const oilLine = await call("/api/purchases/lines", {
        token,
        body: {
          supplierId: created.supplierId,
          purchaseDate: "2026-05-02",
          sequence: 1,
          itemId: created.itemBId,
          unitId: pieceB.id,
          quantity: "5",
          unitPrice: "20",
          locationId: "loc_main",
        },
      });
      expectStatus(cartonLine, 201, "carton purchase");
      expectStatus(oilLine, 201, "oil purchase");
      created.purchaseId = String(cartonLine.body.transactionId);
      assert.equal(oilLine.body.transactionId, created.purchaseId);
      const purchase = await prisma.purchaseTransaction.findUniqueOrThrow({
        where: { id: created.purchaseId },
        include: { lines: true },
      });
      assert.equal(purchase.lines.length, 2);
      assert.equal(money(purchase.totalAmount), "580.00");
      const purchaseLedger = await prisma.stockLedgerEntry.findMany({
        where: { sourceType: "PURCHASE_LINE", sourceId: { in: purchase.lines.map((line) => line.id) } },
      });
      const cartonLedger = purchaseLedger.find((row) => row.itemId === created.itemAId);
      const oilLedger = purchaseLedger.find((row) => row.itemId === created.itemBId);
      assert.equal(qty(cartonLedger?.qtyBase), "48.000000");
      assert.equal(qty(oilLedger?.qtyBase), "5.000000");
      const purchaseJournal = await postedJournal("PURCHASE", created.purchaseId);
      assert.equal(roleAmount(purchaseJournal, "INVENTORY", "debit"), "580.00");
      assert.equal(roleAmount(purchaseJournal, "AP", "credit"), "580.00");
      assert.equal((await stockOf(created.itemAId)).qty, "50.000000");
      assert.equal((await stockOf(created.itemAId)).fifoCost, "496.00");
      assert.equal((await stockOf(created.itemBId)).fifoCost, "100.00");

      const lockedUnit = await call(`/api/items/${created.itemAId}/units/${cartonA.id}`, {
        token,
        method: "PATCH",
        body: { quantityInBase: "24" },
      });
      expectStatus(lockedUnit, 400, "used conversion is locked");
      const cartonAfter = await prisma.itemUnit.findUniqueOrThrow({ where: { id: cartonA.id } });
      assert.equal(qty(cartonAfter.quantityInBase), "48.000000");
      const historicalPurchaseQty = await prisma.stockLedgerEntry.findFirstOrThrow({
        where: { sourceType: "PURCHASE_LINE", itemId: created.itemAId },
      });
      assert.equal(qty(historicalPurchaseQty.qtyBase), "48.000000");

      const bank = await call("/api/cash/money-accounts", { token, body: { name: `${stamp} bank`, kind: "BANK" } });
      expectStatus(bank, 201, "bank account");
      created.bankAccountId = String(bank.body.id);
      created.bankGlAccountId = String(bank.body.accountId);
      const cashBefore = await glBalance(cashMoney.accountId);
      const bankBefore = await glBalance(created.bankGlAccountId);

      const overPurchasePay = await call(`/api/purchases/transactions/${created.purchaseId}/payments`, {
        token,
        body: { paymentDate: "2026-05-02", amount: "600", moneyAccountId: created.bankAccountId },
      });
      expectStatus(overPurchasePay, 400, "purchase payment above outstanding");
      assert.equal(await prisma.purchasePayment.count({ where: { transactionId: created.purchaseId } }), 0);
      const purchasePay = await call(`/api/purchases/transactions/${created.purchaseId}/payments`, {
        token,
        body: { paymentDate: "2026-05-02", amount: "100", moneyAccountId: created.bankAccountId },
      });
      expectStatus(purchasePay, 201, "purchase payment");
      const purchasePayId = String(purchasePay.body.id);
      const purchasePayJournal = await postedJournal("PURCHASE_PAYMENT", purchasePayId);
      assert.equal(roleAmount(purchasePayJournal, "AP", "debit"), "100.00");
      assert.equal(money(purchasePayJournal.lines.find((line) => line.accountId === created.bankGlAccountId)?.credit), "100.00");

      const packSale = await call("/api/sales/lines", {
        token,
        body: {
          customerId: created.customerId,
          saleDate: "2026-05-03",
          sequence: 1,
          itemId: created.itemAId,
          unitId: packA.id,
          quantity: "1",
          unitPrice: "90",
          locationId: "loc_main",
        },
      });
      const pieceSale = await call("/api/sales/lines", {
        token,
        body: {
          customerId: created.customerId,
          saleDate: "2026-05-03",
          sequence: 1,
          itemId: created.itemAId,
          unitId: pieceA.id,
          quantity: "3",
          unitPrice: "15",
          locationId: "loc_main",
        },
      });
      expectStatus(packSale, 201, "pack sale");
      expectStatus(pieceSale, 201, "piece sale");
      created.saleId = String(packSale.body.transactionId);
      assert.equal(pieceSale.body.transactionId, created.saleId);
      const packLineId = String(packSale.body.id);
      const pieceLineId = String(pieceSale.body.id);
      const sale = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: created.saleId } });
      assert.equal(money(sale.totalAmount), "135.00");
      assert.equal(await allocationCost("SALE_LINE", packLineId), "56.00");
      assert.equal(await allocationCost("SALE_LINE", pieceLineId), "30.00");
      const saleJournal = await postedJournal("SALE", created.saleId);
      assert.equal(roleAmount(saleJournal, "AR", "debit"), "135.00");
      assert.equal(roleAmount(saleJournal, "SALES", "credit"), "135.00");
      assert.equal(roleAmount(saleJournal, "COGS", "debit"), "86.00");
      assert.equal(roleAmount(saleJournal, "INVENTORY", "credit"), "86.00");
      assert.equal((await stockOf(created.itemAId)).qty, "41.000000");
      assert.equal((await stockOf(created.itemAId)).fifoQty, "41.000000");

      const oversell = await call("/api/sales/lines", {
        token,
        body: {
          customerId: created.customerId,
          saleDate: "2026-05-03",
          sequence: 2,
          itemId: created.itemAId,
          unitId: cartonA.id,
          quantity: "2",
          unitPrice: "720",
          locationId: "loc_main",
        },
      });
      expectStatus(oversell, 409, "sale above stock");
      assert.equal(await prisma.saleTransaction.count({ where: { customerId: created.customerId, sequence: 2 } }), 0);
      assert.equal(await prisma.saleLine.count({ where: { transactionId: created.saleId } }), 2);
      assert.equal((await stockOf(created.itemAId)).qty, "41.000000");

      const salePay = await call(`/api/sales/transactions/${created.saleId}/payments`, {
        token,
        body: { paymentDate: "2026-05-03", amount: "40", moneyAccountId: cashMoney.id },
      });
      expectStatus(salePay, 201, "sale payment");
      const salePayId = String(salePay.body.id);
      const salePayJournal = await postedJournal("SALE_PAYMENT", salePayId);
      assert.equal(roleAmount(salePayJournal, "CASH", "debit"), "40.00");
      assert.equal(roleAmount(salePayJournal, "AR", "credit"), "40.00");
      const tooMuch = await call(`/api/sales/transactions/${created.saleId}/payments`, {
        token,
        body: { paymentDate: "2026-05-03", amount: "200", moneyAccountId: cashMoney.id },
      });
      expectStatus(tooMuch, 400, "sale payment above outstanding");
      const [firstRace, secondRace] = await Promise.all([
        call(`/api/sales/transactions/${created.saleId}/payments`, {
          token,
          body: { paymentDate: "2026-05-03", amount: "80", moneyAccountId: cashMoney.id },
        }),
        call(`/api/sales/transactions/${created.saleId}/payments`, {
          token,
          body: { paymentDate: "2026-05-03", amount: "80", moneyAccountId: cashMoney.id },
        }),
      ]);
      assert.deepEqual([firstRace.status, secondRace.status].sort(), [201, 400], "concurrent sale payments cannot both settle the same balance");
      const salePayments = await prisma.salePayment.findMany({ where: { transactionId: created.saleId } });
      assert.equal(salePayments.length, 2);
      assert.equal(money(salePayments.reduce((sum, row) => sum.add(row.amount), new Prisma.Decimal(0))), "120.00");

      const duplicateReturn = await call("/api/returns/sales", {
        token,
        body: {
          saleId: created.saleId,
          returnDate: "2026-05-04",
          reason: `${stamp} duplicate`,
          locationId: "loc_main",
          lines: [
            { sourceLineId: pieceLineId, quantity: "1" },
            { sourceLineId: pieceLineId, quantity: "1" },
          ],
        },
      });
      expectStatus(duplicateReturn, 400, "duplicate sales return lines");
      const overReturn = await call("/api/returns/sales", {
        token,
        body: {
          saleId: created.saleId,
          returnDate: "2026-05-04",
          reason: `${stamp} over`,
          locationId: "loc_main",
          lines: [{ sourceLineId: pieceLineId, quantity: "4" }],
        },
      });
      expectStatus(overReturn, 400, "sales over-return");
      const refundWithoutAccount = await call("/api/returns/sales", {
        token,
        body: {
          saleId: created.saleId,
          returnDate: "2026-05-04",
          reason: `${stamp} no account`,
          locationId: "loc_main",
          refundAmount: "1",
          lines: [{ sourceLineId: pieceLineId, quantity: "1" }],
        },
      });
      expectStatus(refundWithoutAccount, 201, "refund without money account uses default cash");
      await call(`/api/returns/sales/${String(refundWithoutAccount.body.id)}`, { token, method: "DELETE" });
      const refundBadAccount = await call("/api/returns/sales", {
        token,
        body: {
          saleId: created.saleId,
          returnDate: "2026-05-04",
          reason: `${stamp} bad account`,
          locationId: "loc_main",
          refundAmount: "1",
          moneyAccountId: "missing-money-account",
          lines: [{ sourceLineId: pieceLineId, quantity: "1" }],
        },
      });
      expectStatus(refundBadAccount, 400, "refund with an unknown money account");
      assert.equal(await prisma.salesReturn.count({ where: { saleId: created.saleId } }), 0);

      const partialPiece = await call("/api/returns/sales", {
        token,
        body: {
          saleId: created.saleId,
          returnDate: "2026-05-04",
          reason: `${stamp} partial piece`,
          locationId: "loc_main",
          lines: [{ sourceLineId: pieceLineId, quantity: "1" }],
        },
      });
      expectStatus(partialPiece, 201, "partial sales return");
      const partialReturnId = String(partialPiece.body.id);
      created.returnIds.push(partialReturnId);
      const partialLines = partialPiece.body.lines as Array<{ id: string; quantity: string; lineAmount: string }>;
      assert.equal(qty(partialLines[0]?.quantity), "1.000000");
      assert.equal(money(partialLines[0]?.lineAmount), "15.00");
      assert.equal(await allocationCost("SALES_RETURN", String(partialLines[0]?.id)), "10.00");
      const partialJournal = await postedJournal("SALES_RETURN", partialReturnId);
      assert.equal(roleAmount(partialJournal, "SALES", "debit"), "15.00");
      assert.equal(roleAmount(partialJournal, "AR", "credit"), "15.00");
      assert.equal(roleAmount(partialJournal, "INVENTORY", "debit"), "10.00");
      assert.equal(roleAmount(partialJournal, "COGS", "credit"), "10.00");

      const [raceA, raceB] = await Promise.all([
        call("/api/returns/sales", {
          token,
          body: {
            saleId: created.saleId,
            returnDate: "2026-05-04",
            reason: `${stamp} race`,
            locationId: "loc_main",
            refundAmount: "30",
            moneyAccountId: cashMoney.id,
            lines: [{ sourceLineId: pieceLineId, quantity: "2" }],
          },
        }),
        call("/api/returns/sales", {
          token,
          body: {
            saleId: created.saleId,
            returnDate: "2026-05-04",
            reason: `${stamp} race`,
            locationId: "loc_main",
            refundAmount: "30",
            moneyAccountId: cashMoney.id,
            lines: [{ sourceLineId: pieceLineId, quantity: "2" }],
          },
        }),
      ]);
      assert.deepEqual([raceA.status, raceB.status].sort(), [201, 400], "concurrent returns cannot over-return one line");
      const pieceReturns = await prisma.salesReturnLine.findMany({ where: { saleLineId: pieceLineId } });
      assert.equal(money(pieceReturns.reduce((sum, row) => sum.add(row.quantity), new Prisma.Decimal(0))), "3.00");
      const raceWinner = [raceA, raceB].find((row) => row.status === 201);
      assert.ok(raceWinner);
      const raceId = String(raceWinner.body.id);
      created.returnIds.push(raceId);
      const raceLine = (raceWinner.body.lines as Array<{ id: string; lineAmount: string }>)[0];
      assert.equal(money(raceLine?.lineAmount), "30.00");
      assert.equal(await allocationCost("SALES_RETURN", String(raceLine?.id)), "20.00");

      const fullPack = await call("/api/returns/sales", {
        token,
        body: {
          saleId: created.saleId,
          returnDate: "2026-05-08",
          reason: `${stamp} full pack`,
          locationId: "loc_main",
          refundAmount: "90",
          moneyAccountId: cashMoney.id,
          lines: [{ sourceLineId: packLineId, quantity: "1" }],
        },
      });
      expectStatus(fullPack, 201, "full pack return");
      const fullPackId = String(fullPack.body.id);
      created.returnIds.push(fullPackId);
      const fullPackLine = (fullPack.body.lines as Array<{ id: string; lineAmount: string }>)[0];
      assert.equal(money(fullPackLine?.lineAmount), "90.00");
      assert.equal(await allocationCost("SALES_RETURN", String(fullPackLine?.id)), "56.00");
      const fullPackJournal = await postedJournal("SALES_RETURN", fullPackId);
      assert.equal(roleAmount(fullPackJournal, "SALES", "debit"), "90.00");
      assert.equal(roleAmount(fullPackJournal, "CASH", "credit"), "90.00");
      assert.equal(roleAmount(fullPackJournal, "INVENTORY", "debit"), "56.00");
      assert.equal(roleAmount(fullPackJournal, "COGS", "credit"), "56.00");

      const saleAfterReturns = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: created.saleId } });
      const saleCredit = await prisma.salesReturn.aggregate({
        where: { saleId: created.saleId },
        _sum: { arReduction: true, totalAmount: true },
      });
      assert.equal(money(saleAfterReturns.totalAmount), "135.00");
      assert.equal(money(saleAfterReturns.returnCredit), money(saleCredit._sum.arReduction));
      assert.equal(money(saleCredit._sum.totalAmount), "135.00");
      const originalSale = await postedJournal("SALE", created.saleId);
      assert.equal(roleAmount(originalSale, "SALES", "credit"), "135.00");
      assert.equal(roleAmount(originalSale, "COGS", "debit"), "86.00");

      const duplicatePurchaseReturn = await call("/api/returns/purchases", {
        token,
        body: {
          purchaseId: created.purchaseId,
          returnDate: "2026-05-05",
          reason: `${stamp} duplicate purchase return`,
          locationId: "loc_main",
          lines: [
            { sourceLineId: String(cartonLine.body.id), quantity: "0.25" },
            { sourceLineId: String(cartonLine.body.id), quantity: "0.25" },
          ],
        },
      });
      expectStatus(duplicatePurchaseReturn, 400, "duplicate purchase return lines");
      const overPurchaseReturn = await call("/api/returns/purchases", {
        token,
        body: {
          purchaseId: created.purchaseId,
          returnDate: "2026-05-05",
          reason: `${stamp} over purchase return`,
          locationId: "loc_main",
          lines: [{ sourceLineId: String(oilLine.body.id), quantity: "6" }],
        },
      });
      expectStatus(overPurchaseReturn, 400, "purchase over-return");
      const purchaseRefundMissing = await call("/api/returns/purchases", {
        token,
        body: {
          purchaseId: created.purchaseId,
          returnDate: "2026-05-05",
          reason: `${stamp} purchase refund missing`,
          locationId: "loc_main",
          refundAmount: "1",
          lines: [{ sourceLineId: String(oilLine.body.id), quantity: "1" }],
        },
      });
      expectStatus(purchaseRefundMissing, 201, "purchase refund without money account uses default cash");
      await call(`/api/returns/purchases/${String(purchaseRefundMissing.body.id)}`, { token, method: "DELETE" });
      assert.equal(await prisma.purchaseReturn.count({ where: { purchaseId: created.purchaseId } }), 0);

      const partialCarton = await call("/api/returns/purchases", {
        token,
        body: {
          purchaseId: created.purchaseId,
          returnDate: "2026-05-05",
          reason: `${stamp} partial carton`,
          locationId: "loc_main",
          lines: [{ sourceLineId: String(cartonLine.body.id), quantity: "0.25" }],
        },
      });
      const fullOil = await call("/api/returns/purchases", {
        token,
        body: {
          purchaseId: created.purchaseId,
          returnDate: "2026-05-05",
          reason: `${stamp} full oil`,
          locationId: "loc_main",
          lines: [{ sourceLineId: String(oilLine.body.id), quantity: "5" }],
        },
      });
      expectStatus(partialCarton, 201, "partial purchase return");
      expectStatus(fullOil, 201, "full purchase return");
      created.purchaseReturnIds.push(String(partialCarton.body.id), String(fullOil.body.id));
      const cartonReturnLine = (partialCarton.body.lines as Array<{ id: string; quantity: string; lineAmount: string }>)[0];
      const oilReturnLine = (fullOil.body.lines as Array<{ id: string; quantity: string; lineAmount: string }>)[0];
      assert.equal(qty(cartonReturnLine?.quantity), "0.250000");
      assert.equal(money(cartonReturnLine?.lineAmount), "120.00");
      assert.equal(money(oilReturnLine?.lineAmount), "100.00");
      assert.equal(await allocationCost("PURCHASE_RETURN", String(cartonReturnLine?.id)), "120.00");
      assert.equal(await allocationCost("PURCHASE_RETURN", String(oilReturnLine?.id)), "100.00");
      const cartonReturnJournal = await postedJournal("PURCHASE_RETURN", String(partialCarton.body.id));
      assert.equal(roleAmount(cartonReturnJournal, "AP", "debit"), "120.00");
      assert.equal(roleAmount(cartonReturnJournal, "INVENTORY", "credit"), "120.00");
      assert.equal(cartonReturnJournal.lines.some((line) => line.account.code === "5300"), false);
      assert.equal(cartonReturnJournal.lines.some((line) => line.account.code === "5000"), false);
      const oilReturnJournal = await postedJournal("PURCHASE_RETURN", String(fullOil.body.id));
      assert.equal(roleAmount(oilReturnJournal, "AP", "debit"), "100.00");
      assert.equal(roleAmount(oilReturnJournal, "INVENTORY", "credit"), "100.00");
      const purchaseAfter = await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: created.purchaseId } });
      const purchaseCredit = await prisma.purchaseReturn.aggregate({
        where: { purchaseId: created.purchaseId },
        _sum: { apReduction: true },
      });
      assert.equal(money(purchaseAfter.totalAmount), "580.00");
      assert.equal(money(purchaseAfter.returnCredit), money(purchaseCredit._sum.apReduction));
      assert.equal(money(purchaseAfter.returnCredit), "220.00");
      const originalPurchase = await postedJournal("PURCHASE", created.purchaseId);
      assert.equal(roleAmount(originalPurchase, "INVENTORY", "debit"), "580.00");
      assert.equal(roleAmount(originalPurchase, "AP", "credit"), "580.00");

      const transfer = await call("/api/inventory/transfers", {
        token,
        body: {
          transferDate: "2026-05-06",
          fromLocationId: "loc_main",
          toLocationId: "loc_wh01",
          note: `${stamp} transfer`,
          lines: [{ itemId: created.itemAId, unitId: packA.id, quantity: "1" }],
        },
      });
      expectStatus(transfer, 201, "stock transfer");
      created.transferId = String(transfer.body.id);
      assert.equal(await prisma.journalEntry.count({ where: { sourceType: { in: ["TRANSFER_IN", "TRANSFER_OUT"] }, sourceId: created.transferId } }), 0);
      const samePlace = await call("/api/inventory/transfers", {
        token,
        body: {
          transferDate: "2026-05-06",
          fromLocationId: "loc_main",
          toLocationId: "loc_main",
          note: `${stamp} same place`,
          lines: [{ itemId: created.itemAId, unitId: pieceA.id, quantity: "1" }],
        },
      });
      expectStatus(samePlace, 400, "transfer to the same location");
      assert.equal(await prisma.stockTransfer.count({ where: { note: `${stamp} same place` } }), 0);

      const adjustment = await call("/api/stock/adjustments", {
        token,
        body: {
          itemId: created.itemAId,
          unitId: pieceA.id,
          adjustmentDate: "2026-05-07",
          adjustmentType: "LOSS",
          quantity: "1",
          locationId: "loc_main",
          note: `${stamp} loss`,
        },
      });
      expectStatus(adjustment, 201, "stock loss");
      created.adjustmentId = String(adjustment.body.id);
      const adjustmentJournal = await postedJournal("ADJUSTMENT", created.adjustmentId);
      assert.equal(roleAmount(adjustmentJournal, "INVENTORY_LOSS", "debit"), "10.00");
      assert.equal(roleAmount(adjustmentJournal, "INVENTORY", "credit"), "10.00");

      const itemAStock = await stockOf(created.itemAId);
      const itemBStock = await stockOf(created.itemBId);
      assert.equal(itemAStock.qty, "37.000000");
      assert.equal(itemAStock.fifoQty, itemAStock.qty);
      assert.equal(itemAStock.fifoCost, "366.00");
      assert.equal(itemBStock.qty, "0.000000");
      assert.equal(itemBStock.fifoQty, "0.000000");
      assert.equal(itemBStock.fifoCost, "0.00");
      const itemALedger = await ledgerBySource(created.itemAId);
      assert.equal(itemALedger.get("OPENING_LINE"), "2.000000");
      assert.equal(itemALedger.get("PURCHASE_LINE"), "48.000000");
      assert.equal(itemALedger.get("SALE_LINE"), "-9.000000");
      assert.equal(itemALedger.get("SALES_RETURN"), "9.000000");
      assert.equal(itemALedger.get("PURCHASE_RETURN"), "-12.000000");
      assert.equal(itemALedger.get("TRANSFER_OUT"), "-6.000000");
      assert.equal(itemALedger.get("TRANSFER_IN"), "6.000000");
      assert.equal(itemALedger.get("STOCK_ADJUSTMENT"), "-1.000000");
      const locations = await prisma.stockLedgerEntry.groupBy({
        by: ["locationId"],
        where: { itemId: created.itemAId },
        _sum: { qtyBase: true },
      });
      const at = (locationId: string) => qty(locations.find((row) => row.locationId === locationId)?._sum.qtyBase);
      assert.equal(at("loc_main"), "31.000000");
      assert.equal(at("loc_wh01"), "6.000000");

      const prohibitedPurchases = await call("/api/cash/expenses", {
        token,
        body: {
          expenseDate: "2026-05-09",
          accountId: purchasesAccount.id,
          moneyAccountId: cashMoney.id,
          amount: "5.00",
          note: `${stamp} purchases account`,
        },
      });
      const prohibitedVariance = await call("/api/cash/expenses", {
        token,
        body: {
          expenseDate: "2026-05-09",
          accountId: varianceAccount.id,
          moneyAccountId: cashMoney.id,
          amount: "5.00",
          note: `${stamp} variance account`,
        },
      });
      const badMoney = await call("/api/cash/expenses", {
        token,
        body: {
          expenseDate: "2026-05-09",
          accountId: expenseAccount.id,
          moneyAccountId: "missing-money-account",
          amount: "5.00",
          note: `${stamp} bad money`,
        },
      });
      const hugeExpense = await call("/api/cash/expenses", {
        token,
        body: {
          expenseDate: "2026-05-09",
          accountId: expenseAccount.id,
          moneyAccountId: cashMoney.id,
          amount: "10000000000000000",
          note: `${stamp} huge`,
        },
      });
      expectStatus(prohibitedPurchases, 400, "expense on 5000");
      expectStatus(prohibitedVariance, 400, "expense on 5300");
      expectStatus(badMoney, 400, "expense with an invalid money account");
      expectStatus(hugeExpense, 400, "expense amount that cannot post");
      assert.equal(await prisma.expenseVoucher.count({ where: { note: { startsWith: stamp } } }), 0);

      const crashDirs = { stagingDir: path.join(root, "staging"), finalDir: path.join(root, "final") };
      await mkdir(crashDirs.stagingDir);
      await mkdir(crashDirs.finalDir);
      const crashRequest = { auth: { sub: admin.id } } as unknown as Request;
      await assert.rejects(() => createExpenseWithReceipts(crashRequest, {
        expenseDate: "2026-05-09",
        accountId: expenseAccount.id,
        moneyAccountId: cashMoney.id,
        amount: "4.00",
        note: `${stamp} crash`,
        receipts: [{ fileName: "crash.jpg", mimeType: "image/jpeg", dataBase64: jpeg.toString("base64") }],
      }, { ...crashDirs, crashAt: "before-commit" }), (error: unknown) => error instanceof ReceiptCrash);
      assert.equal(await prisma.expenseVoucher.count({ where: { note: `${stamp} crash` } }), 0);

      await assert.rejects(() => createExpenseWithReceipts(crashRequest, {
        expenseDate: "2026-05-09",
        accountId: expenseAccount.id,
        moneyAccountId: cashMoney.id,
        amount: "4.25",
        note: `${stamp} recover`,
        receipts: [{ fileName: "recover.jpg", mimeType: "image/jpeg", dataBase64: jpeg.toString("base64") }],
      }, { ...crashDirs, crashAt: "after-commit" }), (error: unknown) => error instanceof ReceiptCrash);
      const pendingExpense = await prisma.expenseVoucher.findFirstOrThrow({
        where: { note: `${stamp} recover` },
        include: { receipts: true },
      });
      created.crashExpenseId = pendingExpense.id;
      assert.equal(pendingExpense.receipts[0]?.status, "PENDING");
      assert.equal(await prisma.journalEntry.count({ where: { sourceType: "EXPENSE", sourceId: pendingExpense.id } }), 1);
      const voucherCount = await prisma.expenseVoucher.count({ where: { id: pendingExpense.id } });
      const firstRecovery = await recoverExpenseReceipt(String(pendingExpense.receipts[0]?.id), admin.id, crashDirs);
      const secondRecovery = await recoverExpenseReceipt(String(pendingExpense.receipts[0]?.id), admin.id, crashDirs);
      assert.equal(firstRecovery.action, "moved");
      assert.equal(secondRecovery.action, "unchanged");
      assert.equal(await prisma.expenseVoucher.count({ where: { id: pendingExpense.id } }), voucherCount);
      assert.equal(await prisma.journalEntry.count({ where: { sourceType: "EXPENSE", sourceId: pendingExpense.id } }), 1);
      const recovered = await prisma.expenseReceipt.findUniqueOrThrow({ where: { id: pendingExpense.receipts[0]?.id } });
      assert.equal(recovered.status, "READY");
      const orphanName = randomUUID();
      await writeFile(path.join(crashDirs.stagingDir, orphanName), jpeg);
      const inspection = await inspectReceiptStorage(crashDirs);
      assert.equal(inspection.orphanStaging.some((row) => row.storedName === orphanName), true);
      assert.equal(await prisma.expenseVoucher.count({ where: { note: `${stamp} recover` } }), 1);

      const cashExpense = await call("/api/cash/expenses", {
        token,
        body: {
          expenseDate: "2026-05-09",
          accountId: expenseAccount.id,
          moneyAccountId: cashMoney.id,
          amount: "7.25",
          note: `${stamp} cash expense`,
          receipts: [{ fileName: "cash.jpg", mimeType: "image/jpeg", dataBase64: jpeg.toString("base64") }],
        },
      });
      const bankExpense = await call("/api/cash/expenses", {
        token,
        body: {
          expenseDate: "2026-05-09",
          accountId: expenseAccount.id,
          moneyAccountId: created.bankAccountId,
          amount: "3.00",
          note: `${stamp} bank expense`,
          receipts: [{ fileName: "bank.jpg", mimeType: "image/jpeg", dataBase64: otherJpeg.toString("base64") }],
        },
      });
      expectStatus(cashExpense, 201, "cash expense");
      expectStatus(bankExpense, 201, "bank expense");
      const cashExpenseRow = await prisma.expenseVoucher.findFirstOrThrow({
        where: { note: `${stamp} cash expense` },
        include: { receipts: true },
      });
      const bankExpenseRow = await prisma.expenseVoucher.findFirstOrThrow({
        where: { note: `${stamp} bank expense` },
        include: { receipts: true },
      });
      created.expenseIds.push(cashExpenseRow.id, bankExpenseRow.id);
      assert.equal(cashExpenseRow.receipts[0]?.status, "READY");
      assert.equal(bankExpenseRow.receipts[0]?.status, "READY");
      const cashExpenseJournal = await postedJournal("EXPENSE", cashExpenseRow.id);
      assert.equal(money(cashExpenseJournal.lines.find((line) => line.accountId === expenseAccount.id)?.debit), "7.25");
      assert.equal(roleAmount(cashExpenseJournal, "CASH", "credit"), "7.25");
      const bankExpenseJournal = await postedJournal("EXPENSE", bankExpenseRow.id);
      assert.equal(money(bankExpenseJournal.lines.find((line) => line.accountId === created.bankGlAccountId)?.credit), "3.00");
      const download = await fetch(`${base}/api/cash/expenses/${cashExpenseRow.id}/receipts/${cashExpenseRow.receipts[0]?.id}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(download.status, 200);
      const downloaded = Buffer.from(await download.arrayBuffer());
      assert.deepEqual(downloaded, jpeg);
      const entryExpense = await call("/api/cash/expenses", {
        token: entryToken,
        body: {
          expenseDate: "2026-05-09",
          accountId: expenseAccount.id,
          moneyAccountId: cashMoney.id,
          amount: "1.00",
          note: `${stamp} entry expense`,
        },
      });
      expectStatus(entryExpense, 403, "entry cannot post an expense");

      const purchasePaid = await prisma.purchasePayment.aggregate({
        where: { id: purchasePayId },
        _sum: { amount: true },
      });
      const salePaid = await prisma.salePayment.aggregate({
        where: { transactionId: created.saleId },
        _sum: { amount: true },
      });
      const cashRefund = await prisma.salesReturn.aggregate({
        where: { id: { in: created.returnIds }, moneyAccountId: cashMoney.id },
        _sum: { refundAmount: true },
      });
      const cashExpenses = await prisma.expenseVoucher.aggregate({
        where: {
          id: { in: [...created.expenseIds, created.crashExpenseId].filter((id): id is string => Boolean(id)) },
          moneyAccountId: cashMoney.id,
        },
        _sum: { amount: true },
      });
      const bankExpenses = await prisma.expenseVoucher.aggregate({
        where: { id: { in: created.expenseIds }, moneyAccountId: created.bankAccountId },
        _sum: { amount: true },
      });
      const expectedCashDelta = new Prisma.Decimal(salePaid._sum.amount ?? 0)
        .sub(cashRefund._sum.refundAmount ?? 0)
        .sub(cashExpenses._sum.amount ?? 0);
      const expectedBankDelta = new Prisma.Decimal(0)
        .sub(purchasePaid._sum.amount ?? 0)
        .sub(bankExpenses._sum.amount ?? 0);
      assert.equal(money(expectedCashDelta), "-11.50");
      assert.equal(money(expectedBankDelta), "-103.00");
      assert.equal(money((await glBalance(cashMoney.accountId)).sub(cashBefore)), money(expectedCashDelta));
      assert.equal(money((await glBalance(created.bankGlAccountId)).sub(bankBefore)), money(expectedBankDelta));

      const keptName = String(cashExpenseRow.receipts[0]?.storedName);
      const removedName = String(bankExpenseRow.receipts[0]?.storedName);
      const removedJournal = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType: "EXPENSE", sourceId: bankExpenseRow.id } },
      });
      const deleted = await call(`/api/cash/expenses/${bankExpenseRow.id}`, { token, method: "DELETE" });
      expectStatus(deleted, 200, "delete one expense");
      created.expenseIds = created.expenseIds.filter((id) => id !== bankExpenseRow.id);
      assert.equal(await prisma.expenseVoucher.count({ where: { id: bankExpenseRow.id } }), 0);
      assert.equal(await prisma.journalEntry.count({ where: { id: removedJournal?.id } }), 0);
      await assert.rejects(() => access(path.join("var", "receipts", removedName)));
      await access(path.join("var", "receipts", keptName));
      assert.equal(await prisma.expenseVoucher.count({ where: { id: cashExpenseRow.id } }), 1);
      assert.equal(await prisma.journalEntry.count({ where: { sourceType: "EXPENSE", sourceId: cashExpenseRow.id } }), 1);

      const layerCount = await prisma.inventoryCostLayer.count();
      const journalsBeforePreview = await journalSignature();
      const unauthenticatedSync = await call("/api/accounting/sync/preview", { method: "POST" });
      const entrySync = await call("/api/accounting/sync/preview", { method: "POST", token: entryToken });
      const entryRecovery = await call("/api/cash/receipt-recovery", { token: entryToken });
      expectStatus(unauthenticatedSync, 401, "unauthenticated sync preview");
      expectStatus(entrySync, 403, "entry sync preview");
      expectStatus(entryRecovery, 403, "entry receipt recovery");
      const preview = await call("/api/accounting/sync/preview", { method: "POST", token });
      expectStatus(preview, 200, "admin sync preview");
      assert.equal(typeof (preview.body.preview as { journalsCreated?: unknown })?.journalsCreated, "number");
      const bareSync = await call("/api/accounting/sync", { token, body: {} });
      expectStatus(bareSync, 400, "sync without confirmation");
      assert.equal(await prisma.inventoryCostLayer.count(), layerCount);
      const journalsAfterPreview = await journalSignature();
      assert.equal(journalsAfterPreview.size, journalsBeforePreview.size);
      for (const [id, signature] of journalsBeforePreview) {
        assert.equal(journalsAfterPreview.get(id), signature, `preview changed journal ${id}`);
      }
      const afterJournals = journalsAfterPreview;
      for (const [id, signature] of beforeJournals) {
        assert.equal(afterJournals.get(id), signature, `ordinary posting changed historical journal ${id}`);
      }
      const afterUnbalanced = await unbalancedJournalIds();
      assert.deepEqual(afterUnbalanced.sort(), beforeUnbalanced.sort());
      for (const id of afterUnbalanced) assert.equal(beforeJournals.has(id), true);
      const duplicates = await prisma.$queryRaw<Array<{ source_type: string; source_id: string; n: number }>>`
        SELECT source_type, source_id, COUNT(*)::int AS n
        FROM journal_entries
        WHERE source_id IS NOT NULL
        GROUP BY source_type, source_id
        HAVING COUNT(*) > 1
      `;
      assert.equal(duplicates.length, 0);
      assert.equal(await prisma.openingStockLine.count({ where: { itemId: created.itemAId } }), 1);
    } finally {
      try {
        const login = await call("/api/auth/login", { body: { email: admin.email, password } });
        if (login.status !== 200) {
          throw new Error(`cleanup login failed: ${login.status} ${JSON.stringify(login.body)}`);
        }
        const token = String(login.body.token);
        const remove = async (pathName: string) => {
          const response = await call(pathName, { token, method: "DELETE" });
          if (response.status !== 200 && response.status !== 204) {
            throw new Error(`cleanup DELETE ${pathName} failed: ${response.status} ${JSON.stringify(response.body)}`);
          }
        };
        for (const id of created.returnIds) await remove(`/api/returns/sales/${id}`);
        for (const id of created.purchaseReturnIds) await remove(`/api/returns/purchases/${id}`);
        if (created.saleId) {
          const salePayments = await prisma.salePayment.findMany({
            where: { transactionId: created.saleId },
            select: { id: true },
          });
          for (const payment of salePayments) await remove(`/api/sales/payments/${payment.id}`);
          await remove(`/api/sales/transactions/${created.saleId}`);
        }
        if (created.transferId) await remove(`/api/inventory/transfers/${created.transferId}`);
        if (created.adjustmentId && created.itemAId) {
          await prisma.$transaction(async (tx) => {
            await removeJournal("ADJUSTMENT", created.adjustmentId!, tx);
            await tx.stockLedgerEntry.deleteMany({ where: { sourceType: "STOCK_ADJUSTMENT", sourceId: created.adjustmentId } });
            await tx.stockAdjustment.delete({ where: { id: created.adjustmentId } });
            await replayItems(tx, [created.itemAId!]);
          });
        }
        if (created.purchaseId) {
          const purchasePayments = await prisma.purchasePayment.findMany({
            where: { transactionId: created.purchaseId },
            select: { id: true },
          });
          for (const payment of purchasePayments) await remove(`/api/purchases/payments/${payment.id}`);
          await remove(`/api/purchases/transactions/${created.purchaseId}`);
        }
        if (created.openingId) await remove(`/api/opening-stock/${created.openingId}`);
        for (const id of created.expenseIds) await remove(`/api/cash/expenses/${id}`);
        if (created.crashExpenseId) {
          await prisma.$transaction(async (tx) => {
            await removeJournal("EXPENSE", created.crashExpenseId!, tx);
            await tx.expenseVoucher.delete({ where: { id: created.crashExpenseId } });
          });
        }
        if (created.itemAId) await remove(`/api/items/${created.itemAId}`);
        if (created.itemBId) await remove(`/api/items/${created.itemBId}`);
        const leftoverItems = await prisma.item.findMany({
          where: { name: { startsWith: stamp } },
          select: { id: true },
        });
        for (const item of leftoverItems) await remove(`/api/items/${item.id}`);
        if (created.supplierId) await remove(`/api/suppliers/${created.supplierId}`);
        if (created.customerId) await remove(`/api/customers/${created.customerId}`);
        if (created.bankAccountId) {
          await prisma.moneyAccount.delete({ where: { id: created.bankAccountId } });
        }
        if (created.bankGlAccountId) {
          await prisma.account.delete({ where: { id: created.bankGlAccountId } });
        }
        await prisma.user.delete({ where: { id: admin.id } });
        await prisma.user.delete({ where: { id: entry.id } });
      } finally {
        await rm(root, { recursive: true, force: true });
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  },
);
