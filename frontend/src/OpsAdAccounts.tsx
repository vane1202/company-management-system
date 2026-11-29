import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, requestInner, type AdAccount } from "./api";
import {
  AD_PLATFORMS,
  countLowBalanceAccounts,
  DEFAULT_LOW_BALANCE_THRESHOLD,
  isAdAccountLowBalance,
  normalizeThresholdUsd,
} from "./demo/opsFillModel";
import { toErrorMessage } from "./errors";

const demo = import.meta.env.MODE === "demo";

type AccountForm = {
  code: string;
  name: string;
  platform: string;
  openedOn: string;
  openingUsd: string;
  lowBalanceThresholdUsd: string;
};

export function OpsAdAccounts({ today }: { today: string }) {
  const blank = (): AccountForm => ({
    code: "",
    name: "",
    platform: "",
    openedOn: today,
    openingUsd: "0.00",
    lowBalanceThresholdUsd: DEFAULT_LOW_BALANCE_THRESHOLD,
  });
  const drawer = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<AdAccount[] | null>(null);
  const [thresholdDrafts, setThresholdDrafts] = useState<Record<string, string>>({});
  const [form, setForm] = useState<AccountForm>(blank);
  const [mode, setMode] = useState<"create" | "edit" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function refresh() {
    setError("");
    try {
      const list = (await api.adAccounts()).accounts;
      setRows(list);
      setThresholdDrafts(
        Object.fromEntries(
          list.map((a) => [
            a.code,
            normalizeThresholdUsd(a.low_balance_threshold_usd),
          ])
        )
      );
    } catch (cause) {
      setError(toErrorMessage(cause));
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  function open(account?: AdAccount) {
    setForm(
      account
        ? {
            ...blank(),
            code: account.code,
            name: account.name,
            platform: account.platform ?? "",
            lowBalanceThresholdUsd: normalizeThresholdUsd(account.low_balance_threshold_usd),
          }
        : blank()
    );
    setMode(account ? "edit" : "create");
    setError("");
    setMessage("");
    drawer.current?.showModal();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mode || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload =
        mode === "edit"
          ? {
              code: form.code,
              name: form.name,
              platform: form.platform,
              lowBalanceThresholdUsd: normalizeThresholdUsd(form.lowBalanceThresholdUsd),
            }
          : {
              ...form,
              lowBalanceThresholdUsd: normalizeThresholdUsd(form.lowBalanceThresholdUsd),
            };
      if (demo) {
        await requestInner("/api/demo/ops-ad-accounts", {
          method: "POST",
          body: JSON.stringify({
            ...payload,
            action: mode === "edit" ? "update" : "create",
          }),
        });
      } else {
        await api.adAction(mode === "edit" ? "update" : "", payload);
      }
      drawer.current?.close();
      setMessage(mode === "edit" ? "广告户配置已更新" : "广告户已新增");
      await refresh();
      window.dispatchEvent(new Event("cms:ad-accounts-updated"));
    } catch (cause) {
      setError(toErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveInlineThreshold(account: AdAccount) {
    if (busy) return;
    const raw = (thresholdDrafts[account.code] ?? "").trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) {
      setError("低余额预警线须为非负数字（最多两位小数）");
      return;
    }
    const nextThreshold = Number(raw).toFixed(2);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = { code: account.code, lowBalanceThresholdUsd: nextThreshold };
      if (demo) {
        await requestInner("/api/demo/ops-ad-accounts", {
          method: "POST",
          body: JSON.stringify({ ...payload, action: "update" }),
        });
      } else {
        await api.adAction("update", payload);
      }
      setMessage(`已更新 ${account.name} 低余额预警线为 ${nextThreshold} USD`);
      await refresh();
      window.dispatchEvent(new Event("cms:ad-accounts-updated"));
    } catch (cause) {
      setError(toErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(account: AdAccount) {
    if (busy) return;
    const nextActive = account.is_active === false;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = { code: account.code, isActive: nextActive };
      if (demo) {
        await requestInner("/api/demo/ops-ad-accounts", {
          method: "POST",
          body: JSON.stringify({ ...payload, action: "status" }),
        });
      } else {
        await api.adAction("status", payload);
      }
      setMessage(nextActive ? `已重新启用 ${account.name}` : `已停用归档 ${account.name}`);
      await refresh();
      window.dispatchEvent(new Event("cms:ad-accounts-updated"));
    } catch (cause) {
      setError(toErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const lowCount = countLowBalanceAccounts(rows);
  const filteredRows = (rows ?? []).filter((account) =>
    `${account.code} ${account.name} ${account.platform ?? ""}`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  );

  return (
    <div className="commerce-workspace ops-ad-accounts">
      <header className="commerce-heading">
        <h1>广告户管理</h1>
        <button type="button" disabled={busy} onClick={() => open()}>
          ＋ 新增广告户
        </button>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="ok" role="status">
          {message}
        </p>
      )}
      <dialog
        className="ops-workflow-drawer"
        ref={drawer}
        aria-label="编辑广告户"
        onClose={() => setMode(null)}
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        {mode && (
          <form className="card ops-ad-account-form" onSubmit={save}>
            <h2>{mode === "edit" ? "编辑广告户" : "新增广告户"}</h2>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="grid two">
              <label className="row">
                账户编号
                <input
                  required
                  readOnly={mode === "edit"}
                  maxLength={64}
                  placeholder="例如 FB-ADS-01"
                  value={form.code}
                  onChange={(event) => setForm({ ...form, code: event.target.value })}
                />
              </label>
              <label className="row">
                账户名称
                <input
                  required
                  maxLength={128}
                  placeholder="输入广告账户名称"
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
              </label>
              <label className="row">
                所属平台
                <select
                  value={form.platform}
                  onChange={(event) => setForm({ ...form, platform: event.target.value })}
                >
                  <option value="">请选择所属平台</option>
                  {AD_PLATFORMS.map((plat) => (
                    <option key={plat} value={plat}>
                      {plat}
                    </option>
                  ))}
                  {form.platform &&
                    !(AD_PLATFORMS as readonly string[]).includes(form.platform) && (
                      <option value={form.platform}>{form.platform}</option>
                    )}
                </select>
              </label>
              <label className="row">
                低余额预警线 · USD
                <input
                  required
                  inputMode="decimal"
                  pattern="^\d+(\.\d{1,2})?$"
                  placeholder="50.00"
                  value={form.lowBalanceThresholdUsd}
                  onChange={(event) =>
                    setForm({ ...form, lowBalanceThresholdUsd: event.target.value })
                  }
                />
              </label>
              {mode === "create" && (
                <>
                  <label className="row">
                    期初日期
                    <input
                      required
                      type="date"
                      max={today}
                      value={form.openedOn}
                      onChange={(event) =>
                        setForm({ ...form, openedOn: event.target.value })
                      }
                    />
                  </label>
                  <label className="row">
                    期初余额 · USD
                    <input
                      required
                      inputMode="decimal"
                      pattern="^\d+(\.\d{1,2})?$"
                      placeholder="0.00"
                      value={form.openingUsd}
                      onChange={(event) =>
                        setForm({ ...form, openingUsd: event.target.value })
                      }
                    />
                  </label>
                </>
              )}
            </div>
            <div className="actions">
              <button type="submit" disabled={busy}>
                {busy ? "保存中…" : "保存广告户"}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => drawer.current?.close()}
              >
                取消
              </button>
            </div>
          </form>
        )}
      </dialog>

      <section className="card" aria-label="广告户列表">
        <header className="commerce-line">
          <h2>广告户列表</h2>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void refresh()}
          >
            刷新列表
          </button>
        </header>
        <div className="acct-summary">
          <span>
            已登记 <strong>{rows?.length ?? "—"}</strong> 户
          </span>
          <span className={lowCount > 0 ? "acct-low-stat is-danger" : "acct-low-stat"}>
            低余额 <strong>{rows ? lowCount : "—"}</strong> 户
          </span>
          <label>
            搜索账户
            <input
              type="search"
              value={query}
              placeholder="编号、名称或平台"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        {!rows ? (
          !error && <p role="status">正在读取广告户…</p>
        ) : !filteredRows.length ? (
          <p className="empty-state">暂无匹配的广告户。</p>
        ) : (
          <div className="acct-grid">
            {filteredRows.map((account) => {
              const isLow = isAdAccountLowBalance(account);
              const disabled = account.is_active === false;
              const savedThreshold = normalizeThresholdUsd(account.low_balance_threshold_usd);
              const draftThreshold = thresholdDrafts[account.code] ?? savedThreshold;
              const thresholdChanged = draftThreshold !== savedThreshold;

              return (
                <article
                  className="acct-card"
                  data-low={isLow}
                  data-disabled={disabled}
                  key={account.code}
                >
                  <div className="acct-card-main">
                    <div className="acct-card-head">
                      <strong>{account.name}</strong>
                      {account.platform && (
                        <span className="acct-platform-badge">{account.platform}</span>
                      )}
                      {isLow && (
                        <span className="acct-recharge-badge">
                          余额不足 · 提醒充值
                        </span>
                      )}
                      {disabled && <span className="acct-archived-badge">已停用归档</span>}
                    </div>
                    <small className="acct-meta">
                      <code>{account.code}</code> · 期初 {account.opened_on} ·{" "}
                      {account.opening_usd} USD
                    </small>
                    {account.balance_usd != null && (
                      <div className="acct-balance-row">
                        <span>当前余额</span>
                        <strong className={isLow ? "is-danger" : ""}>
                          {account.balance_usd} USD
                        </strong>
                      </div>
                    )}
                    <div className="acct-threshold-row">
                      <label>
                        <span>预警线 (USD)</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`${account.name} 低余额预警线`}
                          disabled={busy}
                          value={draftThreshold}
                          onChange={(event) =>
                            setThresholdDrafts((prev) => ({
                              ...prev,
                              [account.code]: event.target.value,
                            }))
                          }
                        />
                      </label>
                      {thresholdChanged && (
                        <button
                          type="button"
                          className="secondary acct-save-threshold"
                          disabled={busy}
                          onClick={() => void saveInlineThreshold(account)}
                        >
                          保存
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="acct-card-actions">
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      aria-label={`编辑 ${account.name}`}
                      onClick={() => open(account)}
                    >
                      编辑信息
                    </button>
                    <button
                      type="button"
                      className={disabled ? "secondary" : "text-action acct-toggle-btn"}
                      disabled={busy}
                      onClick={() => void toggleStatus(account)}
                    >
                      {disabled ? "重新启用" : "停用归档"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
