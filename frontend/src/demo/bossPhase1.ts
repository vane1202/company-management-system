import { isIsoDate } from "../dates";
import type { StandardPreset } from "../PeriodToolbar";

export type DeltaDirection = "up" | "down" | "flat" | "none";
export type DeltaTone = "good" | "bad" | "flat";

export type DeltaDisplay = {
  direction: DeltaDirection;
  tone: DeltaTone;
  text: string;
  pct: number | null;
};

export function computeDelta(
  current: number | null,
  previous: number | null,
  options?: { inverseGood?: boolean; hasPrevious?: boolean }
): DeltaDisplay {
  if (
    current == null ||
    !Number.isFinite(current) ||
    previous == null ||
    !Number.isFinite(previous) ||
    options?.hasPrevious === false
  ) {
    return { direction: "none", tone: "flat", text: "上期无数据", pct: null };
  }

  if (Math.abs(previous) < 0.005) {
    if (Math.abs(current) < 0.005) {
      return { direction: "flat", tone: "flat", text: "→ 0.0%", pct: 0 };
    }
    return { direction: "none", tone: "flat", text: "上期 ¥0", pct: null };
  }

  const pct = ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(pct) < 0.05) {
    return { direction: "flat", tone: "flat", text: "→ 0.0%", pct: 0 };
  }

  const direction: DeltaDirection = pct > 0 ? "up" : "down";
  const tone: DeltaTone = options?.inverseGood
    ? (pct < 0 ? "good" : "bad")
    : (pct > 0 ? "good" : "bad");

  let text: string;
  if (pct >= 1000) {
    text = "↑ >999%";
  } else if (pct <= -1000) {
    text = "↓ <-999%";
  } else {
    text = `${pct > 0 ? "↑ +" : "↓ "}${pct.toFixed(1)}%`;
  }

  return { direction, tone, text, pct };
}

export function formatSparklineDate(iso: string, today: string): string {
  return iso === today ? "今日" : iso.slice(5);
}

export type SparklineInputPoint = {
  date: string;
  value: number | null;
};

export type SparklineDot = {
  idx: number;
  cx: number;
  cy: number;
  value: number;
  date: string;
  isNegative: boolean;
  isLatest: boolean;
};

export type SparklineHitRect = {
  idx: number;
  x: number;
  width: number;
  date: string;
  value: number | null;
};

export type SparklineGeometry = {
  hasData: boolean;
  polylines: string[];
  areaPolygons: string[];
  zeroLineY: number | null;
  dots: SparklineDot[];
  hitRects: SparklineHitRect[];
};

export function buildSparklineGeometry(
  points: SparklineInputPoint[],
  width = 128,
  height = 44,
  padX = 6,
  padY = 6
): SparklineGeometry {
  const validValues = points
    .map((p) => p.value)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  if (!validValues.length || !points.length) {
    return {
      hasData: false,
      polylines: [],
      areaPolygons: [],
      zeroLineY: null,
      dots: [],
      hitRects: []
    };
  }

  const min = Math.min(...validValues);
  const max = Math.max(...validValues);
  const span = max - min;
  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padY * 2);
  const xAt = (i: number) => (points.length <= 1 ? width / 2 : padX + (i / (points.length - 1)) * innerW);
  const yAt = (v: number) => (span < 1e-6 ? height / 2 : height - padY - ((v - min) / span) * innerH);

  const zeroLineY = min < 0 && max > 0 ? yAt(0) : null;

  const segments: SparklineDot[][] = [];
  let currentSegment: SparklineDot[] = [];
  const lastIndex = points.length - 1;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (pt.value !== null && Number.isFinite(pt.value)) {
      currentSegment.push({
        idx: i,
        cx: Number(xAt(i).toFixed(1)),
        cy: Number(yAt(pt.value).toFixed(1)),
        value: pt.value,
        date: pt.date,
        isNegative: pt.value < 0,
        isLatest: i === lastIndex
      });
    } else if (currentSegment.length) {
      segments.push(currentSegment);
      currentSegment = [];
    }
  }
  if (currentSegment.length) segments.push(currentSegment);

  const polylines = segments
    .filter((seg) => seg.length >= 2)
    .map((seg) => seg.map((d) => `${d.cx},${d.cy}`).join(" "));

  const baseY = Number((height - padY).toFixed(1));
  const areaPolygons = segments
    .filter((seg) => seg.length >= 2)
    .map((seg) => {
      const linePts = seg.map((d) => `${d.cx},${d.cy}`).join(" ");
      return `${seg[0].cx},${baseY} ${linePts} ${seg[seg.length - 1].cx},${baseY}`;
    });

  const dots = segments.flat();
  const hitRects: SparklineHitRect[] = points.map((pt, i) => {
    const left = i === 0 ? 0 : (xAt(i - 1) + xAt(i)) / 2;
    const right = i === points.length - 1 ? width : (xAt(i) + xAt(i + 1)) / 2;
    return {
      idx: i,
      x: Number(left.toFixed(1)),
      width: Number(Math.max(1, right - left).toFixed(1)),
      date: pt.date,
      value: pt.value
    };
  });

  return {
    hasData: true,
    polylines,
    areaPolygons,
    zeroLineY: zeroLineY != null ? Number(zeroLineY.toFixed(1)) : null,
    dots,
    hitRects
  };
}

export type BossFilterUrlState = {
  preset: StandardPreset | null;
  custom?: { from: string; to: string };
  teamId: string;
};

export function readBossFilterFromUrl(href: string, today: string): BossFilterUrlState | null {
  try {
    const url = new URL(href);
    const periodParam = url.searchParams.get("period");
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const teamParam = url.searchParams.get("team");

    const preset: StandardPreset | null =
      periodParam === "day" || periodParam === "week" || periodParam === "month" ? periodParam : null;
    const teamId = teamParam && /^[a-zA-Z0-9_-]{1,64}$/.test(teamParam) ? teamParam : "";

    let custom: { from: string; to: string } | undefined;
    if (
      fromParam &&
      toParam &&
      isIsoDate(fromParam) &&
      isIsoDate(toParam) &&
      fromParam <= toParam &&
      (!isIsoDate(today) || toParam <= today)
    ) {
      custom = { from: fromParam, to: toParam };
    }

    if (!preset && !custom && !teamId) return null;
    return {
      preset,
      ...(custom ? { custom } : {}),
      teamId
    };
  } catch {
    return null;
  }
}

export function buildBossShareUrl(
  href: string,
  state: { preset: StandardPreset; custom?: { from: string; to: string }; teamId: string }
): string {
  const url = new URL(href);
  for (const key of ["page", "order", "live", "view", "cash", "ops"]) {
    url.searchParams.delete(key);
  }
  if (state.custom) {
    url.searchParams.delete("period");
    url.searchParams.set("from", state.custom.from);
    url.searchParams.set("to", state.custom.to);
  } else {
    url.searchParams.delete("from");
    url.searchParams.delete("to");
    url.searchParams.set("period", state.preset);
  }
  if (state.teamId) {
    url.searchParams.set("team", state.teamId);
  } else {
    url.searchParams.delete("team");
  }
  url.hash = "";
  return url.toString();
}

export function syncBossUrl(
  href: string,
  state: { preset: StandardPreset; custom?: { from: string; to: string }; teamId: string }
): string | null {
  try {
    const url = new URL(href);
    const page = url.searchParams.get("page");
    if ((page && page !== "dashboard") || (url.pathname !== "/" && url.pathname !== "")) {
      return null;
    }
    if (state.custom) {
      url.searchParams.delete("period");
      url.searchParams.set("from", state.custom.from);
      url.searchParams.set("to", state.custom.to);
    } else {
      url.searchParams.delete("from");
      url.searchParams.delete("to");
      url.searchParams.set("period", state.preset);
    }
    if (state.teamId) {
      url.searchParams.set("team", state.teamId);
    } else {
      url.searchParams.delete("team");
    }
    url.hash = "";
    return url.pathname + url.search;
  } catch {
    return null;
  }
}
