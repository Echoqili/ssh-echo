import { useEffect, useMemo, useRef, useState } from "react";
import {
  Maximize2,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ErSchema } from "@/lib/tauri";
import { computeLayout, type ErEdge, type ErNode } from "./erLayout";

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;

interface ErDiagramProps {
  schema: ErSchema;
}

/** 自绘 ER 图（SVG）：表节点可拖拽，画布支持滚轮缩放 + 空白拖拽平移 */
export function ErDiagram({ schema }: ErDiagramProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const base = useMemo(() => computeLayout(schema), [schema]);

  const [overrides, setOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 });

  // 数据库切换时重置视图与拖拽
  useEffect(() => {
    setOverrides({});
    setView({ x: 0, y: 0, zoom: 1 });
  }, [schema.database]);

  // 首屏适应窗口
  useEffect(() => {
    const id = requestAnimationFrame(() => fit());
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  // 应用拖拽偏移，重算节点与外键坐标
  const layout = useMemo(() => {
    const eff = base.nodes.map((n) => {
      const o = overrides[n.name];
      const dy = o ? o.y - n.y : 0;
      return {
        ...n,
        x: o ? o.x : n.x,
        y: o ? o.y : n.y,
        columnYs: n.columnYs.map((y) => y + dy),
      };
    });
    const byName = new Map(eff.map((n) => [n.name, n]));
    const edges = base.edges
      .map((e) => {
        const from = byName.get(e.fromTable);
        const to = byName.get(e.toTable);
        if (!from || !to) return null;
        const fi = from.columns.findIndex((c) => c.name === e.fromColumn);
        const ti = to.columns.findIndex((c) => c.name === e.toColumn);
        return {
          ...e,
          startX: from.x + from.width,
          startY: fi >= 0 ? from.columnYs[fi] : from.y + 15,
          endX: to.x,
          endY: ti >= 0 ? to.columnYs[ti] : to.y + 15,
        } as ErEdge;
      })
      .filter((e): e is ErEdge => e !== null);
    return { nodes: eff, edges };
  }, [base, overrides]);

  const dragRef = useRef<{
    name: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const panRef = useRef<{
    startX: number;
    startY: number;
    origViewX: number;
    origViewY: number;
  } | null>(null);

  const onNodePointerDown = (e: React.PointerEvent, n: ErNode) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const o = overrides[n.name];
    dragRef.current = {
      name: n.name,
      startX: e.clientX,
      startY: e.clientY,
      origX: o ? o.x : n.x,
      origY: o ? o.y : n.y,
    };
  };

  const onBgPointerDown = (e: React.PointerEvent) => {
    panRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origViewX: view.x,
      origViewY: view.y,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (dragRef.current) {
      const d = dragRef.current;
      const dx = (e.clientX - d.startX) / view.zoom;
      const dy = (e.clientY - d.startY) / view.zoom;
      setOverrides((o) => ({ ...o, [d.name]: { x: d.origX + dx, y: d.origY + dy } }));
    } else if (panRef.current) {
      const p = panRef.current;
      setView((v) => ({
        ...v,
        x: p.origViewX + (e.clientX - p.startX),
        y: p.origViewY + (e.clientY - p.startY),
      }));
    }
  };

  const onPointerUp = () => {
    dragRef.current = null;
    panRef.current = null;
  };

  const onWheel = (e: React.WheelEvent) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    setView((v) => {
      const factor = Math.exp(-e.deltaY * 0.0015);
      const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor));
      const wx = (px - v.x) / v.zoom;
      const wy = (py - v.y) / v.zoom;
      return { zoom: newZoom, x: px - wx * newZoom, y: py - wy * newZoom };
    });
  };

  const zoomBy = (factor: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const cx = rect ? rect.width / 2 : 0;
    const cy = rect ? rect.height / 2 : 0;
    setView((v) => {
      const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor));
      const wx = (cx - v.x) / v.zoom;
      const wy = (cy - v.y) / v.zoom;
      return { zoom: newZoom, x: cx - wx * newZoom, y: cy - wy * newZoom };
    });
  };

  const fit = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || base.width === 0 || base.height === 0) return;
    const pad = 48;
    const z = Math.min((rect.width - pad) / base.width, (rect.height - pad) / base.height);
    const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
    const x = (rect.width - base.width * newZoom) / 2;
    const y = (rect.height - base.height * newZoom) / 2;
    setView({ x, y, zoom: newZoom });
  };

  const headerHeight = 30;
  const rowHeight = 22;

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-background"
      data-testid="er-diagram"
    >
      {/* 工具栏 */}
      <div className="absolute right-2 top-2 z-10 flex gap-1 rounded-md border bg-card/90 p-1 shadow-sm">
        <button
          onClick={() => zoomBy(1.2)}
          title={t("database.erZoomIn")}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ZoomIn className="h-4 w-4" />
        </button>
        <button
          onClick={() => zoomBy(1 / 1.2)}
          title={t("database.erZoomOut")}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ZoomOut className="h-4 w-4" />
        </button>
        <button
          onClick={fit}
          title={t("database.erFit")}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
        <button
          onClick={() => {
            setOverrides({});
            setView({ x: 0, y: 0, zoom: 1 });
          }}
          title={t("database.erReset")}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      <div className="pointer-events-none absolute bottom-2 left-2 z-10 rounded bg-card/80 px-2 py-1 text-[10px] text-muted-foreground">
        {t("database.erDragHint")}
      </div>

      <svg
        className="h-full w-full touch-none select-none"
        onPointerDown={onBgPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onWheel={onWheel}
      >
        <defs>
          <marker
            id="er-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--primary)" />
          </marker>
        </defs>
        <g transform={`translate(${view.x},${view.y}) scale(${view.zoom})`}>
          {/* 外键连线 */}
          {layout.edges.map((e, i) => {
            const mx = (e.startX + e.endX) / 2;
            const d = `M ${e.startX} ${e.startY} C ${mx} ${e.startY}, ${mx} ${e.endY}, ${e.endX} ${e.endY}`;
            return (
              <path
                key={`edge-${i}`}
                d={d}
                fill="none"
                stroke="var(--primary)"
                strokeOpacity={0.7}
                strokeWidth={1.5}
                markerEnd="url(#er-arrow)"
              />
            );
          })}

          {/* 表节点 */}
          {layout.nodes.map((n) => (
            <g
              key={n.name}
              transform={`translate(${n.x},${n.y})`}
              onPointerDown={(e) => onNodePointerDown(e, n)}
              className="cursor-grab"
            >
              <rect
                width={n.width}
                height={n.height}
                rx={6}
                fill="var(--card)"
                stroke="var(--border)"
                strokeWidth={1}
              />
              {/* 表头 */}
              <rect
                width={n.width}
                height={headerHeight}
                rx={6}
                fill="var(--primary)"
                fillOpacity={0.12}
              />
              <rect
                y={headerHeight / 2}
                width={n.width}
                height={headerHeight / 2}
                fill="var(--primary)"
                fillOpacity={0.12}
              />
              <text
                x={10}
                y={headerHeight / 2 + 4}
                fontSize={12}
                fontWeight={700}
                fill="var(--foreground)"
              >
                {n.name}
              </text>
              {/* 列 */}
              {n.columns.map((c, ci) => {
                const cy = headerHeight + ci * rowHeight + rowHeight / 2 + 2;
                return (
                  <g key={c.name}>
                    {ci > 0 && (
                      <line
                        x1={0}
                        y1={headerHeight + ci * rowHeight}
                        x2={n.width}
                        y2={headerHeight + ci * rowHeight}
                        stroke="var(--border)"
                        strokeOpacity={0.6}
                      />
                    )}
                    <text x={10} y={cy} fontSize={11} fill="var(--foreground)">
                      {c.isPrimaryKey ? "🔑 " : ""}
                      {c.name}
                    </text>
                    <text
                      x={n.width - 10}
                      y={cy}
                      fontSize={10}
                      textAnchor="end"
                      fill="var(--muted-foreground)"
                    >
                      {c.dataType}
                    </text>
                  </g>
                );
              })}
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}
