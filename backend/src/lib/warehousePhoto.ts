export type WarehouseCardAttachmentRow = {
  id: string;
  orderId: string;
  itemId: string | null;
};

/**
 * Resolves the card attachment id for a warehouse queue item using 3-tier priority:
 * 1) item-specific attachment (`row.itemId === itemId`)
 * 2) order-level attachment (`row.itemId === null`)
 * 3) order fallback photo (earliest attachment on the order when rows are sorted newest-first)
 *
 * Expects `attachments` to be ordered newest-first (`ORDER BY created_at DESC, id DESC`).
 */
export function resolveWarehouseCardPhotoId(
  attachments: readonly WarehouseCardAttachmentRow[],
  orderId: string,
  itemId?: string | null
): string | null {
  const scoped = attachments.filter((row) => row.orderId === orderId);
  if (!scoped.length) return null;
  if (itemId) {
    const exact = scoped.find((row) => row.itemId === itemId);
    if (exact) return exact.id;
  }
  const orderLevel = scoped.find((row) => !row.itemId);
  if (orderLevel) return orderLevel.id;
  return scoped[scoped.length - 1]?.id ?? null;
}
