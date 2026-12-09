import type { ReactNode } from "react";
import { demoOrderRooms, boundRoom } from "./orderIdentity";
type Fields = { businessDate: string; orderRef: string; personaName: string; personaCode: string; liveRoomCode: string; hostName: string; customerCode: string; customerLabel: string; operatorName: string; source: string };
export default function OrderBasicFields({
  fields, today, onChange, editing, registeredRoom, channel = "live", lockedCustomer, hidePersona = false,
  personaOptions = [], personaLoading = false, teamField, channelField,
}: {
  fields: Fields; today: string; onChange: (patch: Partial<Fields>) => void; editing: boolean;
  registeredRoom?: { name: string; host: string }; channel?: "live" | "private"; lockedCustomer?: string;
  hidePersona?: boolean; personaOptions?: readonly string[]; personaLoading?: boolean;
  teamField?: ReactNode; channelField?: ReactNode;
}) {
  const room = boundRoom(fields);
  const privateDeal = channel === "private";
  const currentPersona = fields.personaName.trim();
  const names = personaOptions.filter(name => name !== "无");
  const hasLegacyPersona = Boolean(currentPersona && currentPersona !== "无" && !names.includes(currentPersona));
  const roomField = privateDeal
    ? <label className="row">主播 / 直播间<select aria-label="主播 / 直播间" disabled value=""><option value="">私推单无需选择</option></select></label>
    : registeredRoom
      ? <label className="row">主播 / 直播间<input aria-label="主播 / 直播间" readOnly className="lead-locked-input" value={registeredRoom.host + " · " + registeredRoom.name} /></label>
      : <label className="row">主播 / 直播间<select aria-label="主播 / 直播间" required value={room?.code || ""} onChange={e => { const next = demoOrderRooms.find(r => r.code === e.target.value); onChange({ hostName: next?.host || "", liveRoomCode: next?.code || "", source: "" }); }}><option value="">请选择主播及绑定直播间</option>{demoOrderRooms.map(r => <option key={r.code} value={r.code}>{r.host} · {r.name}（{r.code}）</option>)}</select></label>;
  return <div className="grid two cs-deal-basic-grid" aria-label="开单基本信息">
    <label className="row">开单日期<input aria-label="开单日期" required type="date" max={today} value={fields.businessDate} onChange={e => onChange({ businessDate: e.target.value })} /></label>
    {teamField ?? (editing ? <label className="row">订单编号<input aria-label="订单编号" readOnly className="lead-locked-input" value={fields.orderRef} /></label> : null)}
    {channelField}
    {roomField}
    <label className="row">客户名<input aria-label="客户名" readOnly={!!lockedCustomer} className={lockedCustomer ? "lead-locked-input" : undefined} required maxLength={64} value={lockedCustomer ?? fields.customerLabel} onChange={e => onChange({ customerLabel: e.target.value, customerCode: "" })} /></label>
    <label className="row">经办客服姓名<input aria-label="经办客服姓名" required maxLength={128} disabled={!editing} className={!editing ? "lead-locked-input" : undefined} value={fields.operatorName} onChange={e => { if (editing) onChange({ operatorName: e.target.value }); }} /></label>
    {!hidePersona && <label className="row">人设 / 主页<select aria-label="人设 / 主页" required={!privateDeal} value={privateDeal && currentPersona === "无" ? "" : fields.personaName} onChange={e => onChange({ personaName: e.target.value, personaCode: "" })}><option value="">{privateDeal ? "无" : personaLoading ? "正在加载拍剪人设…" : personaOptions.length ? "请选择人设 / 主页" : "暂无拍剪人设记录"}</option>{!privateDeal && <option value="无">无</option>}{names.map(p => <option key={p} value={p}>{p}</option>)}{hasLegacyPersona && <option value={currentPersona}>{currentPersona}（历史记录）</option>}</select></label>}
  </div>;
}
