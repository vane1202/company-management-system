export type DealChannel = "live" | "private";

export type DealPhotoCopy = {
  title: string;
  hint: string;
  missingError: string;
  formatError: string;
  readError: string;
  shortName: string;
  inputLabel: string;
  lightboxTitle: string;
};

export type OrderDetailPhotoCopy = {
  isPrivate: boolean;
  sectionTitle: string;
  photoLabel: string;
};

/** Determines whether an order or channel represents a CS private-push order. */
export function isPrivateChannelOrder(channel?: string | null, orderRef?: string | null): boolean {
  const normalizedChannel = typeof channel === "string" ? channel.trim().toLowerCase() : "";
  if (normalizedChannel === "private" || normalizedChannel === "私推" || normalizedChannel === "客服私推") {
    return true;
  }
  const normalizedRef = typeof orderRef === "string" ? orderRef.trim().toUpperCase() : "";
  return normalizedRef.startsWith("ST-");
}

/** Returns channel-specific copy for the order-level image upload card in deal creation/editing. */
export function dealPhotoCopy(channel: DealChannel, isEditing = false): DealPhotoCopy {
  if (channel === "private") {
    return {
      title: isEditing ? "商品图片（可查看 / 替换）" : "商品图片（必填）",
      hint: "私推单无开单卡，上传 1 张商品实拍图或合照即可",
      missingError: "请上传商品图片",
      formatError: "商品图片请使用 JPEG、PNG 或 WebP，单张不超过 8MB。",
      readError: "无法读取商品图片，请重新选择可打开的图片。",
      shortName: "商品图片",
      inputLabel: "商品图片",
      lightboxTitle: "商品图片",
    };
  }
  return {
    title: isEditing ? "开单卡截图（可查看 / 替换）" : "开单卡截图（必填）",
    hint: "多件商品上传 1 张合并开单卡拼图即可",
    missingError: "请上传开单卡截图",
    formatError: "开单卡截图请使用 JPEG、PNG 或 WebP，单张不超过 8MB。",
    readError: "无法读取开单卡截图，请重新选择可打开的图片。",
    shortName: "开单卡截图",
    inputLabel: "开单卡截图",
    lightboxTitle: "开单卡截图",
  };
}

/** Returns channel-specific section heading and image label for order detail & warehouse drawer. */
export function orderDetailPhotoCopy(channel?: string | null, orderRef?: string | null): OrderDetailPhotoCopy {
  const isPrivate = isPrivateChannelOrder(channel, orderRef);
  return {
    isPrivate,
    sectionTitle: isPrivate ? "商品明细与原图" : "开单卡明细与原图",
    photoLabel: isPrivate ? "商品图片" : "开单卡原图",
  };
}

/**
 * Resolves the primary thumbnail attachment for a specific order item:
 * 1) item-specific attachment; 2) order-level attachment (`itemId === null`); 3) first order attachment.
 */
export function resolveItemCardPhoto<T extends { itemId?: string | null; item_id?: string | null }>(
  attachments: readonly T[],
  itemId?: string | null
): T | null {
  if (!attachments.length) return null;
  const itemKey = itemId || "";
  if (itemKey) {
    const exact = attachments.find((row) => (row.itemId ?? row.item_id ?? "") === itemKey);
    if (exact) return exact;
  }
  const orderLevel = attachments.find((row) => !(row.itemId ?? row.item_id));
  if (orderLevel) return orderLevel;
  return attachments[0] ?? null;
}

/**
 * Sorts an order's card attachments without dropping any item:
 * tier 0: matching `itemId`; tier 1: order-level (`null`); tier 2: other items.
 */
export function prioritizeOrderCardPhotos<T extends { itemId?: string | null; item_id?: string | null }>(
  attachments: readonly T[],
  itemId?: string | null
): T[] {
  const itemKey = itemId || "";
  const tierOf = (row: T) => {
    const attached = row.itemId ?? row.item_id ?? "";
    if (itemKey && attached === itemKey) return 0;
    if (!attached) return 1;
    return 2;
  };
  return attachments
    .map((row, index) => ({ row, index, tier: tierOf(row) }))
    .sort((a, b) => a.tier - b.tier || a.index - b.index)
    .map((entry) => entry.row);
}
