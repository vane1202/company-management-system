import { useEffect, useState } from "react";
import { addDaysIso, stageHidesFollowup, type FollowupStage } from "./leadFollowupModel";

export function LeadAutoDatesBar({
  receivedOn,
  today,
  repliedOn,
  qualifiedOn,
  onChangeRepliedOn,
  onChangeQualifiedOn
}: {
  receivedOn: string;
  today: string;
  repliedOn: string;
  qualifiedOn: string;
  onChangeRepliedOn: (value: string) => void;
  onChangeQualifiedOn: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="lead-auto-dates">
      <div className="lead-auto-dates-bar">
        <div className="lead-auto-dates-summary">
          <span>
            首次回复：<strong className="lead-num">{repliedOn ? `${repliedOn}（自动记录）` : "未记录"}</strong>
          </span>
          <span>
            首次明确需求：<strong className="lead-num">{qualifiedOn ? `${qualifiedOn}（自动记录）` : "待明确"}</strong>
          </span>
        </div>
        <button
          type="button"
          className="secondary lead-backfill-toggle"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          {open ? "收起补录 ▴" : "补录日期 ▾"}
        </button>
      </div>
      {open && (
        <div className="lead-backfill-grid">
          <label className="row">
            首次回复日期
            <input
              type="date"
              className="lead-num"
              min={receivedOn}
              max={today}
              value={repliedOn}
              onChange={(e) => onChangeRepliedOn(e.target.value)}
            />
          </label>
          <label className="row">
            首次明确需求日期
            <input
              type="date"
              className="lead-num"
              min={repliedOn || receivedOn}
              max={today}
              value={qualifiedOn}
              onChange={(e) => onChangeQualifiedOn(e.target.value)}
            />
          </label>
        </div>
      )}
    </div>
  );
}

export function FollowupQuickPills({
  today,
  minDate,
  stage,
  value,
  onChange
}: {
  today: string;
  minDate: string;
  stage: FollowupStage;
  value: string;
  onChange: (value: string) => void;
}) {
  const presets = [
    { key: "none", label: "不设", date: "" },
    { key: "d1", label: "明天", date: addDaysIso(today, 1) },
    { key: "d3", label: "3天后", date: addDaysIso(today, 3) },
    { key: "d7", label: "下周", date: addDaysIso(today, 7) }
  ];
  const isPreset = presets.some((p) => p.date === value);
  const [customOpen, setCustomOpen] = useState(() => Boolean(value && !isPreset));

  useEffect(() => {
    if (value && !presets.some((p) => p.date === value)) {
      setCustomOpen(true);
    }
  }, [value, today]);

  if (stageHidesFollowup(stage)) return null;

  return (
    <div className="lead-followup-block">
      <span className="lead-followup-label">下次跟进日期（选填）</span>
      <div className="lead-followup-pills" role="group" aria-label="下次跟进日期快捷选择">
        {presets.map((item) => {
          const active = !customOpen && value === item.date;
          return (
            <button
              type="button"
              key={item.key}
              className="secondary"
              aria-pressed={active}
              onClick={() => {
                setCustomOpen(false);
                onChange(item.date);
              }}
            >
              {item.label}
            </button>
          );
        })}
        <button
          type="button"
          className="secondary"
          aria-pressed={customOpen}
          onClick={() => setCustomOpen(true)}
        >
          自选
        </button>
      </div>
      {value && <small className="lead-followup-selected">选定 {value}</small>}
      {customOpen && (
        <input
          type="date"
          aria-label="自选下次跟进日期"
          className="lead-num lead-followup-custom-input"
          min={minDate}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
