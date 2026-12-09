import { describe, expect, it } from "vitest";
import {
  dealPhotoCopy,
  isPrivateChannelOrder,
  orderDetailPhotoCopy,
  prioritizeOrderCardPhotos,
  resolveItemCardPhoto,
} from "./orderPhotoModel";

describe("orderPhotoModel", () => {
  it("identifies private orders by channel or ST- orderRef prefix", () => {
    expect(isPrivateChannelOrder("private", "ZBJ-20261209-001")).toBe(true);
    expect(isPrivateChannelOrder("客服私推", "ORD-001")).toBe(true);
    expect(isPrivateChannelOrder("私推", "")).toBe(true);
    expect(isPrivateChannelOrder("live", "ST-20261209-001")).toBe(true);
    expect(isPrivateChannelOrder(undefined, " st-100 ")).toBe(true);
    expect(isPrivateChannelOrder("live", "ZBJ-20261209-001")).toBe(false);
    expect(isPrivateChannelOrder(undefined, "DEMO-A-001")).toBe(false);
  });

  it("returns exact channel-aware copy for deal creation and editing", () => {
    expect(dealPhotoCopy("live", false)).toMatchObject({
      title: "开单卡截图（必填）",
      hint: "多件商品上传 1 张合并开单卡拼图即可",
      missingError: "请上传开单卡截图",
    });
    expect(dealPhotoCopy("private", false)).toMatchObject({
      title: "商品图片（必填）",
      hint: "私推单无开单卡，上传 1 张商品实拍图或合照即可",
      missingError: "请上传商品图片",
    });
    expect(dealPhotoCopy("live", true).title).toBe("开单卡截图（可查看 / 替换）");
    expect(dealPhotoCopy("private", true).title).toBe("商品图片（可查看 / 替换）");
  });

  it("returns channel-aware titles for order detail and warehouse check drawer", () => {
    expect(orderDetailPhotoCopy("live", "ZBJ-20261209-001")).toEqual({
      isPrivate: false,
      sectionTitle: "开单卡明细与原图",
      photoLabel: "开单卡原图",
    });
    expect(orderDetailPhotoCopy("private", "ST-20261209-001")).toEqual({
      isPrivate: true,
      sectionTitle: "商品明细与原图",
      photoLabel: "商品图片",
    });
    expect(orderDetailPhotoCopy(undefined, "ST-20261209-002")).toEqual({
      isPrivate: true,
      sectionTitle: "商品明细与原图",
      photoLabel: "商品图片",
    });
  });

  it("falls back to order-level or first attachment for multi-item orders and legacy orders", () => {
    expect(resolveItemCardPhoto([], "item-1")).toBeNull();

    const legacyItemOnly = [{ id: "att-1", itemId: "item-1" }];
    expect(resolveItemCardPhoto(legacyItemOnly, "item-1")?.id).toBe("att-1");
    expect(resolveItemCardPhoto(legacyItemOnly, "item-2")?.id).toBe("att-1");

    const orderLevelOnly = [{ id: "att-order", item_id: null }];
    expect(resolveItemCardPhoto(orderLevelOnly, "item-1")?.id).toBe("att-order");
    expect(resolveItemCardPhoto(orderLevelOnly, "item-2")?.id).toBe("att-order");

    const mixed = [
      { id: "att-order", itemId: null },
      { id: "att-item-2", itemId: "item-2" },
    ];
    expect(resolveItemCardPhoto(mixed, "item-2")?.id).toBe("att-item-2");
    expect(resolveItemCardPhoto(mixed, "item-1")?.id).toBe("att-order");
  });

  it("prioritizes matching item photo, then order-level photo, while preserving all photos", () => {
    const attachments = [
      { id: "other-1", itemId: "item-1" },
      { id: "order-1", itemId: null },
      { id: "match-2", itemId: "item-2" },
      { id: "order-2", itemId: null },
    ];
    expect(prioritizeOrderCardPhotos(attachments, "item-2").map((x) => x.id)).toEqual([
      "match-2",
      "order-1",
      "order-2",
      "other-1",
    ]);
    expect(prioritizeOrderCardPhotos(attachments, null).map((x) => x.id)).toEqual([
      "order-1",
      "order-2",
      "other-1",
      "match-2",
    ]);
  });
});
