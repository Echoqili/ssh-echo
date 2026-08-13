import { describe, it, expect } from "vitest";
import { computeLayout } from "@/components/Database/erLayout";
import type { ErSchema } from "@/lib/tauri";

function makeSchema(tableCount: number, withFk = false): ErSchema {
  const tables = Array.from({ length: tableCount }, (_, i) => ({
    name: `t${i}`,
    columns: [
      { name: "id", dataType: "INTEGER", isPrimaryKey: true },
      { name: `c${i}`, dataType: "TEXT", isPrimaryKey: false },
    ],
  }));
  const foreignKeys = withFk
    ? [{ fromTable: "t1", fromColumn: "c1", toTable: "t0", toColumn: "id" }]
    : [];
  return { database: "app", tables, foreignKeys };
}

describe("computeLayout", () => {
  it("returns empty layout for zero tables", () => {
    const layout = computeLayout(makeSchema(0));
    expect(layout.nodes).toHaveLength(0);
    expect(layout.edges).toHaveLength(0);
    expect(layout.width).toBe(0);
    expect(layout.height).toBe(0);
  });

  it("uses grid columns based on sqrt(table count)", () => {
    // 4 tables -> ceil(sqrt(4)) = 2 columns
    const layout = computeLayout(makeSchema(4), false);
    expect(layout.nodes).toHaveLength(4);
    const [n0, n1, n2, n3] = layout.nodes;
    expect(n0.x).toBe(0);
    expect(n1.x).toBeGreaterThan(n0.x); // second column
    expect(n2.y).toBeGreaterThan(n0.y); // second row, first column
    expect(n2.x).toBe(n0.x);
    expect(n3.x).toBe(n1.x);
    expect(n3.y).toBeGreaterThan(n1.y);
  });

  it("computes one columnY per column row", () => {
    const layout = computeLayout(makeSchema(1));
    expect(layout.nodes[0].columnYs).toHaveLength(2);
    // first column row sits below the header
    expect(layout.nodes[0].columnYs[0]).toBeGreaterThan(layout.nodes[0].y);
  });

  it("resolves foreign key endpoints to table edges", () => {
    const layout = computeLayout(makeSchema(3, true));
    expect(layout.edges).toHaveLength(1);
    const edge = layout.edges[0];
    const from = layout.nodes.find((n) => n.name === "t1")!;
    const to = layout.nodes.find((n) => n.name === "t0")!;
    // start at the right edge of the child (FK owner) table
    expect(edge.startX).toBe(from.x + from.width);
    // end at the left edge of the parent (referenced) table
    expect(edge.endX).toBe(to.x);
    // y aligned to the referenced column row on the parent side
    const toColIndex = to.columns.findIndex((c) => c.name === "id");
    expect(edge.endY).toBe(to.columnYs[toColIndex]);
  });

  it("honors custom options (columns / node width)", () => {
    const layout = computeLayout(makeSchema(4), {
      columns: 1,
      nodeWidth: 300,
    });
    // single column -> all tables share x = 0
    expect(layout.nodes.every((n) => n.x === 0)).toBe(true);
    expect(layout.nodes[0].width).toBe(300);
  });
});
