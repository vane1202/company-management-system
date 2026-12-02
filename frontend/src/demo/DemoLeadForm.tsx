import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { toErrorMessage } from "../errors";
import { FollowupQuickPills, LeadAutoDatesBar } from "../LeadFollowupFields";
import {
  applyNeedSummaryChange,
  applyStageChange,
  finalizeFollowupDates,
  FOLLOWUP_STAGE_OPTIONS,
  stageToContactStatus,
  type FollowupStage
} from "../leadFollowupModel";
import { invalidReasons, type NewLead } from "./customerCrm";
import type { FillAccount } from "./serviceDirectory";

type LeadDetails = Omit<NewLead, "accountId" | "employeeId" | "employeeName" | "teamId" | "teamName">;
type InvalidReason = NewLead["invalidReason"];

export default function DemoLeadForm({ today, account, operator, onSave }: {
  today: string;
  account: FillAccount;
  operator: string;
  onSave: (details: LeadDetails) => void;
}) {
  const [draft, setDraft] = useState(() => ({
    receivedOn: today, name: "", source: "", adAccountId: "",
    channel: account.platform === "whatsapp" ? "ws" as const : "ms" as const,
    contactStatus: "unread", repliedOn: "", qualifiedOn: "", needSummary: "",
    invalidReasonCode: "" as InvalidReason, invalidReason: "", lossReason: "",
    nextFollowup: "", note: ""
  }));
  const [stage, setStage] = useState<FollowupStage>("unread");
  const [personas, setPersonas] = useState<string[]>([]);
  const [loadingPersonas, setLoadingPersonas] = useState(true);
  const [error, setError] = useState("");
  const lockedChannel = account.platform === "messenger" || account.platform === "whatsapp";

  useEffect(() => {
    let active = true;
    void api.orderPersonaOptions()
      .then(options => { if (active) setPersonas(options.filter(option => option !== "无")); })
      .catch(() => { if (active) setPersonas([]); })
      .finally(() => { if (active) setLoadingPersonas(false); });
    return () => { active = false; };
  }, []);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      if (account.holderSince && draft.receivedOn < account.holderSince) {
        throw Error("该填报日期早于当前客服接手日期，请由主管核对历史归属");
      }
      const details = finalizeFollowupDates(draft, stage, today);
      if (stage === "qualified" && !details.needSummary.trim()) throw Error("请填写具体需求摘要");
      if (stage === "lost" && !details.lossReason.trim()) throw Error("请填写流失原因");
      onSave({
        name: details.name, channel: details.channel, source: details.source,
        adAccountId: details.adAccountId, createdOn: details.receivedOn,
        contact: stage === "invalid" ? "invalid" : stageToContactStatus(stage, details.contactStatus),
        invalidReason: details.invalidReasonCode, invalidNote: details.invalidReason,
        repliedOn: details.repliedOn || null, qualifiedOn: details.qualifiedOn || null,
        need: details.needSummary, lossReason: stage === "lost" ? details.lossReason : "",
        nextFollowup: details.nextFollowup || null, note: details.note
      });
    } catch (cause) {
      setError(toErrorMessage(cause));
    }
  }

  return <form className="cs-demo-lead-form" onSubmit={save}>
    <div className="cs-drawer-card">
      <h3 className="cs-drawer-card-title">基本信息</h3>
      <div className="cs-lead-create-grid">
        <label className="row">承接日期<input required className="lead-num" type="date" max={today} value={draft.receivedOn} onChange={e => setDraft({ ...draft, receivedOn: e.target.value })} /></label>
        <label className="row">客户昵称<input required maxLength={128} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="row">人设<select required value={draft.source} onChange={e => setDraft({ ...draft, source: e.target.value })}>
          <option value="">{loadingPersonas ? "正在读取人设…" : "请选择人设"}</option><option value="无">无</option>
          {personas.map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <label className="row">经办客服<input className="lead-locked-input" readOnly value={operator} /></label>
        <label className="row">渠道<select disabled={lockedChannel} value={draft.channel} onChange={e => setDraft({ ...draft, channel: e.target.value === "ws" ? "ws" : "ms" })}>
          <option value="ms">Messenger</option><option value="ws">WhatsApp</option>
        </select></label>
        <label className="row">下粉广告户ID（选填）<input inputMode="numeric" pattern="[0-9]{0,32}" maxLength={32} placeholder="如 01871" value={draft.adAccountId} onChange={e => setDraft({ ...draft, adAccountId: e.target.value })} /></label>
      </div>
    </div>
    <div className="cs-drawer-card">
      <h3 className="cs-drawer-card-title">跟进信息</h3>
      <label className="row">当前沟通情况<select value={stage} onChange={e => {
        const next = e.target.value as FollowupStage;
        setStage(next);
        setDraft(current => applyStageChange(current, next, today));
      }}>
        {FOLLOWUP_STAGE_OPTIONS.filter(option => option.value !== "dealt").map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select></label>
      <LeadAutoDatesBar receivedOn={draft.receivedOn} today={today} repliedOn={draft.repliedOn} qualifiedOn={draft.qualifiedOn}
        onChangeRepliedOn={value => setDraft(current => ({ ...current, repliedOn: value }))}
        onChangeQualifiedOn={value => setDraft(current => ({ ...current, qualifiedOn: value }))} />
      <FollowupQuickPills today={today} minDate={draft.receivedOn} stage={stage} value={draft.nextFollowup}
        onChange={value => setDraft(current => ({ ...current, nextFollowup: value }))} />
      {(stage === "qualified" || draft.needSummary.trim()) && <label className="row">具体需求摘要（明确需求时必填）<textarea required={stage === "qualified"} maxLength={1000} value={draft.needSummary}
        onChange={e => setDraft(applyNeedSummaryChange(draft, e.target.value, stage, today))} /></label>}
      {stage === "invalid" && <>
        <label className="row">无效原因<select required value={draft.invalidReasonCode} onChange={e => setDraft({ ...draft, invalidReasonCode: e.target.value as InvalidReason, invalidReason: "" })}>
          <option value="">请选择无效原因</option>
          {Object.entries(invalidReasons).map(([reason, label]) => <option key={reason} value={reason}>{label}</option>)}
        </select></label>
        {draft.invalidReasonCode === "custom" && <label className="row">补充原因（必填）<textarea required maxLength={500} value={draft.invalidReason} onChange={e => setDraft({ ...draft, invalidReason: e.target.value })} /></label>}
      </>}
      {stage === "lost" && <label className="row">流失原因（必填）<textarea required maxLength={500} value={draft.lossReason} onChange={e => setDraft({ ...draft, lossReason: e.target.value })} /></label>}
      <label className="row">其他备注（选填）<textarea maxLength={1000} value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} /></label>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    <div className="cs-drawer-foot"><button type="submit">保存客户明细</button></div>
  </form>;
}
