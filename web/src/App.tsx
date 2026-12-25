import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./auth/AuthContext";
import { canViewModule, type ModuleKey } from "./auth/access";
import { isAdminRole } from "./auth/roles";
import { AppLayout } from "./layout/AppLayout";
import { AccountingLayout } from "./layout/AccountingLayout";
import { LoginPage } from "./pages/LoginPage";
import { SuppliersPage } from "./pages/SuppliersPage";
import { CustomersPage } from "./pages/CustomersPage";
import { ItemsPage } from "./pages/ItemsPage";
import { PurchasesEntryPage } from "./pages/PurchasesEntryPage";
import { CompanyPurchaseInvoiceT3Page } from "./pages/CompanyPurchaseInvoiceT3Page";
import { TransactionsPage } from "./pages/TransactionsPage";
import { TransactionDetailPage } from "./pages/TransactionDetailPage";
import { SalesEntryPage } from "./pages/SalesEntryPage";
import { CustomerSaleInvoiceT1Page } from "./pages/CustomerSaleInvoiceT1Page";
import { SaleTransactionsPage } from "./pages/SaleTransactionsPage";
import { SaleTransactionDetailPage } from "./pages/SaleTransactionDetailPage";
import { StockPage } from "./pages/StockPage";
import { OpeningStockPage } from "./pages/OpeningStockPage";
import { CashPage } from "./pages/CashPage";
import { ReturnsPage } from "./pages/ReturnsPage";
import { InventoryPage } from "./pages/InventoryPage";
import { ReportsPage } from "./pages/ReportsPage";
import { BackupPage } from "./pages/BackupPage";
import { UsersPage } from "./pages/UsersPage";
import { PrintLayoutPage } from "./pages/PrintLayoutPage";
import { AuditPage } from "./pages/AuditPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AccountsPage } from "./pages/accounting/AccountsPage";
import { JournalPage } from "./pages/accounting/JournalPage";
import { LedgerPage } from "./pages/accounting/LedgerPage";
import { BalanceSheetPage, ProfitLossPage, TrialBalancePage } from "./pages/accounting/StatementsPage";
import { HomePage } from "./pages/HomePage";
import { SettleDesk } from "./pages/SettleDesk";
import { PaymentLogPage } from "./pages/PaymentLogPage";
import { LoansPage } from "./pages/LoansPage";

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="main">
        <p className="muted">လုပ်ဆောင်နေပါတယ်…</p>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RedirectKeepSearch({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={{ pathname: to, search }} replace />;
}

function ModuleOnly({ module, children }: { module: ModuleKey; children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="main"><p className="muted">လုပ်ဆောင်နေပါတယ်…</p></div>;
  if (!user) return <Navigate to="/login" replace />;
  if (!canViewModule(user.role, user.permissions, module)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function AnyModule({ modules, children }: { modules: ModuleKey[]; children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="main"><p className="muted">လုပ်ဆောင်နေပါတယ်…</p></div>;
  if (!user) return <Navigate to="/login" replace />;
  if (!modules.some((module) => canViewModule(user.role, user.permissions, module))) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

function AdminOnly({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="main">
        <p className="muted">လုပ်ဆောင်နေပါတယ်…</p>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!isAdminRole(user.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <Protected>
            <AppLayout />
          </Protected>
        }
      >
        <Route index element={<HomePage />} />
        <Route path="users" element={<AdminOnly><UsersPage /></AdminOnly>} />
        <Route path="masters/suppliers" element={<ModuleOnly module="suppliers"><SuppliersPage /></ModuleOnly>} />
        <Route path="masters/buyers" element={<Navigate to="/users" replace />} />
        <Route path="masters/customers" element={<ModuleOnly module="customers"><CustomersPage /></ModuleOnly>} />
        <Route path="masters/items" element={<ModuleOnly module="items"><ItemsPage /></ModuleOnly>} />
        <Route path="purchases/entry" element={<ModuleOnly module="purchases"><PurchasesEntryPage /></ModuleOnly>} />
        <Route
          path="purchases/company-invoice-t2"
          element={<RedirectKeepSearch to="/purchases/company-invoice-t3" />}
        />
        <Route path="purchases/company-invoice-t3" element={<ModuleOnly module="purchases"><CompanyPurchaseInvoiceT3Page /></ModuleOnly>} />
        <Route path="purchases/loans" element={<ModuleOnly module="purchases"><LoansPage partyType="SUPPLIER" /></ModuleOnly>} />
        <Route path="settle/payable" element={<ModuleOnly module="purchases"><SettleDesk kind="payable" /></ModuleOnly>} />
        <Route path="settle/payable/:partyId" element={<ModuleOnly module="purchases"><SettleDesk kind="payable" /></ModuleOnly>} />
        <Route path="settle/receivable" element={<ModuleOnly module="sales"><SettleDesk kind="receivable" /></ModuleOnly>} />
        <Route path="settle/receivable/:partyId" element={<ModuleOnly module="sales"><SettleDesk kind="receivable" /></ModuleOnly>} />
        <Route path="payments/received" element={<ModuleOnly module="sales"><PaymentLogPage kind="sale" /></ModuleOnly>} />
        <Route path="payments/paid" element={<ModuleOnly module="purchases"><PaymentLogPage kind="purchase" /></ModuleOnly>} />
        <Route path="purchases/transactions" element={<ModuleOnly module="purchases"><TransactionsPage /></ModuleOnly>} />
        <Route path="purchases/transactions/:id" element={<ModuleOnly module="purchases"><TransactionDetailPage /></ModuleOnly>} />
        <Route path="sales/entry" element={<ModuleOnly module="sales"><SalesEntryPage /></ModuleOnly>} />
        <Route path="sales/customer-invoice-t1" element={<ModuleOnly module="sales"><CustomerSaleInvoiceT1Page /></ModuleOnly>} />
        <Route path="sales/loans" element={<ModuleOnly module="sales"><LoansPage partyType="CUSTOMER" /></ModuleOnly>} />
        <Route
          path="sales/customer-invoice-t2"
          element={<RedirectKeepSearch to="/sales/customer-invoice-t1" />}
        />
        <Route path="sales/transactions" element={<ModuleOnly module="sales"><SaleTransactionsPage /></ModuleOnly>} />
        <Route path="sales/transactions/:id" element={<ModuleOnly module="sales"><SaleTransactionDetailPage /></ModuleOnly>} />
        <Route
          path="sales/print-layout"
          element={
            <AdminOnly>
              <PrintLayoutPage />
            </AdminOnly>
          }
        />
        <Route path="inventory" element={<ModuleOnly module="inventory"><InventoryPage /></ModuleOnly>} />
        <Route path="stock" element={<ModuleOnly module="stock"><StockPage /></ModuleOnly>} />
        <Route path="stock/opening" element={<ModuleOnly module="stock"><OpeningStockPage /></ModuleOnly>} />
        <Route path="returns" element={<AnyModule modules={["sales", "purchases"]}><ReturnsPage /></AnyModule>} />
        <Route path="cash" element={<AdminOnly><CashPage /></AdminOnly>} />
        <Route
          path="accounting"
          element={
            <AdminOnly>
              <AccountingLayout />
            </AdminOnly>
          }
        >
          <Route index element={<Navigate to="accounts" replace />} />
          <Route path="accounts" element={<AccountsPage />} />
          <Route path="journal" element={<JournalPage />} />
          <Route path="ledger" element={<LedgerPage />} />
          <Route path="trial-balance" element={<TrialBalancePage />} />
          <Route path="profit-loss" element={<ProfitLossPage />} />
          <Route path="balance-sheet" element={<BalanceSheetPage />} />
        </Route>
        <Route path="reports" element={<ModuleOnly module="reports"><ReportsPage /></ModuleOnly>} />
        <Route
          path="audit"
          element={
            <AdminOnly>
              <AuditPage />
            </AdminOnly>
          }
        />
        <Route
          path="backup"
          element={
            <AdminOnly>
              <BackupPage />
            </AdminOnly>
          }
        />
        <Route path="settings" element={<AdminOnly><SettingsPage /></AdminOnly>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
