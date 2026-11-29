import { useEffect, useRef, useState } from "react";
import { InfoTip } from "../InfoTip";
import "./ops-balance-strip.css";

export type OpsBalance = {
  account: string;
  amountUsd: string | null;
  date: string | null;
  status: string;
  shared: boolean;
  platform?: string;
  thresholdUsd?: string;
  isActive?: boolean;
  lowBalance?: boolean;
};

const amount = (row: OpsBalance) =>
  row.status === "conflict"
    ? "待核对"
    : row.status !== "ready" || row.amountUsd === null
      ? "待补"
      : Number(row.amountUsd).toLocaleString("zh-CN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });

const snapshot = (row: OpsBalance) =>
  row.date ? (
    <time dateTime={row.date} title={row.date}>
      快照：{row.date}
    </time>
  ) : (
    <span>暂无快照</span>
  );

function isLowRow(row: OpsBalance): boolean {
  if (typeof row.lowBalance === "boolean") return row.lowBalance;
  if (row.isActive === false) return false;
  if (row.status !== "ready" || row.amountUsd === null) return false;
  const threshold = Number(row.thresholdUsd ?? "50.00");
  return Number.isFinite(threshold) && Number(row.amountUsd) < threshold;
}

export default function OpsBalanceStrip({
  account,
  rows,
  loading,
  error,
  endDate,
  compact = false,
  closeSignal,
  lowBalanceCountOverride,
}: {
  account: string;
  rows: OpsBalance[];
  loading: boolean;
  error: string;
  endDate: string;
  compact?: boolean;
  closeSignal?: unknown;
  lowBalanceCountOverride?: number | null;
}) {
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [closeSignal]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const explanation = (
    <InfoTip
      label="账户余额口径"
      text={`余额为截至${endDate}最近一次已登记快照，并非实时余额。切换人设不拆分同一广告户余额；启用中账户低于预警线时提示充值。`}
    />
  );

  const visibleRows = account ? rows.filter((item) => item.account === account) : rows;
  const detectedLowCount = visibleRows.filter(isLowRow).length;
  const lowCount =
    !account && typeof lowBalanceCountOverride === "number"
      ? lowBalanceCountOverride
      : detectedLowCount;

  if (compact) {
    if (loading || error) {
      return (
        <div className="ops-balance-pill" aria-label="账户余额">
          <span>账户余额</span>
          <span role={error ? undefined : "status"}>{error ? "暂不可用" : "读取中…"}</span>
          {explanation}
        </div>
      );
    }
    const row = account ? rows.find((item) => item.account === account) : undefined;
    return (
      <div
        ref={popoverRef}
        className={`ops-balance-pill ops-balance-popover${lowCount > 0 ? " is-low-alert" : ""}`}
        data-open={open ? "true" : "false"}
        aria-label="账户余额"
      >
        <button
          type="button"
          className="ops-balance-trigger"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span>账户余额</span>
          <strong className={row?.status === "conflict" ? "ops-balance-warning" : ""}>
            {account ? (row ? amount(row) : "待补") : `${rows.length} 户`}
            {row?.status === "ready" && row.amountUsd !== null && <small> USD</small>}
          </strong>
          {lowCount > 0 && <span className="ops-low-pill">{lowCount} 户低余额</span>}
          {row && <span className="ops-balance-pill-date">{snapshot(row)}</span>}
          <span className="ops-balance-expand" aria-hidden="true">
            {open ? "▴" : "▾"}
          </span>
        </button>
        {open && (
          <div className="ops-balance-popover-panel" role="region" aria-label="广告户余额明细">
            <div className="ops-balance-list-note">
              <span>完整广告户快照 {explanation}</span>
              <button
                type="button"
                className="text-action"
                onClick={() => setOpen(false)}
              >
                收起
              </button>
            </div>
            {visibleRows.length ? (
              visibleRows.map((item) => {
                const low = isLowRow(item);
                const disabled = item.isActive === false;
                return (
                  <article
                    key={item.account}
                    className={low ? "is-low" : disabled ? "is-disabled" : ""}
                  >
                    <div>
                      <div className="ops-balance-acct-head">
                        <strong>{item.account}</strong>
                        {item.platform && (
                          <span className="ops-platform-chip">{item.platform}</span>
                        )}
                        {low && <span className="ops-recharge-tag">提醒充值</span>}
                        {disabled && <span className="ops-disabled-tag">已停用</span>}
                      </div>
                      <small>
                        {snapshot(item)}
                        {item.thresholdUsd && ` · 预警 ${item.thresholdUsd} USD`}
                      </small>
                    </div>
                    <b
                      className={
                        low
                          ? "ops-balance-danger"
                          : item.status === "conflict"
                            ? "ops-balance-warning"
                            : ""
                      }
                    >
                      {amount(item)}
                      {item.status === "ready" && item.amountUsd !== null && (
                        <small> USD</small>
                      )}
                    </b>
                  </article>
                );
              })
            ) : (
              <p className="empty-state">当前范围暂无广告账户快照。</p>
            )}
          </div>
        )}
      </div>
    );
  }

  if (loading || error) {
    return (
      <section className="ops-balance-strip" aria-label="账户余额">
        <span>账户余额 {explanation}</span>
        <span role={error ? undefined : "status"}>{error ? "暂不可用" : "读取中…"}</span>
      </section>
    );
  }

  if (account) {
    const row = rows.find((item) => item.account === account);
    const low = row ? isLowRow(row) : false;
    return (
      <section
        className={`ops-balance-strip ops-balance-single${low ? " is-low" : ""}`}
        aria-label={`账户余额 · ${account}`}
      >
        <div className="ops-balance-value">
          <span>账户余额</span>
          <strong
            className={
              low
                ? "ops-balance-danger"
                : row?.status === "conflict"
                  ? "ops-balance-warning"
                  : ""
            }
          >
            {row ? amount(row) : "待补"}
            {row?.status === "ready" && row.amountUsd !== null && <small> USD</small>}
          </strong>
          {low && <span className="ops-recharge-tag">提醒充值</span>}
          {explanation}
        </div>
        <div className="ops-balance-date">{row ? snapshot(row) : "暂无快照"}</div>
      </section>
    );
  }

  return (
    <details className="ops-balance-strip ops-balance-list" aria-label="账户余额">
      <summary>
        <span>账户余额</span>
        <span>{rows.length} 个广告户</span>
        {lowCount > 0 && <span className="ops-low-pill">{lowCount} 户低余额</span>}
        <span className="ops-balance-expand">
          查看余额 <span aria-hidden="true">▸</span>
        </span>
      </summary>
      <div className="ops-balance-list-note">完整广告户快照 {explanation}</div>
      {rows.length ? (
        rows.map((item) => {
          const low = isLowRow(item);
          return (
            <article key={item.account} className={low ? "is-low" : ""}>
              <div>
                <div className="ops-balance-acct-head">
                  <strong>{item.account}</strong>
                  {low && <span className="ops-recharge-tag">提醒充值</span>}
                </div>
                <small>{snapshot(item)}</small>
              </div>
              <b
                className={
                  low
                    ? "ops-balance-danger"
                    : item.status === "conflict"
                      ? "ops-balance-warning"
                      : ""
                }
              >
                {amount(item)}
                {item.status === "ready" && item.amountUsd !== null && <small> USD</small>}
              </b>
            </article>
          );
        })
      ) : (
        <p className="empty-state">当前范围暂无广告账户快照。</p>
      )}
    </details>
  );
}
