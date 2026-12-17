import { useEffect, useRef, useState } from "react";
import {
  buildSparklineGeometry,
  formatSparklineDate,
  type SparklineInputPoint
} from "./bossPhase1";

export type SparklineTone = "hero" | "jade" | "gold" | "slate";

function formatSparkYuan(value: number): string {
  const abs = Math.abs(value).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return value < 0 ? `-¥${abs}` : `¥${abs}`;
}

export default function BossSparkline({
  points,
  today,
  caption,
  tone,
  ariaLabel,
  loading = false
}: {
  points: SparklineInputPoint[];
  today: string;
  caption: string;
  tone: SparklineTone;
  ariaLabel: string;
  loading?: boolean;
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const geo = buildSparklineGeometry(points, 128, 44, 6, 6);

  useEffect(() => {
    setActiveIdx(null);
  }, [points.map((p) => `${p.date}:${p.value ?? ""}`).join("|")]);

  useEffect(() => {
    if (activeIdx === null) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setActiveIdx(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [activeIdx]);

  const activePoint = activeIdx !== null && points[activeIdx] ? points[activeIdx] : null;
  const tipText = activePoint
    ? `${formatSparklineDate(activePoint.date, today)} · ${
        activePoint.value == null || !Number.isFinite(activePoint.value) ? "无记录" : formatSparkYuan(activePoint.value)
      }`
    : "";

  return (
    <div ref={wrapRef} className={`bp-spark-wrap is-tone-${tone}`}>
      <div className={"bp-spark-tooltip" + (activePoint ? " is-visible" : "")} role="status" aria-hidden={!activePoint}>
        {tipText}
      </div>
      <svg className="bp-spark-svg" viewBox="0 0 128 44" role="img" aria-label={ariaLabel}>
        {!geo.hasData ? (
          <line
            x1={6}
            x2={122}
            y1={22}
            y2={22}
            stroke="var(--bp-spark-axis)"
            strokeDasharray="3 3"
            strokeWidth={1.25}
          />
        ) : (
          <>
            {geo.zeroLineY !== null && (
              <line
                x1={6}
                x2={122}
                y1={geo.zeroLineY}
                y2={geo.zeroLineY}
                stroke="var(--bp-spark-axis)"
                strokeDasharray="2 2"
                strokeWidth={1}
              />
            )}
            {geo.areaPolygons.map((pts, idx) => (
              <polygon key={`area-${idx}`} points={pts} fill="var(--bp-spark-fill)" />
            ))}
            {geo.polylines.map((pts, idx) => (
              <polyline
                key={`line-${idx}`}
                points={pts}
                fill="none"
                stroke="var(--bp-spark-stroke)"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            {geo.dots.map((dot) => {
              const isSelected = activeIdx === dot.idx;
              const radius = isSelected ? 3.8 : dot.isLatest || geo.dots.length === 1 ? 3.1 : 2.1;
              return (
                <circle
                  key={`dot-${dot.idx}`}
                  cx={dot.cx}
                  cy={dot.cy}
                  r={radius}
                  fill={dot.isNegative ? "var(--bp-spark-neg)" : "var(--bp-spark-stroke)"}
                  stroke="var(--bp-spark-dot-border)"
                  strokeWidth={1.2}
                />
              );
            })}
            {geo.hitRects.map((rect) => (
              <rect
                key={`hit-${rect.idx}`}
                className="bp-spark-hit"
                x={rect.x}
                y={0}
                width={rect.width}
                height={44}
                fill="transparent"
                onMouseEnter={() => setActiveIdx(rect.idx)}
                onMouseLeave={() => setActiveIdx((cur) => (cur === rect.idx ? null : cur))}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveIdx((cur) => (cur === rect.idx ? null : rect.idx));
                }}
              />
            ))}
          </>
        )}
      </svg>
      <span className="bp-spark-caption">
        {loading && !geo.hasData ? "加载趋势…" : geo.hasData ? caption : "近 7 日暂无数据"}
      </span>
    </div>
  );
}
