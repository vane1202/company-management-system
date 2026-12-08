import { HttpError } from "../types.js";
import { centsToMoney, moneyToCents, parseMoney } from "./money.js";

export interface TransferOrderSnapshot {
  id: string;
  customerId: string | null;
  currency: string;
  cancelled: boolean;
  refunded: boolean;
  shipped: boolean;
  transferred: boolean;
  originalDue: string;
  originalPaid: string;
}

export interface TransferReceiptSnapshot {
  id: string;
  purpose: string;
  currency: string;
  creditAmount: string;
  status: "pending" | "confirmed" | "rejected";
  voided: boolean;
  internalCredit: boolean;
  consumed: boolean;
}

const deny = (message: string): never => { throw new HttpError(409, message); };

export function transferableDeposit(source: TransferOrderSnapshot, receipts: readonly TransferReceiptSnapshot[]) {
  if (!source.customerId) deny("原订单尚未关联客户档案");
  if (source.cancelled || source.refunded || source.transferred) deny("原订单已取消、退款或转出，不能重复转单");
  if (source.shipped) deny("原订单已发货，请交财务处理");
  const effective = receipts.filter(receipt => !receipt.voided);
  if (effective.some(receipt => receipt.status !== "confirmed")) deny("原订单存在未核清款项，请先完成财务核账");
  if (effective.some(receipt => receipt.purpose !== "deposit" || receipt.internalCredit || receipt.consumed)) deny("原订单存在尾款、非定金或已抵扣款项，请交财务处理");
  if (moneyToCents(source.originalPaid) >= moneyToCents(source.originalDue)) deny("原订单已结清，请交财务处理");
  if (effective.some(receipt => receipt.currency !== source.currency)) deny("原定金存在跨币种收款，请交财务处理");
  const total = effective.reduce((sum, receipt) => sum + moneyToCents(parseMoney(receipt.creditAmount)), 0n);
  if (total <= 0n) deny("没有可转出的已核账有效定金");
  if (total !== moneyToCents(source.originalPaid)) deny("原定金可转余额与订单已付不一致，请交财务核对");
  return { total, receiptIds: effective.map(receipt => receipt.id) };
}

export function planDepositTransfer(source: TransferOrderSnapshot, target: TransferOrderSnapshot, receipts: readonly TransferReceiptSnapshot[]) {
  if (source.id === target.id) deny("不能转入原订单自身");
  if (!source.customerId || source.customerId !== target.customerId) deny("仅支持同一客户档案内转单");
  if (source.currency !== target.currency) deny("约定币种不同，请交财务处理换汇");
  if (target.cancelled || target.refunded) deny("目标订单已取消或退款");
  const { total, receiptIds } = transferableDeposit(source, receipts);
  const remaining = moneyToCents(target.originalDue) - moneyToCents(target.originalPaid);
  if (total > remaining) deny("目标原开单尾款不足抵扣，涉及差额请交财务处理");
  return { amount: centsToMoney(total), targetBalance: centsToMoney(remaining - total), receiptIds };
}

export function assertDepositTransferReversible(changes: { subsequentPayment: boolean; shipment: boolean; settlement: boolean; subsequentTransfer: boolean }) {
  if (Object.values(changes).some(Boolean)) throw new HttpError(409, "转单后已有收款、发货、结算或再次转单，无法安全恢复，请交财务处理");
}
