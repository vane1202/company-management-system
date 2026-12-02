import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAYMENT_CHANNEL,
  PAYMENT_CHANNEL_OTHER,
  PAYMENT_CHANNEL_PRESETS,
  splitPaymentChannel,
} from "./PaymentChannelField";

describe("PaymentChannelField helpers", () => {
  it("recognizes preset payment channels", () => {
    expect(DEFAULT_PAYMENT_CHANNEL).toBe("银行转账");
    for (const preset of PAYMENT_CHANNEL_PRESETS) {
      expect(splitPaymentChannel(preset)).toEqual({
        selectValue: preset,
        isOther: false,
        customValue: "",
      });
    }
  });

  it("maps explicit other selection to custom mode with empty custom text", () => {
    expect(splitPaymentChannel(PAYMENT_CHANNEL_OTHER)).toEqual({
      selectValue: "其他",
      isOther: true,
      customValue: "",
    });
  });

  it("keeps legacy custom channels backward-compatible under 其他", () => {
    for (const legacy of ["PayPal", "持节", "台币账户", "公司微信收款01"]) {
      expect(splitPaymentChannel(legacy)).toEqual({
        selectValue: "其他",
        isOther: true,
        customValue: legacy,
      });
    }
  });

  it("maps empty value to unselected state", () => {
    expect(splitPaymentChannel("")).toEqual({
      selectValue: "",
      isOther: false,
      customValue: "",
    });
  });
});
