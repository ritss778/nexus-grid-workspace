export interface UsageRow {
  rel: string;
  bytes: number;
}

export interface TreemapNode {
  rel: string;
  label: string;
  bytes: number;
  pct: number;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

const PALETTE = [
  "#4C8DF6",
  "#38B8A2",
  "#E59B42",
  "#9B72F2",
  "#E06377",
  "#54B669",
  "#5CAFD9",
  "#D97D54",
  "#7889D4",
  "#C4A646",
];

function worstAspect(row: number[], shortSide: number): number {
  if (!row.length || shortSide <= 0) return Infinity;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const v of row) {
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (sum <= 0 || min <= 0) return Infinity;
  const s2 = sum * sum;
  const w2 = shortSide * shortSide;
  return Math.max((w2 * max) / s2, s2 / (w2 * min));
}

export function squarifyTreemap(
  items: { rel: string; label: string; bytes: number }[],
  totalBytes: number,
  width: number,
  height: number
): TreemapNode[] {
  const valid = items
    .filter((it) => it.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);
  if (!valid.length || width <= 0 || height <= 0) return [];

  const sumBytes = valid.reduce((a, b) => a + b.bytes, 0);
  const denom = Math.max(totalBytes, sumBytes, 1);
  const totalArea = width * height;
  const scale = totalArea / Math.max(sumBytes, 1);

  const rects: TreemapNode[] = [];
  let rx = 0;
  let ry = 0;
  let rw = width;
  let rh = height;
  let idx = 0;

  const commitRow = (rowItems: { item: (typeof valid)[number]; area: number; colorIdx: number }[]) => {
    const rowArea = rowItems.reduce((a, b) => a + b.area, 0);
    if (rowArea <= 0) return;
    if (rw >= rh) {
      // Lay out vertically along the left edge
      const colW = rowArea / Math.max(rh, 1);
      let cy = ry;
      for (const r of rowItems) {
        const ch = r.area / Math.max(colW, 1);
        rects.push({
          rel: r.item.rel,
          label: r.item.label,
          bytes: r.item.bytes,
          pct: (r.item.bytes / denom) * 100,
          x: rx,
          y: cy,
          w: colW,
          h: ch,
          color: PALETTE[r.colorIdx % PALETTE.length],
        });
        cy += ch;
      }
      rx += colW;
      rw = Math.max(0, rw - colW);
    } else {
      // Lay out horizontally along the top edge
      const rowH = rowArea / Math.max(rw, 1);
      let cx = rx;
      for (const r of rowItems) {
        const cw = r.area / Math.max(rowH, 1);
        rects.push({
          rel: r.item.rel,
          label: r.item.label,
          bytes: r.item.bytes,
          pct: (r.item.bytes / denom) * 100,
          x: cx,
          y: ry,
          w: cw,
          h: rowH,
          color: PALETTE[r.colorIdx % PALETTE.length],
        });
        cx += cw;
      }
      ry += rowH;
      rh = Math.max(0, rh - rowH);
    }
  };

  let curRow: { item: (typeof valid)[number]; area: number; colorIdx: number }[] = [];
  let curAreas: number[] = [];

  while (idx < valid.length) {
    const item = valid[idx];
    const area = item.bytes * scale;
    const shortSide = Math.min(rw, rh);
    if (!curRow.length) {
      curRow.push({ item, area, colorIdx: idx });
      curAreas.push(area);
      idx++;
    } else {
      const nextAreas = [...curAreas, area];
      if (worstAspect(nextAreas, shortSide) <= worstAspect(curAreas, shortSide)) {
        curRow.push({ item, area, colorIdx: idx });
        curAreas = nextAreas;
        idx++;
      } else {
        commitRow(curRow);
        curRow = [];
        curAreas = [];
      }
    }
  }
  if (curRow.length) commitRow(curRow);

  return rects;
}
