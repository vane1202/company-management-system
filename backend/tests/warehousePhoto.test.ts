import { describe, expect, it } from "vitest";
import { resolveWarehouseCardPhotoId, type WarehouseCardAttachmentRow } from "../src/lib/warehousePhoto.js";

describe("resolveWarehouseCardPhotoId", () => {
  it("prioritizes item-specific photo over order-level and falls back across multi-item legacy orders", () => {
    const rowsNewestFirst: WarehouseCardAttachmentRow[] = [
      { id: "att-item1", orderId: "ord-legacy", itemId: "item-1" },
    ];
    expect(resolveWarehouseCardPhotoId(rowsNewestFirst, "ord-legacy", "item-1")).toBe("att-item1");
    expect(resolveWarehouseCardPhotoId(rowsNewestFirst, "ord-legacy", "item-2")).toBe("att-item1");
    expect(resolveWarehouseCardPhotoId(rowsNewestFirst, "ord-other", "item-1")).toBeNull();
  });

  it("uses order-level attachment for all items in a one-photo-per-order record", () => {
    const rowsNewestFirst: WarehouseCardAttachmentRow[] = [
      { id: "att-new", orderId: "ord-1", itemId: null },
      { id: "att-old", orderId: "ord-1", itemId: null },
    ];
    expect(resolveWarehouseCardPhotoId(rowsNewestFirst, "ord-1", "item-a")).toBe("att-new");
    expect(resolveWarehouseCardPhotoId(rowsNewestFirst, "ord-1", "item-b")).toBe("att-new");
    expect(resolveWarehouseCardPhotoId(rowsNewestFirst, "ord-1", "item-c")).toBe("att-new");
  });

  it("picks matching item photo first, else order-level photo, else earliest order attachment", () => {
    const mixed: WarehouseCardAttachmentRow[] = [
      { id: "att-item2-new", orderId: "ord-mix", itemId: "item-2" },
      { id: "att-item1-first", orderId: "ord-mix", itemId: "item-1" },
    ];
    expect(resolveWarehouseCardPhotoId(mixed, "ord-mix", "item-2")).toBe("att-item2-new");
    expect(resolveWarehouseCardPhotoId(mixed, "ord-mix", "item-1")).toBe("att-item1-first");
    // Item 3 has no own photo and no itemId=null photo -> falls back to first order attachment.
    expect(resolveWarehouseCardPhotoId(mixed, "ord-mix", "item-3")).toBe("att-item1-first");
  });

  it("returns null when an order has no card attachments", () => {
    expect(resolveWarehouseCardPhotoId([], "ord-empty", "item-1")).toBeNull();
  });
});
