import { useEffect, useState } from "react";
import { api } from "./api";
import { toErrorMessage } from "./errors";
import { moduleDescription } from "./moduleDescriptions";
import { toast } from "./Toast";
export function ModuleSettings({ onError, onChange }: { onError: (value: string) => void; onChange: (modules: Record<string, boolean>) => void }) {
  const [config, setConfig] = useState<Awaited<ReturnType<typeof api.modules>> | null>(null);
  const [pending, setPending] = useState(false);
  async function load() { const next = await api.modules(); setConfig(next); onChange(next.modules); }
  useEffect(() => { load().catch((err) => onError(toErrorMessage(err))); }, []);
  return <section className="card"><div className="commerce-line"><h2>模块管理</h2><button type="button" disabled={pending} className="secondary" onClick={() => load().catch((err) => onError(toErrorMessage(err)))}>刷新</button></div><p className="notice">停用填报模块会隐藏相应入口并禁止写入。客服日报导出开关只控制生成与复制日报。</p>
    {config && <form className="module-settings-form" onSubmit={async (event) => {
      event.preventDefault(); if (pending) return; setPending(true);
      try { const next = await api.saveModules(config.version, config.modules); setConfig(next); onChange(next.modules); window.dispatchEvent(new CustomEvent("cms:modules-saved", { detail: next })); onError(""); const off = Object.entries(next.modules).filter(([, on]) => !on).map(([key]) => next.labels[key] ?? key); toast.success(`模块配置已保存（${off.length ? `停用：${off.join("、")}` : "全部启用"}），历史记录未删除。`); }
      catch (err) { const text = toErrorMessage(err, "保存失败"); onError(text); toast.error(`模块配置未保存：${text}`); }
      finally { setPending(false); }
    }}>
      <div className="admin-module-grid">{Object.entries(config.labels).map(([key, label]) => <label className="admin-module-item" key={key}><div className="admin-module-head"><strong>{label}</strong><span className={config.modules[key] ? "role-status is-on" : "role-status is-off"}>{config.modules[key] ? "已启用" : "已停用"}</span><input type="checkbox" role="switch" disabled={pending} checked={config.modules[key]} onChange={(e) => setConfig({ ...config, modules: { ...config.modules, [key]: e.target.checked } })} /></div><small>{moduleDescription(key)}</small></label>)}</div><p className="notice">若其他管理员已更新配置，请刷新后再保存。</p>
      <button disabled={pending} type="submit">{pending ? "保存中…" : "保存模块配置"}</button>
    </form>}
  </section>;
}
