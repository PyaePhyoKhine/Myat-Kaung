import "dotenv/config";
import express from "express";
import cors from "cors";
import authRoutes from "./routes/auth.js";
import userRoutes from "./routes/users.js";
import supplierRoutes from "./routes/suppliers.js";
import buyerRoutes from "./routes/buyers.js";
import customerRoutes from "./routes/customers.js";
import itemRoutes from "./routes/items.js";
import purchaseRoutes from "./routes/purchases.js";
import saleRoutes from "./routes/sales.js";
import stockRoutes from "./routes/stock.js";
import reportRoutes from "./routes/reports.js";
import auditRoutes from "./routes/audit.js";
import printLayoutRoutes from "./routes/printLayout.js";
import inventoryRoutes from "./routes/inventory.js";
import accountingRoutes from "./routes/accounting.js";
import homeRoutes from "./routes/home.js";
import openingStockRoutes from "./routes/openingStock.js";
import backupRoutes from "./routes/backup.js";
import shopSettingRoutes from "./routes/shopSettings.js";
import returnRoutes from "./routes/returns.js";
import cashRoutes from "./routes/cash.js";
import loanRoutes from "./routes/loans.js";
import { ensureInventoryLocations } from "./lib/inventory.js";
import { accountingSync } from "./lib/accounting.js";
import { globalErrorHandler } from "./lib/http.js";
import { restoreState } from "./lib/backup.js";
import { rememberEntryDate } from "./lib/rememberDate.js";
import { idempotency } from "./lib/idempotency.js";
import { RequestError } from "./lib/http.js";

process.on("unhandledRejection", (reason) => {
  console.error(reason);
});

function assertJwtSecret(): void {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32 || secret.includes("change-me")) {
    throw new Error("JWT_SECRET must be set, at least 32 characters, and must not contain \"change-me\"");
  }
}

assertJwtSecret();

const app = express();
const port = Number(process.env.PORT) || 4000;

app.set("trust proxy", Number(process.env.TRUST_PROXY ?? 0));

const isProduction = process.env.NODE_ENV === "production";
const webOrigin = process.env.WEB_ORIGIN?.split(",").map((value) => value.trim()).filter(Boolean);
if (!isProduction) {
  app.use(
    cors({
      origin: webOrigin?.length ? webOrigin : true,
      credentials: true,
    }),
  );
} else if (webOrigin?.length) {
  app.use(
    cors({
      origin: webOrigin,
      credentials: true,
    }),
  );
}

app.use(express.json({ limit: "2mb" }));

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    accountingSync: accountingSync.status,
    accountingError: accountingSync.error,
  });
});

app.get("/ready", (_req, res) => {
  if (accountingSync.status === "ready") return res.json({ ok: true, accountingSync });
  return res.status(503).json({
    ok: false,
    accountingSync,
    hint: "စာရင်းဂျာနယ် ညှိနေဆဲ သို့မဟုတ် မအောင်မြင်ပါ။ ဆာဗာ log ကို ကြည့်ပါ။",
  });
});

app.use((req, res, next) => {
  if (!req.path.startsWith("/api")) return next();
  if (accountingSync.status === "ready") return next();
  const error =
    accountingSync.status === "failed"
      ? "စာရင်းဂျာနယ် ညှိမရပါ။ ဆာဗာ log နှင့် /ready ကို စစ်ပါ။"
      : "စာရင်းဂျာနယ် ညှိနေပါသည်။ ခဏနေမှ ပြန်ဝင်ပါ။";
  return res.status(503).json({ error, accountingSync });
});

app.use((req, res, next) => {
  if (!restoreState.running || !req.path.startsWith("/api")) return next();
  return res.status(503).json({ error: "Database restore လုပ်နေပါသည်။ ခဏနေမှ ပြန်လုပ်ပါ။" });
});

app.use(idempotency);
app.use(rememberEntryDate);

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/suppliers", supplierRoutes);
app.use("/api/buyers", buyerRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/items", itemRoutes);
app.use("/api/purchases", purchaseRoutes);
app.use("/api/sales", saleRoutes);
app.use("/api/stock", stockRoutes);
app.use("/api/inventory", inventoryRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/print-layout", printLayoutRoutes);
app.use("/api/accounting", accountingRoutes);
app.use("/api/home", homeRoutes);
app.use("/api/opening-stock", openingStockRoutes);
app.use("/api/backup", backupRoutes);
app.use("/api/shop-settings", shopSettingRoutes);
app.use("/api/returns", returnRoutes);
app.use("/api/cash", cashRoutes);
app.use("/api/loans", loanRoutes);

app.use((_req, _res, next) => next(new RequestError(404, "Not found")));
app.use(globalErrorHandler);

ensureInventoryLocations()
  .then(() => {
    accountingSync.status = "ready";
    accountingSync.error = null;
    accountingSync.finishedAt = new Date().toISOString();
    app.listen(port, () => {
      console.log(`myat-kaung API http://localhost:${port}`);
    });
  })
  .catch((err) => {
    console.error(err);
    accountingSync.status = "failed";
    accountingSync.error = err instanceof Error ? err.message : String(err);
    accountingSync.finishedAt = new Date().toISOString();
    process.exit(1);
  });
