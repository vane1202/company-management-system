import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { dashboardPresetRange } from "./dates";
import { openNativeDatePicker } from "./datePicker";
import "./period-toolbar.css";

export type StandardPreset = "day" | "week" | "month";
export const STANDARD_PRESETS: readonly [StandardPreset, string][] = [
  ["day", "今日"],
  ["week", "本周"],
  ["month", "本月"]
];

function daySpan(from: string, to: string): number {
  const a = Date.parse(from + "T00:00:00Z");
  const b = Date.parse(to + "T00:00:00Z");
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  return Math.floor((b - a) / 86400000) + 1;
}

export function PeriodToolbar({
  today,
  preset,
  custom,
  onPreset,
  onCustom,
  maxDays,
  filters,
  caption,
  actions,
  expandedPanel,
  ariaLabel = "日期与筛选工具栏",
  customLabel = "自定义日期",
  sheetMode = false,
  customTriggerRef
}: {
  today: string;
  preset: StandardPreset;
  custom?: { from: string; to: string } | null;
  onPreset: (next: StandardPreset) => void;
  onCustom: (range: { from: string; to: string }) => void;
  maxDays?: number;
  filters?: ReactNode;
  caption?: ReactNode;
  actions?: ReactNode;
  expandedPanel?: ReactNode;
  ariaLabel?: string;
  customLabel?: string;
  sheetMode?: boolean;
  customTriggerRef?: RefObject<HTMLButtonElement>;
}) {
  const activeRange = custom ?? dashboardPresetRange(today, preset);
  const [draft, setDraft] = useState(activeRange);
  const [dateError, setDateError] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ from?: string; to?: string }>({});
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const popoverRef = useRef<HTMLFormElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [popoverShift, setPopoverShift] = useState(0);
  const fallbackTriggerRef = useRef<HTMLButtonElement>(null);
  const triggerRef = customTriggerRef ?? fallbackTriggerRef;

  useEffect(() => {
    setDraft(custom ?? dashboardPresetRange(today, preset));
  }, [today, preset, custom?.from, custom?.to]);

  // The trigger can be near either screen edge, including in nested toolbars.
  // Correct the actual popover position without clipping the native date picker.
  useLayoutEffect(() => {
    if (!detailsOpen || sheetMode) return;
    function fitPopover() {
      const form = popoverRef.current;
      if (!form) return;
      const rect = form.getBoundingClientRect();
      const left = rect.left - popoverShift;
      const width = document.documentElement.clientWidth;
      setPopoverShift(Math.min(Math.max(left, 16), Math.max(16, width - rect.width - 16)) - left);
    }
    fitPopover();
    window.addEventListener("resize", fitPopover);
    return () => window.removeEventListener("resize", fitPopover);
  }, [detailsOpen, sheetMode, popoverShift]);

  useEffect(() => {
    if (!sheetMode || !sheetOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setDraft(custom ?? dashboardPresetRange(today, preset));
        setFieldErrors({});
        setSheetOpen(false);
        window.requestAnimationFrame(() => triggerRef.current?.focus());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheetMode, sheetOpen, custom, today, preset, triggerRef]);

  function openSheet() {
    setDraft(custom ?? dashboardPresetRange(today, preset));
    setFieldErrors({});
    setDateError("");
    setSheetOpen(true);
  }

  function cancelSheet() {
    setDraft(custom ?? dashboardPresetRange(today, preset));
    setFieldErrors({});
    setSheetOpen(false);
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function submitCustom(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sheetMode) {
      const nextErrors: { from?: string; to?: string } = {};
      if (!draft.from) {
        nextErrors.from = "请选择开始日期";
      } else if (draft.from > today) {
        nextErrors.from = "开始日期不能晚于今天";
      }
      if (!draft.to) {
        nextErrors.to = "请选择结束日期";
      } else if (draft.to > today) {
        nextErrors.to = "结束日期不能晚于今天";
      } else if (draft.from && draft.from > draft.to) {
        nextErrors.to = "结束日期不能早于开始日期";
      } else if (draft.from && maxDays && daySpan(draft.from, draft.to) > maxDays) {
        nextErrors.to = `自定义日期最多查询 ${maxDays} 天`;
      }
      if (nextErrors.from || nextErrors.to) {
        setFieldErrors(nextErrors);
        return;
      }
      setFieldErrors({});
      setDateError("");
      onCustom({ ...draft });
      setSheetOpen(false);
      window.requestAnimationFrame(() => triggerRef.current?.focus());
      return;
    }
    if (!draft.from || !draft.to || draft.from > draft.to || draft.to > today) {
      setDateError("请选择有效日期，结束日期不能晚于今天");
      return;
    }
    if (maxDays && daySpan(draft.from, draft.to) > maxDays) {
      setDateError(`自定义日期最多查询 ${maxDays} 天`);
      return;
    }
    setDateError("");
    onCustom({ ...draft });
    detailsRef.current?.removeAttribute("open");
  }

  const draftSpan = daySpan(draft.from, draft.to);

  return (
    <div className="period-toolbar-wrap">
      <div className="period-toolbar" role="region" aria-label={ariaLabel}>
        <div className="period-toolbar-left">
          <div className="overview-segments" role="group" aria-label="统计区间">
            {STANDARD_PRESETS.map(([key, label]) => {
              const selected = !custom && preset === key;
              return (
                <button
                  key={key}
                  type="button"
                  className={selected ? "selected" : ""}
                  aria-pressed={selected}
                  onClick={() => {
                    setDateError("");
                    setFieldErrors({});
                    setSheetOpen(false);
                    detailsRef.current?.removeAttribute("open");
                    onPreset(key);
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {sheetMode ? (
            <div className={`pt-custom cs-perf-date-wrap${custom ? " is-active" : ""}${sheetOpen ? " is-open" : ""}`}>
              <button
                ref={triggerRef}
                type="button"
                className="pt-custom-trigger"
                aria-expanded={sheetOpen}
                aria-haspopup="dialog"
                onClick={() => (sheetOpen ? cancelSheet() : openSheet())}
              >
                {custom ? `${custom.from.slice(5)} ~ ${custom.to.slice(5)}` : customLabel}
              </button>
              {sheetOpen && (
                <>
                  <div className="cs-date-sheet-backdrop" aria-hidden="true" onClick={cancelSheet} />
                  <div className="cs-date-sheet" role="dialog" aria-label="自定义日期">
                    <span className="cs-date-sheet-handle" aria-hidden="true" />
                    <div className="cs-date-sheet-head">
                      <h3>自定义日期</h3>
                      <small>当前统计：{activeRange.from} 至 {activeRange.to}</small>
                    </div>
                    <form className="cs-date-sheet-form" noValidate onSubmit={submitCustom}>
                      <div className="cs-date-grid">
                        <label className="cs-date-field">
                          <span>开始日期</span>
                          <input
                            className="period-date-input"
                            type="date"
                            max={today}
                            onClick={(e) => openNativeDatePicker(e.currentTarget)}
                            aria-label="开始日期"
                            aria-invalid={fieldErrors.from ? "true" : undefined}
                            value={draft.from}
                            onChange={(e) => {
                              const from = e.target.value;
                              setDraft((current) => ({ ...current, from, to: from > current.to ? from : current.to }));
                              if (fieldErrors.from || fieldErrors.to) setFieldErrors({});
                            }}
                          />
                          {fieldErrors.from && <small className="cs-field-error" role="alert">{fieldErrors.from}</small>}
                        </label>
                        <label className="cs-date-field">
                          <span>结束日期</span>
                          <input
                            className="period-date-input"
                            type="date"
                            max={today}
                            onClick={(e) => openNativeDatePicker(e.currentTarget)}
                            aria-label="结束日期"
                            aria-invalid={fieldErrors.to ? "true" : undefined}
                            value={draft.to}
                            onChange={(e) => {
                              const to = e.target.value;
                              setDraft((current) => ({ ...current, to }));
                              if (fieldErrors.from || fieldErrors.to) setFieldErrors({});
                            }}
                          />
                          {fieldErrors.to && <small className="cs-field-error" role="alert">{fieldErrors.to}</small>}
                        </label>
                      </div>
                      {draftSpan > 0 && (
                        <div className="cs-date-span-wrap">
                          <span className="cs-date-span-pill">含起止日 · {draftSpan} 天</span>
                          {maxDays && <small className="cs-date-max-hint">最多 {maxDays} 天</small>}
                        </div>
                      )}
                      <div className="cs-date-sheet-actions">
                        <button type="button" className="secondary" onClick={cancelSheet}>取消</button>
                        <button type="submit" className="cs-date-apply-btn">应用日期</button>
                      </div>
                    </form>
                  </div>
                </>
              )}
            </div>
          ) : (
            <details ref={detailsRef} className={`pt-custom${custom ? " is-active" : ""}`} onToggle={(e) => {
              setDetailsOpen(e.currentTarget.open);
              if (e.currentTarget.open) {
                setDraft(custom ?? dashboardPresetRange(today, preset));
                setDateError("");
              }
            }}>
              <summary>{custom ? `${custom.from.slice(5)} ~ ${custom.to.slice(5)}` : customLabel}</summary>
              <form ref={popoverRef} className="pt-custom-form" style={{ transform: `translateX(${popoverShift}px)` }} onSubmit={submitCustom}>
                <label>
                  开始日期
                  <input
                    required
                    className="period-date-input"
                    type="date"
                    aria-label="开始日期"
                    max={today}
                    value={draft.from}
                    onClick={(e) => openNativeDatePicker(e.currentTarget)}
                    onChange={(e) => {
                      const from = e.target.value;
                      setDraft((current) => ({ ...current, from, to: from > current.to ? from : current.to }));
                    }}
                  />
                </label>
                <label>
                  结束日期
                  <input
                    required
                    className="period-date-input"
                    type="date"
                    aria-label="结束日期"
                    max={today}
                    value={draft.to}
                    onClick={(e) => openNativeDatePicker(e.currentTarget)}
                    onChange={(e) => {
                      const to = e.target.value;
                      setDraft((current) => ({ ...current, to }));
                    }}
                  />
                </label>
                <div className="pt-custom-actions">
                  <button type="submit">查询</button>
                  {maxDays && <small>最多 {maxDays} 天</small>}
                </div>
              </form>
            </details>
          )}
          {filters && <div className="period-toolbar-filters">{filters}</div>}
        </div>
        {(caption || actions) && (
          <div className="period-toolbar-right">
            {caption && <span className="period-toolbar-caption">{caption}</span>}
            {actions}
          </div>
        )}
      </div>
      {expandedPanel}
      {dateError && (
        <p className="error period-toolbar-error" role="alert">
          {dateError}
        </p>
      )}
    </div>
  );
}
