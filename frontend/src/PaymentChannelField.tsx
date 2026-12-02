import { useEffect, useId, useRef, useState } from "react";

export const PAYMENT_CHANNEL_PRESETS = ["银行转账", "支付宝", "微信"] as const;
export const PAYMENT_CHANNEL_OTHER = "其他" as const;
export const DEFAULT_PAYMENT_CHANNEL = "银行转账";

export function splitPaymentChannel(value: string): {
  selectValue: string;
  isOther: boolean;
  customValue: string;
} {
  if ((PAYMENT_CHANNEL_PRESETS as readonly string[]).includes(value)) {
    return { selectValue: value, isOther: false, customValue: "" };
  }
  if (value === PAYMENT_CHANNEL_OTHER) {
    return { selectValue: PAYMENT_CHANNEL_OTHER, isOther: true, customValue: "" };
  }
  if (value !== "") {
    return { selectValue: PAYMENT_CHANNEL_OTHER, isOther: true, customValue: value };
  }
  return { selectValue: "", isOther: false, customValue: "" };
}

export function PaymentChannelField({
  label = "付款方式 / 账户",
  value,
  onChange,
  required = true,
  disabled = false,
  className,
}: {
  label?: string;
  value: string;
  onChange: (next: string) => void;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const selectId = useId();
  const initial = splitPaymentChannel(value);
  const [isOther, setIsOther] = useState(initial.isOther);
  const [customText, setCustomText] = useState(initial.customValue);
  const lastEmittedRef = useRef(value);

  useEffect(() => {
    if (value === lastEmittedRef.current) return;
    lastEmittedRef.current = value;
    const next = splitPaymentChannel(value);
    setIsOther(next.isOther);
    setCustomText(next.customValue);
  }, [value]);

  const selectValue = isOther
    ? PAYMENT_CHANNEL_OTHER
    : (PAYMENT_CHANNEL_PRESETS as readonly string[]).includes(value)
      ? value
      : "";

  return (
    <div className={className ? `row cs-pay-channel-field ${className}` : "row cs-pay-channel-field"}>
      <label htmlFor={selectId}>{label}</label>
      <select
        id={selectId}
        required={required}
        disabled={disabled}
        value={selectValue}
        onChange={event => {
          const next = event.target.value;
          if (next === PAYMENT_CHANNEL_OTHER) {
            setIsOther(true);
            setCustomText("");
            lastEmittedRef.current = "";
            onChange("");
            return;
          }
          setIsOther(false);
          setCustomText("");
          lastEmittedRef.current = next;
          onChange(next);
        }}
      >
        {!selectValue && !isOther && <option value="">请选择付款方式</option>}
        {PAYMENT_CHANNEL_PRESETS.map(option => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
        <option value={PAYMENT_CHANNEL_OTHER}>{PAYMENT_CHANNEL_OTHER}</option>
      </select>
      {isOther && (
        <input
          type="text"
          className="cs-pay-channel-custom"
          aria-label={`${label}自定义渠道或账户`}
          required={required}
          disabled={disabled}
          maxLength={128}
          placeholder="请输入具体渠道/账户，如 PayPal / 持节"
          value={customText}
          onChange={event => {
            const next = event.target.value;
            setCustomText(next);
            lastEmittedRef.current = next;
            onChange(next);
          }}
        />
      )}
    </div>
  );
}
