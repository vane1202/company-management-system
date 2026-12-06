import { describe, expect, it, vi } from "vitest";
import { openNativeDatePicker } from "./datePicker";

describe("native date picker compatibility", () => {
  it("opens the supported picker with its input as the receiver", () => {
    const input = { showPicker: vi.fn(function (this: unknown) { expect(this).toBe(input); }) };
    openNativeDatePicker(input);
    expect(input.showPicker).toHaveBeenCalledOnce();
  });
  it("leaves native editing usable in browsers without showPicker", () => {
    expect(() => openNativeDatePicker({})).not.toThrow();
  });
  it("does not break the form if an embedded browser blocks the picker", () => {
    expect(() => openNativeDatePicker({ showPicker() { throw new DOMException("Blocked", "SecurityError"); } })).not.toThrow();
  });
});
