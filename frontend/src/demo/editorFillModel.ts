import type { editorFields } from "../dailyDetail";

export type EditorCountKey = keyof typeof editorFields;
export const editorCountKeys: readonly EditorCountKey[] = [
  "shootCount",
  "editCount",
  "sentToOpsCount",
  "inventorySnapshot",
];

export type InventoryMode = "none" | "auto" | "manual";

export type EditorDraftLine = Record<EditorCountKey, string> & {
  personaName: string;
  note: string;
  inventoryMode: InventoryMode;
  reportId?: string;
  version?: number;
};

export type SavedEditorLine = Record<EditorCountKey, number | null> & {
  personaName: string;
  note: string;
  reportId?: string;
  version?: number;
};

export type EditorSnapshot = {
  businessDate: string;
  lines: SavedEditorLine[];
};

export type EditorDayRecord = EditorSnapshot & {
  id: string;
  editorName: string;
  version?: number;
  sample: boolean;
  updatedAt: string;
  history: {
    at: string;
    actor: string;
    action: string;
    reason: string;
    before: EditorSnapshot | null;
    after: EditorSnapshot;
  }[];
};

export function blankEditorDraftLine(): EditorDraftLine {
  return {
    personaName: "",
    shootCount: "",
    editCount: "",
    sentToOpsCount: "",
    inventorySnapshot: "",
    note: "",
    inventoryMode: "none",
  };
}

function parseNonNegInt(value: string): number {
  const trimmed = value.trim();
  return /^\d{1,7}$/.test(trimmed) ? Number(trimmed) : 0;
}

/**
 * Compute inventory snapshot automatically as max(0, baseline + editCount - sentToOpsCount).
 */
export function computeAutoInventory(
  baseline: number | null | undefined,
  editCount: string,
  sentToOpsCount: string
): string {
  if (baseline == null || !Number.isFinite(baseline)) return "";
  const next = Math.max(0, Math.round(baseline) + parseNonNegInt(editCount) - parseNonNegInt(sentToOpsCount));
  return String(next);
}

/**
 * Update a draft line while preserving manual inventory overrides and auto-calculating when unlocked.
 */
export function updateDraftLine(
  line: EditorDraftLine,
  patch: Partial<EditorDraftLine>,
  resolveBaseline: (personaName: string) => number | null | undefined
): EditorDraftLine {
  const next: EditorDraftLine = { ...line, ...patch };
  if (patch.inventorySnapshot !== undefined) {
    return { ...next, inventoryMode: "manual" };
  }
  const base = resolveBaseline(next.personaName.trim());
  if (patch.personaName !== undefined) {
    if (next.inventoryMode !== "manual") {
      if (base != null && Number.isFinite(base)) {
        return {
          ...next,
          inventorySnapshot: computeAutoInventory(base, next.editCount, next.sentToOpsCount),
          inventoryMode: "auto",
        };
      }
      if (line.inventoryMode === "auto") {
        return { ...next, inventorySnapshot: "", inventoryMode: "none" };
      }
    }
    return next;
  }
  if ((patch.editCount !== undefined || patch.sentToOpsCount !== undefined) && next.inventoryMode !== "manual") {
    if (base != null && Number.isFinite(base)) {
      return {
        ...next,
        inventorySnapshot: computeAutoInventory(base, next.editCount, next.sentToOpsCount),
        inventoryMode: "auto",
      };
    }
  }
  return next;
}

/**
 * Re-enable auto inventory calculation for a line using its previous baseline.
 */
export function restoreAutoInventory(
  line: EditorDraftLine,
  baseline: number | null | undefined
): EditorDraftLine {
  if (baseline == null || !Number.isFinite(baseline)) {
    return { ...line, inventoryMode: "none" };
  }
  return {
    ...line,
    inventorySnapshot: computeAutoInventory(baseline, line.editCount, line.sentToOpsCount),
    inventoryMode: "auto",
  };
}

/**
 * Merge yesterday/latest persona baselines into draft lines without overwriting manual inputs.
 */
export function applyBaselineDrafts(
  current: EditorDraftLine[],
  latestLines: SavedEditorLine[],
  resolveBaseline: (personaName: string) => number | null | undefined
): EditorDraftLine[] {
  const drafts = current.filter(
    (line) =>
      line.personaName.trim() ||
      line.note.trim() ||
      editorCountKeys.some((key) => line[key] !== "")
  );
  const known = new Set(drafts.map((line) => line.personaName.trim()));
  const updatedDrafts = drafts.map((line) => {
    const base = resolveBaseline(line.personaName.trim());
    if (line.inventoryMode !== "manual" && base != null && Number.isFinite(base)) {
      return {
        ...line,
        inventorySnapshot: computeAutoInventory(base, line.editCount, line.sentToOpsCount),
        inventoryMode: "auto" as const,
      };
    }
    return line;
  });
  const added: EditorDraftLine[] = [];
  for (const row of latestLines) {
    const name = row.personaName.trim();
    if (!name || known.has(name) || updatedDrafts.length + added.length >= 20) continue;
    const hasBase = row.inventorySnapshot != null && Number.isFinite(row.inventorySnapshot);
    added.push({
      ...blankEditorDraftLine(),
      personaName: name,
      inventorySnapshot: hasBase ? String(row.inventorySnapshot) : "",
      inventoryMode: hasBase ? "auto" : "none",
    });
    known.add(name);
  }
  const combined = [...updatedDrafts, ...added];
  return combined.length ? combined : [blankEditorDraftLine()];
}

export type RawEditorReport = {
  id: string;
  businessDate: string;
  personaName?: string;
  editorName?: string | null;
  shootCount?: number | null;
  editCount?: number | null;
  sentToOpsCount?: number | null;
  inventorySnapshot?: number | null;
  note?: string | null;
  updatedAt?: string;
  recordVersion?: number;
  reviewVersion?: number;
  version?: number;
};

function asIntOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

/**
 * Group per-row backend editor reports by business date so daily foolproof cards
 * and same-day drawer edits behave consistently with demo records.
 */
export function groupProductionReportsByDate(
  reports: readonly RawEditorReport[],
  fallbackEditor = ""
): EditorDayRecord[] {
  const byDate = new Map<string, RawEditorReport[]>();
  for (const row of reports) {
    const date = String(row.businessDate || "");
    if (!date) continue;
    const list = byDate.get(date);
    if (list) list.push(row);
    else byDate.set(date, [row]);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([businessDate, dayRows]) => {
      const sorted = [...dayRows].sort((a, b) =>
        String(a.personaName ?? "").localeCompare(String(b.personaName ?? ""), "zh-Hans-CN")
      );
      const versions = sorted
        .map((r) => asIntOrNull(r.recordVersion ?? r.reviewVersion ?? r.version))
        .filter((v): v is number => v !== null);
      const latestUpdate = sorted.reduce(
        (max, r) => (r.updatedAt && r.updatedAt > max ? r.updatedAt : max),
        ""
      );
      return {
        id: sorted[0].id,
        businessDate,
        editorName: String(sorted[0].editorName ?? fallbackEditor),
        version: versions.length ? Math.max(...versions) : undefined,
        sample: false,
        updatedAt: latestUpdate,
        history: [],
        lines: sorted.map((row) => ({
          reportId: row.id,
          version: asIntOrNull(row.recordVersion ?? row.reviewVersion ?? row.version) ?? undefined,
          personaName: String(row.personaName ?? ""),
          note: String(row.note ?? ""),
          shootCount: asIntOrNull(row.shootCount),
          editCount: asIntOrNull(row.editCount),
          sentToOpsCount: asIntOrNull(row.sentToOpsCount),
          inventorySnapshot: asIntOrNull(row.inventorySnapshot),
        })),
      };
    });
}
