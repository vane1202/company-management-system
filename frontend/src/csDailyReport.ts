export type FanReportRow = {
  customer: string;
  source: string;
  progress: string;
  invalid?: string;
  need?: string;
  tier?: string;
};

type ReportAmount = { label: string; minor: number };
export type DealReportRow = {
  orderRef: string;
  persona: string;
  operator: string;
  customer: string;
  sale: number;
  fee: number;
  materialCost: number | null;
  currency: string;
  paid: number;
  depositCredit?: number;
  paymentUnknown?: boolean;
  balance: number;
  payments: { channel: string; date: string; currency?: string; amount?: number }[];
  channel: string;
  note?: string;
  shippedOn?: string | null;
  items?: string[];
  costs?: ReportAmount[];
  charges?: ReportAmount[];
};

const amountFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const value = (text = "") => text.replace(/\s+/g, " ").trim();
const shortDate = (date: string) => date.slice(2, 10).replaceAll("-", ".");
const money = (minor: number, currency = "CNY") => amountFormat.format(minor / 100) + (currency === "CNY" ? "元" : " " + currency);
export const toMinor = (amount: string | null | undefined) => Math.round(Number(amount || 0) * 100);

export function reportIdentity(name: string, platform?: string | null, account?: string | null) {
  const channel = platform === "whatsapp" ? "WhatsApp" : platform === "messenger" ? "Messenger" : "";
  const tail = account?.trim().slice(-4);
  const details = [channel, tail ? "尾号" + tail : ""].filter(Boolean).join("·");
  return value(name) + (details ? "（" + details + "）" : "");
}

export function fanProgress(contact?: string | null, qualified?: string | null, loss?: string) {
  if (loss) return "已流失（" + value(loss) + "）";
  if (qualified) return "已明确需求";
  if (contact === "replied") return "已回复";
  if (contact === "read_no_reply") return "已读未回";
  return "待沟通";
}

export function formatFanReport(date: string, operator: string, rows: FanReportRow[], checkedIn: boolean) {
  const invalidCount = rows.filter(row => row.invalid).length;
  const summary = rows.length ? "新增 " + rows.length + " 人（有效 " + (rows.length - invalidCount) + " · 无效 " + invalidCount + "）"
    : checkedIn ? "今日零进粉（已打卡确认）" : "新增 0 人（未打卡）";
  return [["【加粉日报】" + shortDate(date), "客服：" + operator, "汇总：" + summary].join("\n"),
    ...rows.map((row, index) => [
      (index + 1) + ".日期：" + shortDate(date),
      "客户：" + value(row.customer),
      "来源：" + (value(row.source) || "待补"),
      row.invalid ? "状态：无效粉（" + value(row.invalid) + "）" : "进度：" + row.progress,
      value(row.need) && "需求：" + value(row.need),
      value(row.tier) && "档位：" + value(row.tier)
    ].filter(Boolean).join("\n"))].join("\n\n");
}

type DealReportAdjustment = { kind: "transfer" | "revoke"; orderRef: string; amountCny: string; transferredAmount: string; currency: string };

export function formatDealReport(date: string, rows: DealReportRow[], includeCosts: boolean, adjustments: readonly DealReportAdjustment[] = []) {
  const body = rows.map((row, index) => {
    const paid = money(row.paid, row.currency), balance = money(row.balance, row.currency);
    const receipt = row.paid <= 0 ? "待付款（约定币种 " + row.currency + "）"
      : row.balance > 0 ? "已付" + paid + "（待补" + balance + "）" : paid;
    const channels = [...new Set(row.payments.map(payment => value(payment.channel)).filter(Boolean))];
    const dates = [...new Set(row.payments.map(payment => payment.date).filter(Boolean))].sort().map(shortDate);
    const mixedCurrency = row.payments.some(payment => payment.currency && payment.currency !== row.currency);
    const costs = row.costs ?? [], charges = row.charges ?? [];
    const costTotal = (row.materialCost ?? 0) + costs.reduce((total, cost) => total + cost.minor, 0);
    return [
      (index + 1) + ".日期：" + shortDate(date),
      "人设：" + (value(row.persona) || "无"),
      "客服：" + value(row.operator),
      "客户：" + (value(row.customer) || "待补"),
      "单号：" + row.orderRef,
      ...(row.items?.length ? ["商品：" + row.items.map(value).join("；")] : []),
      "卖价：" + (row.fee > 0 ? money(row.sale).replace(/元$/, "") + "+" + money(row.fee) : money(row.sale)),
      "本价：" + (row.materialCost === null ? "待补" : money(row.materialCost)),
      "实收：" + (row.paymentUnknown ? "历史订单收款待核对" : row.depositCredit ? paid : receipt),
      row.depositCredit && "定金转入抵扣：" + money(row.depositCredit, row.currency) + "（待付" + balance + "）",
      mixedCurrency && "原币收款：" + row.payments.flatMap(payment => payment.amount === undefined ? [] : [money(payment.amount, payment.currency)]).join("、"),
      channels.length && "付款方式：" + channels.join("、"),
      dates.length && "付款日期：" + dates.join("、"),
      "备注：" + [row.channel, value(row.note)].filter(Boolean).join(" · "),
      "发货日期：" + (row.shippedOn ? row.shippedOn.slice(5, 10).replace("-", ".") : "未发货"),
      ...(includeCosts ? [
        ...charges.map(charge => "售后收费·" + value(charge.label) + "：" + money(charge.minor, row.currency)),
        ...costs.map(cost => value(cost.label) + "：" + money(cost.minor)),
        (costs.length || charges.length || row.materialCost !== null) && "成本合计：" + money(costTotal)
      ] : [])
    ].filter(Boolean).join("\n");
  });
  const details = adjustments.map(entry => `${entry.orderRef} ${entry.kind === "transfer" ? "取消冲抵" : "撤销转单补回"} ${money(toMinor(entry.amountCny))} · ${entry.kind === "transfer" ? "定金转单" : "冲回抵扣"} ${money(toMinor(entry.transferredAmount), entry.currency)}`);
  if (!body.length) body.push("【开单日报】" + shortDate(date) + "\n汇总：当日无有效开单");
  if (details.length) body.push(["【定金转单业绩调整】", ...details].join("\n"));
  return body.join("\n\n");
}
