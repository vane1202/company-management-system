import { describe, expect, it } from "vitest";
import {
  applyBaselineDrafts,
  blankEditorDraftLine,
  computeAutoInventory,
  formatEditorDailyReport,
  groupProductionReportsByDate,
  restoreAutoInventory,
  updateDraftLine,
  summarizeEditorOverview,
  type EditorDraftLine,
} from "./editorFillModel";

describe("editorFillModel", () => {
  it("formats editor WeChat daily report cleanly for submitted, blank-note, null-count, and empty dates", () => {
    expect(formatEditorDailyReport("2026-12-05", "  魏磊  ", null)).toBe(
      "【拍剪日报】26.12.05\n拍剪师：魏磊\n汇总：当日暂未提交拍剪日报"
    );

    const submitted = {
      id: "r1",
      editorName: "魏磊",
      businessDate: "2026-12-05",
      sample: false,
      updatedAt: "2026-12-05T10:00:00Z",
      history: [],
      lines: [
        {
          personaName: "演示人设 A",
          shootCount: 3,
          editCount: 2,
          sentToOpsCount: 1,
          inventorySnapshot: 6,
          note: " 素材已核对 ",
        },
        {
          personaName: "演示人设 B",
          shootCount: 2,
          editCount: null,
          sentToOpsCount: 1,
          inventorySnapshot: 5,
          note: "   ",
        },
      ],
    };

    const text = formatEditorDailyReport("2026-12-05", "魏磊", submitted);
    expect(text).toBe(
      [
        "【拍剪日报】26.12.05\n拍剪师：魏磊\n汇总：人设 2 个 · 拍摄 5 条 · 剪辑 2 条 · 交付 2 条 · 当前囤量 11 条",
        "1.人设：演示人设 A\n拍摄：3 条\n剪辑：2 条\n交付运营：1 条\n视频囤量：6 条\n备注：素材已核对",
        "2.人设：演示人设 B\n拍摄：2 条\n剪辑：—\n交付运营：1 条\n视频囤量：5 条",
      ].join("\n\n")
    );
    expect(text).not.toContain("null");
  });
  it("uses the latest per-persona inventory without adding daily snapshots", () => {
    const record=(businessDate:string,inventorySnapshot:number,personaName="A")=>({id:businessDate+personaName,editorName:"Editor",businessDate,sample:true,updatedAt:businessDate,history:[],lines:[{personaName,inventorySnapshot,shootCount:2,editCount:3,sentToOpsCount:1,note:""}]});
    const records=[record("2026-12-01",10),record("2026-12-05",2),record("2026-11-01",4,"B"),record("2026-12-06",99)];
    const summary=summarizeEditorOverview(records,"2026-12-05","month");
    expect(summary).toMatchObject({totalInventory:6,shootTotal:4,editTotal:6,sentToOpsTotal:2,reportedDays:2,todaySubmittedCount:1,todaySubmitted:true});
    expect(summary.personaStocks.find(item=>item.personaName==="A")).toMatchObject({inventorySnapshot:2,lowStock:true,submittedToday:true});
    expect(summarizeEditorOverview([],"2026-12-05","7d")).toMatchObject({totalInventory:0,todaySubmitted:false,personaStocks:[]});
  });
  const baselines: Record<string, number | undefined> = {
    "演示人设 A": 5,
    "演示人设 B": 2,
  };
  const resolve = (name: string) => baselines[name];

  it("computes auto inventory and clamps negative results to zero", () => {
    expect(computeAutoInventory(5, "3", "2")).toBe("6");
    expect(computeAutoInventory(2, "1", "8")).toBe("0");
    expect(computeAutoInventory(null, "3", "1")).toBe("");
  });

  it("auto-updates inventory on edit/delivery changes until manually overridden", () => {
    let line: EditorDraftLine = {
      ...blankEditorDraftLine(),
      personaName: "演示人设 A",
      inventorySnapshot: "5",
      inventoryMode: "auto",
    };

    line = updateDraftLine(line, { editCount: "4" }, resolve);
    expect(line.inventorySnapshot).toBe("9");
    expect(line.inventoryMode).toBe("auto");

    line = updateDraftLine(line, { sentToOpsCount: "2" }, resolve);
    expect(line.inventorySnapshot).toBe("7");
    expect(line.inventoryMode).toBe("auto");

    // Manual override freezes inventory against subsequent edit/delivery updates
    line = updateDraftLine(line, { inventorySnapshot: "12" }, resolve);
    expect(line.inventoryMode).toBe("manual");
    expect(line.inventorySnapshot).toBe("12");

    line = updateDraftLine(line, { editCount: "10" }, resolve);
    expect(line.inventorySnapshot).toBe("12");
    expect(line.inventoryMode).toBe("manual");

    // Restoring auto mode recalculates immediately
    line = restoreAutoInventory(line, resolve(line.personaName));
    expect(line.inventoryMode).toBe("auto");
    expect(line.inventorySnapshot).toBe("13");
  });

  it("applies yesterday baseline and recomputes when switching personas", () => {
    const seeded = applyBaselineDrafts(
      [blankEditorDraftLine()],
      [
        {
          personaName: "演示人设 B",
          shootCount: 1,
          editCount: 1,
          sentToOpsCount: 1,
          inventorySnapshot: 2,
          note: "",
        },
      ],
      resolve
    );
    expect(seeded).toHaveLength(1);
    expect(seeded[0].personaName).toBe("演示人设 B");
    expect(seeded[0].inventorySnapshot).toBe("2");
    expect(seeded[0].inventoryMode).toBe("auto");

    const switched = updateDraftLine(seeded[0], { personaName: "演示人设 A", editCount: "2", sentToOpsCount: "1" }, resolve);
    expect(switched.inventorySnapshot).toBe("6");
    expect(switched.inventoryMode).toBe("auto");

    const custom = updateDraftLine(switched, { personaName: "新人设 C" }, resolve);
    expect(custom.inventorySnapshot).toBe("");
    expect(custom.inventoryMode).toBe("none");
  });

  it("groups flat production reports by businessDate preserving line reportId, version, and note", () => {
    const grouped = groupProductionReportsByDate([
      {
        id: "r1",
        businessDate: "2026-11-28",
        editorName: "魏磊",
        personaName: "演示人设 B",
        shootCount: 1,
        editCount: 1,
        sentToOpsCount: 1,
        inventorySnapshot: 2,
        note: "首条备注",
        recordVersion: 2,
        updatedAt: "2026-11-28T10:00:00Z",
      },
      {
        id: "r2",
        businessDate: "2026-11-28",
        editorName: "魏磊",
        personaName: "演示人设 A",
        shootCount: 3,
        editCount: 2,
        sentToOpsCount: 1,
        inventorySnapshot: 6,
        note: "二条备注",
        recordVersion: 1,
        updatedAt: "2026-11-28T11:00:00Z",
      },
    ]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0].version).toBe(2);
    expect(grouped[0].lines.map((l) => l.personaName)).toEqual(["演示人设 A", "演示人设 B"]);
    expect(grouped[0].lines[0].reportId).toBe("r2");
    expect(grouped[0].lines[0].note).toBe("二条备注");
  });
});
