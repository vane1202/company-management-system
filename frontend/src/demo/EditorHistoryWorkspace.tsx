import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { InfoTip } from "../InfoTip";
import { Field } from "../OrderWorkspace";
import { editorNames } from "../productionGroups";
import {
  applyBaselineDrafts,
  blankEditorDraftLine,
  editorCountKeys,
  groupProductionReportsByDate,
  restoreAutoInventory,
  updateDraftLine,
  type EditorCountKey,
  type EditorDayRecord,
  type EditorDraftLine,
  type EditorSnapshot,
  type RawEditorReport,
  type SavedEditorLine,
} from "./editorFillModel";
import "./customer-fill.css";
import "./editor-history.css";

const NEW_PERSONA_OPTION = "__new_persona__";
const countLabels: Record<EditorCountKey, string> = {
  shootCount: "今日拍摄",
  editCount: "今日剪辑",
  sentToOpsCount: "今日交付",
  inventorySnapshot: "视频囤量快照",
};
const integer = (value: string) => /^\d{1,7}$/.test(value.trim());

async function request<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(path, {
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "拍剪日报操作失败");
  return data;
}

const errorText = (cause: unknown) =>
  cause instanceof Error ? cause.message : "拍剪日报操作失败";

async function loadProductionRecords(fallbackEditor = ""): Promise<EditorDayRecord[]> {
  const { reports } = await api.editorReports();
  return groupProductionReportsByDate(
    reports as unknown as RawEditorReport[],
    fallbackEditor
  );
}

async function loadProductionPersonas(): Promise<string[]> {
  try {
    return await api.editorPersonaOptions();
  } catch {
    try {
      return await api.orderPersonaOptions();
    } catch {
      return [];
    }
  }
}

export default function EditorHistoryWorkspace({
  today,
  production = false,
  editorName,
}: {
  today: string;
  production?: boolean;
  editorName?: string;
}) {
  const [editor, setEditor] = useState(production ? editorName ?? "" : "");
  const [pendingEditor, setPendingEditor] = useState<string | null>(null);
  const [view, setView] = useState<"fill" | "history">("fill");
  const [businessDate, setBusinessDate] = useState(today);
  const [lines, setLines] = useState<EditorDraftLine[]>([blankEditorDraftLine()]);
  const [customPersonaRows, setCustomPersonaRows] = useState<Record<number, boolean>>({});
  const [reviewed, setReviewed] = useState(false);
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState<EditorDayRecord | null>(null);
  const [records, setRecords] = useState<EditorDayRecord[]>([]);
  const [personaDict, setPersonaDict] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ from: "", to: "", persona: "" });
  const drawer = useRef<HTMLDialogElement>(null);
  const [draftEdit, setDraftEdit] = useState<EditorDraftLine[]>([]);

  const dirty =
    !!editing ||
    lines.some(
      (line) =>
        line.personaName.trim() ||
        line.note.trim() ||
        editorCountKeys.some((key) => line[key] !== "")
    );
  const names = lines.map((line) => line.personaName.trim()).filter(Boolean);
  const duplicate = names.length !== new Set(names).size;
  const complete =
    Boolean(editor && businessDate) &&
    businessDate <= today &&
    lines.length > 0 &&
    lines.every(
      (line) =>
        line.personaName.trim() &&
        editorCountKeys.every((key) => integer(line[key]))
    ) &&
    !duplicate;

  const sum = (key: EditorCountKey) =>
    lines.every((line) => integer(line[key]))
      ? lines.reduce((total, line) => total + Number(line[key]), 0)
      : null;

  useEffect(() => {
    let active = true;
    const identity = production
      ? editorName
        ? Promise.resolve({ editor: editorName, personas: [] as string[] })
        : api.me().then((data) => ({
            editor: data.user.displayName,
            personas: [] as string[],
          }))
      : request<{ editor: string; personas?: string[] }>("/api/demo/editor-identity");
    void identity
      .then((res) => {
        if (!active) return;
        setEditor(res.editor);
        if (res.personas?.length) setPersonaDict(res.personas);
      })
      .catch((cause) => {
        if (active) setError(errorText(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [production, editorName]);

  useEffect(() => {
    if (!editor) {
      setRecords([]);
      return;
    }
    let active = true;
    setLoading(true);
    setRecords([]);
    if (production) {
      void Promise.all([loadProductionRecords(editor), loadProductionPersonas()])
        .then(([items, dict]) => {
          if (!active) return;
          setRecords(items);
          setPersonaDict(dict);
        })
        .catch((cause) => {
          if (active) setError(errorText(cause));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      void request<{ records: EditorDayRecord[]; personas?: string[] }>(
        "/api/demo/editor-history"
      )
        .then((data) => {
          if (!active) return;
          setRecords(data.records);
          if (data.personas?.length) setPersonaDict(data.personas);
        })
        .catch((cause) => {
          if (active) setError(errorText(cause));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
    };
  }, [editor, production]);

  function resetForm(nextDate = today) {
    setLines([blankEditorDraftLine()]);
    setCustomPersonaRows({});
    setBusinessDate(nextDate);
    setEditing(null);
    setReason("");
    setReviewed(false);
  }

  async function selectEditor(next: string) {
    if (!next) {
      setEditor("");
      resetForm();
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await request<{ personas?: string[] }>("/api/demo/editor-identity", {
        editor: next,
      });
      setEditor(next);
      if (data.personas?.length) setPersonaDict(data.personas);
      setPendingEditor(null);
      setNotice("");
      resetForm();
      setFilters({ from: "", to: "", persona: "" });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  function choose(next: string) {
    if (next === editor) return;
    if (dirty) setPendingEditor(next);
    else void selectEditor(next);
  }

  function navigate(next: "fill" | "history") {
    setView(next);
  }

  const currentRecords = useMemo(
    () => [...records].sort((a, b) => b.businessDate.localeCompare(a.businessDate)),
    [records]
  );

  const latestByPersona = useMemo(() => {
    const map = new Map<string, SavedEditorLine>();
    for (const record of currentRecords) {
      if (record.businessDate >= businessDate) continue;
      for (const line of record.lines) {
        const key = line.personaName.trim();
        if (key && !map.has(key)) map.set(key, line);
      }
    }
    return map;
  }, [currentRecords, businessDate]);

  const latestDate = useMemo(
    () => currentRecords.find((record) => record.businessDate < businessDate)?.businessDate,
    [currentRecords, businessDate]
  );
  const latestLines = useMemo(
    () =>
      latestDate
        ? currentRecords
            .filter((record) => record.businessDate === latestDate)
            .flatMap((record) => record.lines)
        : [],
    [currentRecords, latestDate]
  );

  const resolveBaseline = (personaName: string) =>
    latestByPersona.get(personaName.trim())?.inventorySnapshot;

  function update(index: number, patch: Partial<EditorDraftLine>) {
    setLines((prev) =>
      prev.map((line, item) =>
        item === index ? updateDraftLine(line, patch, resolveBaseline) : line
      )
    );
    setReviewed(false);
  }

  function removeLine(index: number) {
    setLines((prev) => prev.filter((_, item) => item !== index));
    setCustomPersonaRows((prev) => {
      const next: Record<number, boolean> = {};
      for (const [k, v] of Object.entries(prev)) {
        const idx = Number(k);
        if (idx < index && v) next[idx] = true;
        else if (idx > index && v) next[idx - 1] = true;
      }
      return next;
    });
    setReviewed(false);
  }

  function applyBaseline() {
    if (!latestLines.length) return;
    setLines((current) => applyBaselineDrafts(current, latestLines, resolveBaseline));
    setCustomPersonaRows({});
    setReviewed(false);
  }

  function openRecord(record: EditorDayRecord) {
    setEditing(record);
    setDraftEdit(
      record.lines.map((line) => ({
        ...line,
        shootCount: String(line.shootCount ?? ""),
        editCount: String(line.editCount ?? ""),
        sentToOpsCount: String(line.sentToOpsCount ?? ""),
        inventorySnapshot: String(line.inventorySnapshot ?? ""),
        note: String(line.note ?? ""),
        inventoryMode: "manual",
      }))
    );
    setReason("");
    setError("");
    setNotice("");
    drawer.current?.showModal();
  }

  async function saveCorrection() {
    if (
      !editing ||
      busy ||
      ((!production || editing.version !== undefined) && !reason.trim()) ||
      !draftEdit.every((line) => editorCountKeys.every((key) => integer(line[key])))
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (production) {
        for (const line of draftEdit) {
          await api.saveEditor({
            personaName: line.personaName,
            shootCount: Number(line.shootCount),
            editCount: Number(line.editCount),
            sentToOpsCount: Number(line.sentToOpsCount),
            inventorySnapshot: Number(line.inventorySnapshot),
            note: line.note.trim(),
            businessDate: editing.businessDate,
            editorName: editing.editorName || null,
            reportId: line.reportId || editing.id,
            ...(line.version !== undefined
              ? { editVersion: line.version, editReason: reason.trim() }
              : editing.version !== undefined
                ? { editVersion: editing.version, editReason: reason.trim() }
                : {}),
          });
        }
        setNotice("历史日报已更新，修改记录已留痕。");
        try {
          setRecords(await loadProductionRecords(editor));
        } catch {
          setNotice("历史日报已更新，刷新列表后可核对。");
        }
      } else {
        const data = await request<{ records: EditorDayRecord[]; personas?: string[] }>(
          "/api/demo/editor-history",
          {
            id: editing.id,
            version: editing.version,
            businessDate: editing.businessDate,
            lines: draftEdit.map((line) => ({
              personaName: line.personaName,
              shootCount: line.shootCount,
              editCount: line.editCount,
              sentToOpsCount: line.sentToOpsCount,
              inventorySnapshot: line.inventorySnapshot,
              note: line.note.trim(),
            })),
            reason: reason.trim(),
          }
        );
        setRecords(data.records);
        if (data.personas?.length) setPersonaDict(data.personas);
        setNotice("历史日报已更新，修改前后内容及备注已留存。");
      }
      drawer.current?.close();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!complete || busy || !reviewed) return;
    setBusy(true);
    setError("");
    if (production) {
      const failed: EditorDraftLine[] = [];
      const errors: string[] = [];
      for (const line of lines) {
        try {
          await api.saveEditor({
            personaName: line.personaName.trim(),
            shootCount: Number(line.shootCount),
            editCount: Number(line.editCount),
            sentToOpsCount: Number(line.sentToOpsCount),
            inventorySnapshot: Number(line.inventorySnapshot),
            note: line.note.trim(),
            businessDate,
            editorName: editor,
          });
        } catch (cause) {
          failed.push(line);
          errors.push(`${line.personaName}：${errorText(cause)}`);
        }
      }
      const savedCount = lines.length - failed.length;
      setNotice(`已成功提交 ${savedCount} 条人设日报。`);
      if (failed.length) {
        setLines(failed);
        setReviewed(false);
        setError(errors.join("；"));
      } else {
        resetForm(businessDate);
        setView("history");
      }
      try {
        const [freshRecords, freshDict] = await Promise.all([
          loadProductionRecords(editor),
          loadProductionPersonas(),
        ]);
        setRecords(freshRecords);
        setPersonaDict(freshDict);
      } catch {
        setNotice(`已成功提交 ${savedCount} 条人设日报，历史列表暂未刷新。`);
      } finally {
        setBusy(false);
      }
      return;
    }

    try {
      const data = await request<{ records: EditorDayRecord[]; personas?: string[] }>(
        "/api/demo/editor-history",
        {
          businessDate,
          lines: lines.map((line) => ({
            personaName: line.personaName.trim(),
            shootCount: line.shootCount,
            editCount: line.editCount,
            sentToOpsCount: line.sentToOpsCount,
            inventorySnapshot: line.inventorySnapshot,
            note: line.note.trim(),
          })),
          reason: "",
        }
      );
      setRecords(data.records);
      if (data.personas?.length) setPersonaDict(data.personas);
      setNotice("日报已登记，可在历史记录与修改中查看。仅保存在当前浏览器会话。");
      resetForm(businessDate);
      setView("history");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const recordPersonas = useMemo(
    () =>
      records
        .flatMap((record) => record.lines.map((line) => line.personaName.trim()))
        .filter(Boolean),
    [records]
  );

  const personaOptions = useMemo(() => {
    const merged = new Set<string>([
      ...personaDict,
      ...recordPersonas,
      ...latestLines.map((l) => l.personaName.trim()).filter(Boolean),
    ]);
    return [...merged].sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
  }, [personaDict, recordPersonas, latestLines]);

  const filterPersonas = useMemo(
    () => [...new Set(recordPersonas)].sort((a, b) => a.localeCompare(b, "zh-Hans-CN")),
    [recordPersonas]
  );

  const visible = useMemo(
    () =>
      records.filter(
        (record) =>
          (!filters.from || record.businessDate >= filters.from) &&
          (!filters.to || record.businessDate <= filters.to) &&
          (!filters.persona ||
            record.lines.some((line) => line.personaName === filters.persona))
      ),
    [records, filters]
  );

  const visibleRowCount = useMemo(
    () =>
      visible.reduce(
        (sumCount, record) =>
          sumCount +
          record.lines.filter(
            (line) => !filters.persona || line.personaName === filters.persona
          ).length,
        0
      ),
    [visible, filters.persona]
  );

  const submittedTodayCount = new Set(
    records
      .filter((record) => record.businessDate === today)
      .flatMap((record) => record.lines.map((line) => line.personaName))
  ).size;

  const submittedForDate = useMemo(
    () => records.find((record) => record.businessDate === businessDate) ?? null,
    [records, businessDate]
  );

  return (
    <div className="editor-fill ed-workspace">
      <section className="editor-bar">
        <div>
          <h1>
            翠管家 · 拍剪工作台{" "}
            <InfoTip
              label="库存口径"
              text="库存快照按人设填写截至当日的总存量，不按天累加。"
            />
          </h1>
          <span className="ed-badge">
            {loading
              ? "正在读取"
              : submittedTodayCount
                ? `今日已提交 ${submittedTodayCount} 个人设`
                : "今日待填报"}
          </span>
        </div>
        {production ? (
          <strong>{editor || "—"}</strong>
        ) : (
          <Field label="当前拍剪师">
            <select
              aria-label="拍剪师"
              disabled={busy}
              value={editor}
              onChange={(event) => choose(event.target.value)}
            >
              <option value="">请选择拍剪师</option>
              {editorNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </section>

      {pendingEditor !== null && (
        <div className="card" role="alert">
          <p>切换拍剪师会放弃尚未保存的填写。</p>
          <div className="actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => void selectEditor(pendingEditor)}
            >
              确认切换并清空
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setPendingEditor(null)}
            >
              保留当前拍剪师
            </button>
          </div>
        </div>
      )}

      <nav className="ed-tabs" aria-label="拍剪工作台导航">
        <button
          type="button"
          className="secondary"
          aria-pressed={view === "fill"}
          disabled={busy}
          onClick={() => navigate("fill")}
        >
          今日填报
        </button>
        <button
          type="button"
          className="secondary"
          aria-pressed={view === "history"}
          disabled={busy}
          onClick={() => navigate("history")}
        >
          历史记录与修改 ({records.length} 天)
        </button>
      </nav>

      {error && !editing && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}

      {!editor ? (
        <section className="card ed-pick-card" aria-label="快捷选择拍剪师">
          <h2>请选择本次填报的拍剪师</h2>
          <p className="ed-pick-hint">
            {production
              ? "当前账号暂未绑定默认拍剪师，请选择或联系管理员配置。"
              : "点击姓名直接进入「今日填报」与本人历史记录，随时可在右上角切换。"}
          </p>
          {!production && (
            <div className="ed-pick-buttons">
              {editorNames.map((name) => (
                <button
                  key={name}
                  type="button"
                  disabled={busy}
                  onClick={() => void selectEditor(name)}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
        </section>
      ) : loading ? (
        <p role="status">正在读取本人填报历史…</p>
      ) : view === "history" ? (
        <section
          className="card editor-report-history"
          aria-label="本人拍剪填报历史"
        >
          <div className="ed-history-bar">
            <div className="ed-date-range" role="group" aria-label="日期区间">
              <label className="ed-range-field">
                <span>开始日期</span>
                <input
                  type="date"
                  aria-label="开始日期"
                  max={filters.to || today}
                  value={filters.from}
                  onChange={(event) =>
                    setFilters({ ...filters, from: event.target.value })
                  }
                />
              </label>
              <span className="ed-range-sep" aria-hidden="true">
                至
              </span>
              <label className="ed-range-field">
                <span>结束日期</span>
                <input
                  type="date"
                  aria-label="结束日期"
                  min={filters.from}
                  max={today}
                  value={filters.to}
                  onChange={(event) =>
                    setFilters({ ...filters, to: event.target.value })
                  }
                />
              </label>
              {(filters.from || filters.to) && (
                <button
                  type="button"
                  className="text-action"
                  onClick={() => setFilters({ ...filters, from: "", to: "" })}
                >
                  重置日期
                </button>
              )}
            </div>
            <span className="ed-history-meta">
              共 <b>{visible.length}</b> 天 · <b>{visibleRowCount}</b> 条人设记录
            </span>
          </div>

          <div className="ed-pills" role="group" aria-label="人设筛选">
            {["", ...filterPersonas].map((persona) => (
              <button
                type="button"
                key={persona}
                className="secondary"
                aria-pressed={filters.persona === persona}
                onClick={() => setFilters({ ...filters, persona })}
              >
                {persona || "全部人设"}
              </button>
            ))}
          </div>

          <div className="ed-grid-table-wrap">
            <table className="ed-grid-table" aria-label="拍剪历史日报">
              <thead>
                <tr>
                  <th scope="col" className="ed-sticky-col">
                    业务日 / 人设
                  </th>
                  <th scope="col">今日拍摄</th>
                  <th scope="col">今日剪辑</th>
                  <th scope="col">今日交付</th>
                  <th scope="col">囤量快照</th>
                  <th scope="col">备注</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {visible.flatMap((record) =>
                  record.lines
                    .filter(
                      (line) =>
                        !filters.persona || line.personaName === filters.persona
                    )
                    .map((line) => (
                      <tr key={record.id + ":" + line.personaName}>
                        <th scope="row" className="ed-sticky-col">
                          <span className="ed-cell-date">{record.businessDate}</span>
                          <strong className="ed-cell-persona">
                            {line.personaName}
                          </strong>
                        </th>
                        {editorCountKeys.map((key) => (
                          <td
                            key={key}
                            className={
                              key === "sentToOpsCount" ? "ed-delivery-cell" : ""
                            }
                          >
                            {line[key] ?? "—"}
                          </td>
                        ))}
                        <td className="ed-note-cell">{line.note || "—"}</td>
                        <td>
                          <button
                            type="button"
                            className="text-action"
                            onClick={() => openRecord(record)}
                          >
                            修改 ›
                          </button>
                        </td>
                      </tr>
                    ))
                )}
              </tbody>
            </table>
          </div>
          {!visible.length && (
            <p className="empty-state">该范围没有本人填报记录。</p>
          )}
        </section>
      ) : (
        <div className="editor-daily-wrap">
          <div className="card ed-toolbar ed-date-toolbar">
            <Field label="业务日">
              <input
                required
                aria-label="业务日"
                type="date"
                max={today}
                value={businessDate}
                onChange={(event) => {
                  setBusinessDate(event.target.value);
                  setReviewed(false);
                }}
              />
            </Field>
            {submittedForDate ? (
              <span className="ed-badge">
                {businessDate === today ? "今日已提交" : `${businessDate} 已提交`}
                {submittedForDate.version !== undefined
                  ? ` · 版本 v${submittedForDate.version}`
                  : ""}
              </span>
            ) : (
              <div className="ed-toolbar-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={!latestLines.length || busy}
                  onClick={applyBaseline}
                >
                  {production
                    ? "带出上次人设与库存基准"
                    : "带出昨日人设与库存基准"}
                </button>
                <button
                  type="button"
                  disabled={busy || lines.length >= 20}
                  onClick={() => {
                    setLines([...lines, blankEditorDraftLine()]);
                    setReviewed(false);
                  }}
                >
                  ＋ 添加人设行
                </button>
              </div>
            )}
          </div>

          {submittedForDate ? (
            <section
              className="card ed-submitted-card"
              aria-label="已提交日报防呆回显"
            >
              <header className="ed-submitted-head">
                <div>
                  <h2>
                    {businessDate === today
                      ? "今日日报已提交"
                      : `${businessDate} 日报已提交`}
                  </h2>
                  <p className="ed-submitted-sub">
                    为防止重复提交，已锁定该日空白表单。如需调整数据或备注，请点击下方「
                    {businessDate === today ? "修改今日日报" : "修改该日日报"}」。
                  </p>
                </div>
                {submittedForDate.version !== undefined && (
                  <span className="ed-version-pill">
                    版本 v{submittedForDate.version}
                  </span>
                )}
              </header>

              <div className="ed-submitted-totals">
                <span>
                  人设数 <b>{submittedForDate.lines.length}</b> 个
                </span>
                <span>
                  合计拍摄{" "}
                  <b>
                    {submittedForDate.lines.reduce(
                      (acc, l) => acc + (l.shootCount ?? 0),
                      0
                    )}
                  </b>{" "}
                  条
                </span>
                <span>
                  合计剪辑{" "}
                  <b>
                    {submittedForDate.lines.reduce(
                      (acc, l) => acc + (l.editCount ?? 0),
                      0
                    )}
                  </b>{" "}
                  条
                </span>
                <span>
                  合计交付{" "}
                  <b>
                    {submittedForDate.lines.reduce(
                      (acc, l) => acc + (l.sentToOpsCount ?? 0),
                      0
                    )}
                  </b>{" "}
                  条
                </span>
              </div>

              <div className="ed-submitted-lines">
                {submittedForDate.lines.map((line) => (
                  <article className="ed-submitted-item" key={line.personaName}>
                    <div className="ed-submitted-item-head">
                      <strong>{line.personaName}</strong>
                      <span className="ed-submitted-stock">
                        囤量快照 <b>{line.inventorySnapshot ?? "—"}</b>
                      </span>
                    </div>
                    <div className="ed-submitted-nums">
                      <span>
                        今日拍摄 <b>{line.shootCount ?? "—"}</b>
                      </span>
                      <span>
                        今日剪辑 <b>{line.editCount ?? "—"}</b>
                      </span>
                      <span>
                        今日交付 <b>{line.sentToOpsCount ?? "—"}</b>
                      </span>
                      <span>
                        视频囤量 <b>{line.inventorySnapshot ?? "—"}</b>
                      </span>
                    </div>
                    {line.note && (
                      <p className="ed-submitted-note">备注：{line.note}</p>
                    )}
                  </article>
                ))}
              </div>

              <div className="ed-submitted-actions">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => openRecord(submittedForDate)}
                >
                  {businessDate === today ? "修改今日日报" : "修改该日日报"}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => navigate("history")}
                >
                  查看全部历史
                </button>
              </div>
            </section>
          ) : (
            <form
              className="editor-daily-form"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <fieldset className="ed-lines" disabled={busy}>
                {lines.map((line, index) => {
                  const name = line.personaName.trim();
                  const missing = editorCountKeys.find((key) => !integer(line[key]));
                  const issue = !name
                    ? "请选择人设"
                    : names.filter((value) => value === name).length > 1
                      ? "人设名称重复"
                      : missing
                        ? `请补全${countLabels[missing]}`
                        : "";
                  const baseline = resolveBaseline(name);
                  const isCustom =
                    Boolean(customPersonaRows[index]) ||
                    (Boolean(name) && !personaOptions.includes(name));
                  const personaSelectOptions = personaOptions;

                  return (
                    <section
                      className="line-card"
                      key={index}
                      data-warning={!!issue}
                    >
                      <header className="ed-line-head">
                        <div className="ed-line-title">
                          <strong>人设 #{index + 1}</strong>
                          <span className="ed-badge" data-warning={!!issue}>
                            {issue || "填写完整"}
                          </span>
                        </div>
                        {lines.length > 1 && (
                          <button
                            type="button"
                            className="text-action ed-remove-btn"
                            onClick={() => removeLine(index)}
                          >
                            移除
                          </button>
                        )}
                      </header>

                      <div className="ed-persona-row">
                        <label className="row">
                          <span className="ed-field-label">
                            人设／主页 <em className="ed-req">*</em>
                          </span>
                          {isCustom ? (
                            <div className="ed-custom-persona">
                              <input
                                required
                                aria-label={`第 ${index + 1} 个人设`}
                                maxLength={128}
                                placeholder="输入新人设 / 主页名称"
                                value={line.personaName}
                                onChange={(event) =>
                                  update(index, { personaName: event.target.value })
                                }
                              />
                              <button
                                type="button"
                                className="secondary"
                                onClick={() => {
                                  setCustomPersonaRows((prev) => ({
                                    ...prev,
                                    [index]: false,
                                  }));
                                  if (!personaSelectOptions.includes(line.personaName.trim())) {
                                    update(index, { personaName: "" });
                                  }
                                }}
                              >
                                返回字典
                              </button>
                            </div>
                          ) : (
                            <select
                              required
                              aria-label={`第 ${index + 1} 个人设`}
                              value={line.personaName}
                              onChange={(event) => {
                                const val = event.target.value;
                                if (val === NEW_PERSONA_OPTION) {
                                  setCustomPersonaRows((prev) => ({
                                    ...prev,
                                    [index]: true,
                                  }));
                                  update(index, { personaName: "" });
                                } else {
                                  update(index, { personaName: val });
                                }
                              }}
                            >
                              <option value="">请选择人设／主页</option>
                              {personaSelectOptions.map((option) => (
                                <option key={option} value={option}>
                                  {option}
                                </option>
                              ))}
                              <option value={NEW_PERSONA_OPTION}>
                                ＋ 手动新增人设…
                              </option>
                            </select>
                          )}
                        </label>
                      </div>

                      <div className="ed-numbers">
                        {editorCountKeys.map((key) => (
                          <label className="row ed-num-field" key={key}>
                            <span className="ed-num-label">
                              <span>
                                {countLabels[key]} <em className="ed-req">*</em>
                              </span>
                              {key === "inventorySnapshot" && (
                                <span className="ed-inv-tags">
                                  {baseline !== undefined && baseline !== null && (
                                    <span className="ed-base-tag">
                                      上次 {baseline}
                                    </span>
                                  )}
                                  {line.inventoryMode === "auto" && (
                                    <span className="ed-calc-tag is-auto">
                                      自动推算
                                    </span>
                                  )}
                                  {line.inventoryMode === "manual" && (
                                    <>
                                      <span className="ed-calc-tag is-manual">
                                        手动覆盖
                                      </span>
                                      {baseline !== undefined &&
                                        baseline !== null && (
                                          <button
                                            type="button"
                                            className="ed-restore-btn"
                                            onClick={() => {
                                              setLines((prev) =>
                                                prev.map((item, idx) =>
                                                  idx === index
                                                    ? restoreAutoInventory(
                                                        item,
                                                        baseline
                                                      )
                                                    : item
                                                )
                                              );
                                              setReviewed(false);
                                            }}
                                          >
                                            恢复推算
                                          </button>
                                        )}
                                    </>
                                  )}
                                </span>
                              )}
                            </span>
                            <input
                              required
                              aria-label={`第 ${index + 1} 个${countLabels[key]}`}
                              placeholder="0"
                              inputMode="numeric"
                              pattern="[0-9]{1,7}"
                              value={line[key]}
                              onChange={(event) =>
                                update(index, { [key]: event.target.value })
                              }
                            />
                          </label>
                        ))}
                      </div>

                      <label className="row ed-note-field">
                        <span>备注（选填）</span>
                        <input
                          type="text"
                          aria-label={`第 ${index + 1} 个备注`}
                          maxLength={500}
                          placeholder="备注（选填），例如素材调整、交接说明"
                          value={line.note}
                          onChange={(event) =>
                            update(index, { note: event.target.value })
                          }
                        />
                      </label>
                    </section>
                  );
                })}
              </fieldset>

              <div className="card ed-sticky-submit submit-bar">
                <span className="ed-submit-summary">
                  合计拍摄 <b>{sum("shootCount") ?? "—"}</b> · 剪辑{" "}
                  <b>{sum("editCount") ?? "—"}</b> · 交付{" "}
                  <b>{sum("sentToOpsCount") ?? "—"}</b>
                </span>
                <div className="ed-submit-actions">
                  <label>
                    <input
                      type="checkbox"
                      checked={reviewed}
                      disabled={busy}
                      onChange={(event) => setReviewed(event.target.checked)}
                    />{" "}
                    已核对无误
                  </label>
                  <button
                    type="submit"
                    disabled={busy || !complete || !reviewed}
                  >
                    {busy ? "提交中…" : "提交今日日报"}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      )}

      <dialog
        className="ed-drawer"
        ref={drawer}
        aria-label="修改历史日报"
        onClose={() => {
          setEditing(null);
          setError("");
        }}
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        {editing && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void saveCorrection();
            }}
          >
            <header className="ed-toolbar">
              <h2>修改历史日报</h2>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => drawer.current?.close()}
              >
                关闭
              </button>
            </header>
            <p className="ed-drawer-meta">
              {editing.businessDate}
              {editing.version !== undefined ? ` · 版本 v${editing.version}` : ""}
            </p>
            {draftEdit.map((line, index) => (
              <fieldset
                className="line-card"
                key={line.personaName}
                disabled={busy}
              >
                <legend>{line.personaName}</legend>
                <div className="ed-numbers">
                  {editorCountKeys.map((key) => (
                    <label className="row ed-num-field" key={key}>
                      <span className="ed-num-label">
                        <span>
                          {countLabels[key]} <em className="ed-req">*</em>
                        </span>
                      </span>
                      <input
                        required
                        aria-label={`${line.personaName} ${countLabels[key]}`}
                        placeholder="0"
                        inputMode="numeric"
                        pattern="[0-9]{1,7}"
                        value={line[key]}
                        onChange={(event) =>
                          setDraftEdit((current) =>
                            current.map((item, i) =>
                              i === index
                                ? { ...item, [key]: event.target.value }
                                : item
                            )
                          )
                        }
                      />
                    </label>
                  ))}
                </div>
                <label className="row ed-note-field">
                  <span>备注（选填）</span>
                  <input
                    type="text"
                    aria-label={`${line.personaName} 备注`}
                    maxLength={500}
                    placeholder="备注（选填）"
                    value={line.note}
                    onChange={(event) =>
                      setDraftEdit((current) =>
                        current.map((item, i) =>
                          i === index
                            ? { ...item, note: event.target.value }
                            : item
                        )
                      )
                    }
                  />
                </label>
              </fieldset>
            ))}
            {(!production || editing.version !== undefined) && (
              <Field label="修改原因">
                <textarea
                  required
                  maxLength={300}
                  placeholder="请简要说明修改原因，将计入修改留痕"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={
                busy ||
                ((!production || editing.version !== undefined) && !reason.trim())
              }
            >
              {busy ? "保存中…" : "保存修改"}
            </button>
            {!production && (
              <details className="ed-history-audit">
                <summary>修改留痕 · {editing.history.length} 条</summary>
                {editing.history.map((item, index) => (
                  <section key={index} className="editor-change">
                    <p>
                      {item.at.replace("T", " ").slice(0, 19)} UTC · {item.actor}
                    </p>
                    <p>{item.reason}</p>
                    {item.before && (
                      <SnapshotBlock title="修改前" snapshot={item.before} />
                    )}
                    <SnapshotBlock
                      title={item.before ? "修改后" : "登记内容"}
                      snapshot={item.after}
                    />
                  </section>
                ))}
              </details>
            )}
          </form>
        )}
      </dialog>
    </div>
  );
}

function SnapshotBlock({
  title,
  snapshot,
}: {
  title: string;
  snapshot: EditorSnapshot;
}) {
  return (
    <div className="editor-snapshot">
      <b>
        {title} · {snapshot.businessDate}
      </b>
      {snapshot.lines.map((line) => (
        <p key={line.personaName}>
          {line.personaName}：拍摄{line.shootCount}、剪辑{line.editCount}、今日交付
          {line.sentToOpsCount}、囤量{line.inventorySnapshot}
          {line.note ? "；" + line.note : ""}
        </p>
      ))}
    </div>
  );
}
