import { useEffect, useState } from "react";
import { InfoTip } from "../InfoTip";
import {
  invalidReasonLabels,
  shareLabel,
  sourceAdLabel,
  type InvalidFact,
  type SourceAdSummary,
} from "./assessmentFoundation";
import {
  invalidReasons,
  officialInvalidCustomers,
  useCustomerCrm,
} from "./customerCrm";

function matchesAd(selected: string, id?: string) {
  if (!selected) return true;
  const value = (id || "").trim();
  return selected === "__missing__" ? !value : value === selected;
}

export default function InvalidLeadFacts({ today }: { today: string }) {
  const [rows, setRows] = useState<InvalidFact[] | null>(null);
  const [sourceAds, setSourceAds] = useState<SourceAdSummary[]>([]);
  const [adAccount, setAdAccount] = useState("");
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState("");
  const crm = useCustomerCrm(today);
  const confirmed = officialInvalidCustomers(crm.state).filter(
    (customer) =>
      !customer.sample &&
      sourceAds.some((ad) => ad.adAccountId === customer.adAccountId) &&
      matchesAd(adAccount, customer.adAccountId)
  );
  const pending = crm.state.reviews.filter(
    (review) =>
      review.status === "pending" &&
      crm.state.customers.some(
        (customer) =>
          customer.id === review.customerId &&
          !customer.sample &&
          sourceAds.some((ad) => ad.adAccountId === customer.adAccountId)
      )
  ).length;

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/assessment/foundation", {
      signal: controller.signal,
      cache: "no-store",
      credentials: "include",
    })
      .then(async (response) => {
        if (response.status === 401 || response.status === 403) {
          setHidden(true);
          return;
        }
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (String(body.error || "").includes("不能查看")) {
            setHidden(true);
            return;
          }
          throw Error(body.error || "无效粉原因暂不可用");
        }
        if (body.view !== "invalid") {
          setHidden(true);
          return;
        }
        setHidden(false);
        setRows(body.invalid ?? []);
        setSourceAds(body.sourceAds ?? []);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "无效粉原因暂不可用");
        }
      });
    return () => controller.abort();
  }, []);

  if (hidden) return null;

  const options = [...new Set(sourceAds.map((row) => row.adAccountId))];
  const visibleAds = sourceAds.filter((row) => matchesAd(adAccount, row.adAccountId));
  const visibleRows = (rows ?? []).filter((row) =>
    matchesAd(adAccount, row.sourceAdAccountId)
  );

  return (
    <section className="oa-panel oa-invalid-facts" aria-label="下粉与无效粉归因">
      <div className="oa-panel-heading">
        <h2>
          下粉广告户{" "}
          <InfoTip
            label="下粉广告户口径"
            text="按客户登记当时的下粉广告户汇总，未记录显示来源待补，不按客服或主页回填。需求转化＝明确需求人数÷正常沟通人数；主管未确认的无效粉不计入，也不对应广告消耗。"
          />
        </h2>
        {options.length > 0 && (
          <label className="oa-sort">
            广告户
            <select
              aria-label="下粉广告户筛选"
              value={adAccount}
              onChange={(event) => setAdAccount(event.target.value)}
            >
              <option value="">全部广告户</option>
              {options.map((id) => (
                <option key={id || "__missing__"} value={id || "__missing__"}>
                  {sourceAdLabel(id)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {visibleAds.length ? (
        visibleAds.map((row) => (
          <article className="oa-group-row" key={row.adAccountId || "missing"}>
            <div className="oa-group-name">
              <strong>{sourceAdLabel(row.adAccountId)}</strong>
              <small>
                承接 {row.received} 人 · 正常沟通 {row.replied} 人
              </small>
            </div>
            <div>
              <span>需求转化</span>
              <b>{row.replied ? shareLabel(row.qualified, row.replied) : "正常沟通为0"}</b>
            </div>
            <div>
              <span>{invalidReasonLabels.no_chinese}</span>
              <b>{row.no_chinese}</b>
            </div>
            <div>
              <span>{invalidReasonLabels.misclick}</span>
              <b>{row.misclick}</b>
            </div>
            <div>
              <span>{invalidReasonLabels.obscene}</span>
              <b>{row.obscene}</b>
            </div>
            <div>
              <span>待补原因</span>
              <b>{row.unspecified}</b>
            </div>
          </article>
        ))
      ) : (
        <p className="oa-empty-inline">暂无按广告户关联的下粉承接记录。</p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="oa-panel-heading oa-sub-heading">
        <h2>
          无效粉原因{" "}
          <InfoTip
            label="无效粉原因口径"
            text="展示已关联下粉广告户并区分原因的无效粉分布，仅作投放质量参考，不用于评价客服。"
          />
        </h2>
        <span>投放质量参考</span>
      </div>
      {visibleRows.length ? (
        visibleRows.map((row) => (
          <article
            className="oa-group-row"
            key={row.businessDate + row.pageName + (row.sourceAdAccountId || "")}
          >
            <div className="oa-group-name">
              <strong>{row.pageName}</strong>
              <small>
                {row.businessDate} · 下粉广告户 {sourceAdLabel(row.sourceAdAccountId)} · 承接{" "}
                {row.received} 人
              </small>
            </div>
            <div>
              <span>{invalidReasonLabels.no_chinese}</span>
              <b>{row.no_chinese}</b>
            </div>
            <div>
              <span>{invalidReasonLabels.misclick}</span>
              <b>{row.misclick}</b>
            </div>
            <div>
              <span>{invalidReasonLabels.obscene}</span>
              <b>{row.obscene}</b>
            </div>
            <div>
              <span>待补原因</span>
              <b>{row.unspecified}</b>
            </div>
          </article>
        ))
      ) : (
        <p className="oa-empty-inline">暂无已区分原因的无效粉记录。</p>
      )}

      <div className="oa-panel-heading oa-sub-heading">
        <h2>
          主管已确认{" "}
          <InfoTip
            label="主管确认口径"
            text="只有客服主管确认后的客户才会进入无效客资池；待复核申请不会改变此数量，也不计入客服考核。"
          />
        </h2>
        <span>待复核 {pending} 条</span>
      </div>
      {confirmed.length ? (
        confirmed.map((customer) => (
          <article className="oa-group-row" key={customer.id}>
            <div className="oa-group-name">
              <strong>{customer.name}</strong>
              <small>
                {customer.employeeName} · {customer.createdOn} · 下粉广告户{" "}
                {sourceAdLabel(customer.adAccountId)}
              </small>
            </div>
            <div>
              <span>原因</span>
              <b>
                {
                  invalidReasons[
                    crm.state.reviews
                      .filter((review) => review.customerId === customer.id)
                      .at(-1)?.reason || "no_chinese"
                  ]
                }
              </b>
            </div>
          </article>
        ))
      ) : (
        <p className="oa-empty-inline">暂无主管已确认的无效客资。</p>
      )}
    </section>
  );
}
