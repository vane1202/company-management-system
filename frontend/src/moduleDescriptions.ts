export const MODULE_DESCRIPTIONS: Record<string, string> = {
  fans: "客服每日加粉与有效线索填报，含渠道分布及沟通进度记录。",
  ops: "运营每日广告消耗、咨询量、点击率与账户余额快照填报。",
  editor: "拍剪师每日拍摄、剪辑、交付运营与成片库存快照填报。",
  orders: "直播间与私推开单登记、客户收款、发货及售后费用归集。",
};

export function moduleDescription(key: string): string {
  return MODULE_DESCRIPTIONS[key] ?? "控制此业务模块的填报入口与数据写入。";
}
