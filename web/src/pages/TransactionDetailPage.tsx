import { purchaseVoucherConfig } from "../components/voucher/config";
import { VoucherDetail } from "../components/voucher/VoucherDetail";

export function TransactionDetailPage() {
  return <VoucherDetail config={purchaseVoucherConfig} />;
}
