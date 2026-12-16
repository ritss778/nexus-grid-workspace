export interface DiffRow {
  leftNo: number | null;
  leftText: string;
  rightNo: number | null;
  rightText: string;
  kind: "same" | "del" | "add" | "mod";
}

export interface DiffResult {
  rows: DiffRow[];
  stats: { added: number; removed: number; unchanged: number };
  truncatedLeft: boolean;
  truncatedRight: boolean;
}

const MAX_LINES = 5000;

interface EditOp {
  kind: "same" | "del" | "add";
  aIdx?: number;
  bIdx?: number;
}

/** Standard DP LCS on slices a[0..n) and b[0..m). */
function lcsDp(a: string[], b: string[]): EditOp[] {
  const n = a.length;
  const m = b.length;
  const cols = m + 1;
  const dp = new Int32Array((n + 1) * cols);

  for (let i = n - 1; i >= 0; i--) {
    const ai = a[i];
    const row = i * cols;
    const nextRow = (i + 1) * cols;
    for (let j = m - 1; j >= 0; j--) {
      if (ai === b[j]) {
        dp[row + j] = dp[nextRow + j + 1] + 1;
      } else {
        const down = dp[nextRow + j];
        const right = dp[row + j + 1];
        dp[row + j] = down >= right ? down : right;
      }
    }
  }

  const ops: EditOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: "same", aIdx: i, bIdx: j });
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      ops.push({ kind: "del", aIdx: i });
      i++;
    } else {
      ops.push({ kind: "add", bIdx: j });
      j++;
    }
  }
  while (i < n) {
    ops.push({ kind: "del", aIdx: i++ });
  }
  while (j < m) {
    ops.push({ kind: "add", bIdx: j++ });
  }
  return ops;
}

/** Myers O((N+M)D) exact LCS shortest edit script for large diffs. */
function myersLcs(a: string[], b: string[]): EditOp[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max;
  const v = new Int32Array(2 * max + 1);
  v.fill(-1);
  v[offset + 1] = 0;
  const trace: Int32Array[] = [];

  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) break outer;
    }
  }

  const rev: EditOp[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const snap = trace[d];
    const k = x - y;
    let prevK: number;
    if (k === -d || (k !== d && snap[offset + k - 1] < snap[offset + k + 1])) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }
    const prevX = snap[offset + prevK];
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x--;
      y--;
      rev.push({ kind: "same", aIdx: x, bIdx: y });
    }
    if (d > 0) {
      if (x === prevX) {
        y--;
        rev.push({ kind: "add", bIdx: y });
      } else {
        x--;
        rev.push({ kind: "del", aIdx: x });
      }
    }
  }
  rev.reverse();
  return rev;
}

export function computeSideBySideDiff(leftText: string, rightText: string): DiffResult {
  const rawLeft = leftText.replace(/\r\n/g, "\n").split("\n");
  const rawRight = rightText.replace(/\r\n/g, "\n").split("\n");
  const truncatedLeft = rawLeft.length > MAX_LINES;
  const truncatedRight = rawRight.length > MAX_LINES;
  const a = truncatedLeft ? rawLeft.slice(0, MAX_LINES) : rawLeft;
  const b = truncatedRight ? rawRight.slice(0, MAX_LINES) : rawRight;

  // Trim common prefix & suffix for speed
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const ops =
    midA.length * midB.length <= 2_500_000 ? lcsDp(midA, midB) : myersLcs(midA, midB);

  const rows: DiffRow[] = [];
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  for (let i = 0; i < prefix; i++) {
    rows.push({ leftNo: i + 1, leftText: a[i], rightNo: i + 1, rightText: b[i], kind: "same" });
    unchanged++;
  }

  // Pair adjacent del/add runs side-by-side so modifications align cleanly
  let idx = 0;
  while (idx < ops.length) {
    const op = ops[idx];
    if (op.kind === "same") {
      const li = prefix + op.aIdx!;
      const ri = prefix + op.bIdx!;
      rows.push({ leftNo: li + 1, leftText: a[li], rightNo: ri + 1, rightText: b[ri], kind: "same" });
      unchanged++;
      idx++;
      continue;
    }

    const dels: number[] = [];
    const adds: number[] = [];
    while (idx < ops.length && ops[idx].kind !== "same") {
      if (ops[idx].kind === "del") dels.push(prefix + ops[idx].aIdx!);
      else adds.push(prefix + ops[idx].bIdx!);
      idx++;
    }

    const len = Math.max(dels.length, adds.length);
    for (let k = 0; k < len; k++) {
      const hasL = k < dels.length;
      const hasR = k < adds.length;
      if (hasL && hasR) {
        rows.push({
          leftNo: dels[k] + 1,
          leftText: a[dels[k]],
          rightNo: adds[k] + 1,
          rightText: b[adds[k]],
          kind: "mod",
        });
        removed++;
        added++;
      } else if (hasL) {
        rows.push({
          leftNo: dels[k] + 1,
          leftText: a[dels[k]],
          rightNo: null,
          rightText: "",
          kind: "del",
        });
        removed++;
      } else {
        rows.push({
          leftNo: null,
          leftText: "",
          rightNo: adds[k] + 1,
          rightText: b[adds[k]],
          kind: "add",
        });
        added++;
      }
    }
  }

  const sStartA = a.length - suffix;
  const sStartB = b.length - suffix;
  for (let i = 0; i < suffix; i++) {
    rows.push({
      leftNo: sStartA + i + 1,
      leftText: a[sStartA + i],
      rightNo: sStartB + i + 1,
      rightText: b[sStartB + i],
      kind: "same",
    });
    unchanged++;
  }

  return { rows, stats: { added, removed, unchanged }, truncatedLeft, truncatedRight };
}
