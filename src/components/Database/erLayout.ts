import type { ErSchema, ErTable } from "@/lib/tauri";

/** 单表节点（画布绝对坐标） */
export interface ErNode {
  name: string;
  columns: { name: string; dataType: string; isPrimaryKey: boolean }[];
  x: number;
  y: number;
  width: number;
  height: number;
  /** 每一列行中心的 y（绝对坐标），用于外键连线精确定位 */
  columnYs: number[];
}

/** 外键连线（已解析出起止坐标） */
export interface ErEdge {
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

export interface ErLayout {
  nodes: ErNode[];
  edges: ErEdge[];
  width: number;
  height: number;
}

export interface ComputeLayoutOptions {
  columns?: number;
  nodeWidth?: number;
  headerHeight?: number;
  rowHeight?: number;
  gapX?: number;
  gapY?: number;
}

/**
 * 纯函数：把 schema 计算成网格布局（每列按高度堆叠的瀑布流，兼容不同列数）。
 * 不依赖 DOM，便于单元测试。
 */
export function computeLayout(
  schema: ErSchema,
  opts: ComputeLayoutOptions = {},
): ErLayout {
  if (schema.tables.length === 0) {
    return { nodes: [], edges: [], width: 0, height: 0 };
  }
  const columns = opts.columns ?? Math.max(1, Math.ceil(Math.sqrt(schema.tables.length)));
  const nodeWidth = opts.nodeWidth ?? 210;
  const headerHeight = opts.headerHeight ?? 30;
  const rowHeight = opts.rowHeight ?? 22;
  const gapX = opts.gapX ?? 64;
  const gapY = opts.gapY ?? 40;

  const colCursorY: number[] = new Array(columns).fill(0);
  const nodes: ErNode[] = schema.tables.map((table: ErTable, i) => {
    const col = i % columns;
    const colCount = Math.max(1, table.columns.length);
    const height = headerHeight + colCount * rowHeight + 10;
    const x = col * (nodeWidth + gapX);
    const y = colCursorY[col];
    colCursorY[col] += height + gapY;
    const columnYs = table.columns.map(
      (_c, ci) => y + headerHeight + ci * rowHeight + rowHeight / 2,
    );
    return { name: table.name, columns: table.columns, x, y, width: nodeWidth, height, columnYs };
  });

  const nodeByName = new Map(nodes.map((n) => [n.name, n]));
  const edges: ErEdge[] = [];
  for (const fk of schema.foreignKeys) {
    const from = nodeByName.get(fk.fromTable);
    const to = nodeByName.get(fk.toTable);
    if (!from || !to) continue; // 理论上不会缺失
    const fi = from.columns.findIndex((c) => c.name === fk.fromColumn);
    const ti = to.columns.findIndex((c) => c.name === fk.toColumn);
    const fy = fi >= 0 ? from.columnYs[fi] : from.y + headerHeight / 2;
    const ty = ti >= 0 ? to.columnYs[ti] : to.y + headerHeight / 2;
    edges.push({
      fromTable: fk.fromTable,
      fromColumn: fk.fromColumn,
      toTable: fk.toTable,
      toColumn: fk.toColumn,
      startX: from.x + from.width,
      startY: fy,
      endX: to.x,
      endY: ty,
    });
  }

  const width = columns * nodeWidth + (columns - 1) * gapX;
  const colBottoms = colCursorY.map((y) => Math.max(0, y - gapY));
  const height = Math.max(0, ...colBottoms);
  return { nodes, edges, width, height };
}
