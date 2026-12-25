import { saleVoucherConfig } from "../components/voucher/config";
import { VoucherDetail } from "../components/voucher/VoucherDetail";

export function SaleTransactionDetailPage() {
  return <VoucherDetail config={saleVoucherConfig} />;
}
