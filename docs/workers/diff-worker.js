/**
 * Diff Worker — computes line-by-line diff using patience diff algorithm.
 * Runs off the main thread to prevent UI blocking.
 *
 * Implements patience diff directly (no external dependency needed).
 *
 * Protocol:
 *   Renderer -> Worker: { type: 'diff', linesA: string[], linesB: string[], chunkId: number }
 *   Worker -> Renderer: { type: 'progress', chunkId: number, percent: number }
 *   Worker -> Renderer: { type: 'result', chunkId: number, diffs: DiffEntry[], elapsed: number }
 *   Worker -> Renderer: { type: 'error', message: string }
 */

self.onmessage = function (e) {
  const { type, linesA, linesB, chunkId } = e.data;

  if (type !== 'diff') return;

  try {
    const t0 = performance.now();

    // Run patience diff
    const rawDiffs = patienceDiff(linesA, linesB, (pct) => {
      self.postMessage({ type: 'progress', chunkId, percent: pct });
    });

    // Run-length encode into DiffEntry[]
    const diffs = runLengthEncode(rawDiffs);

    const elapsed = performance.now() - t0;
    self.postMessage({ type: 'result', chunkId, diffs, elapsed });
  } catch (err) {
    self.postMessage({ type: 'error', message: err.message });
  }
};

/**
 * Patience Diff implementation.
 *
 * 1. Find unique lines in both A and B
 * 2. Find Longest Increasing Subsequence (LIS) of matching unique lines
 * 3. Use these as anchors, recursively diff between anchors
 * 4. Fall back to simple LCS for sections without unique matches
 *
 * @param {string[]} a
 * @param {string[]} b
 * @param {(pct: number) => void} onProgress
 * @returns {Array<{type: 'equal'|'added'|'removed', lineA?: number, lineB?: number}>}
 */
function patienceDiff(a, b, onProgress) {
  const result = [];
  diffRange(a, 0, a.length, b, 0, b.length, result);

  if (onProgress) onProgress(100);
  return result;
}

function diffRange(a, aStart, aEnd, b, bStart, bEnd, result) {
  // Trim common prefix
  while (aStart < aEnd && bStart < bEnd && a[aStart] === b[bStart]) {
    result.push({ type: 'equal', lineA: aStart, lineB: bStart });
    aStart++;
    bStart++;
  }

  // Trim common suffix
  const suffix = [];
  while (aStart < aEnd && bStart < bEnd && a[aEnd - 1] === b[bEnd - 1]) {
    suffix.push({ type: 'equal', lineA: aEnd - 1, lineB: bEnd - 1 });
    aEnd--;
    bEnd--;
  }

  if (aStart === aEnd) {
    // All remaining in B are additions
    for (let i = bStart; i < bEnd; i++) {
      result.push({ type: 'added', lineB: i });
    }
  } else if (bStart === bEnd) {
    // All remaining in A are removals
    for (let i = aStart; i < aEnd; i++) {
      result.push({ type: 'removed', lineA: i });
    }
  } else {
    // Find unique lines and their positions
    const uniqueA = findUniques(a, aStart, aEnd);
    const uniqueB = findUniques(b, bStart, bEnd);

    // Find matching unique lines
    const matches = [];
    for (const [line, posA] of uniqueA) {
      if (uniqueB.has(line)) {
        matches.push({ posA, posB: uniqueB.get(line), line });
      }
    }

    // Sort by position in A
    matches.sort((x, y) => x.posA - y.posA);

    // Find LIS by position in B (patience sorting)
    const lis = longestIncreasingSubsequence(matches.map(m => m.posB), matches);

    if (lis.length === 0) {
      // No unique matches — fall back to simple diff
      simpleDiff(a, aStart, aEnd, b, bStart, bEnd, result);
    } else {
      // Use LIS matches as anchors, recursively diff between them
      let curA = aStart;
      let curB = bStart;

      for (const m of lis) {
        // Diff before this anchor
        diffRange(a, curA, m.posA, b, curB, m.posB, result);
        // The anchor itself is equal
        result.push({ type: 'equal', lineA: m.posA, lineB: m.posB });
        curA = m.posA + 1;
        curB = m.posB + 1;
      }

      // Diff after last anchor
      diffRange(a, curA, aEnd, b, curB, bEnd, result);
    }
  }

  // Append suffix in reverse order
  for (let i = suffix.length - 1; i >= 0; i--) {
    result.push(suffix[i]);
  }
}

/**
 * Find lines that appear exactly once in the range.
 * @returns {Map<string, number>} line -> position
 */
function findUniques(arr, start, end) {
  const counts = new Map();
  for (let i = start; i < end; i++) {
    const line = arr[i];
    if (counts.has(line)) {
      counts.set(line, -1); // mark as non-unique
    } else {
      counts.set(line, i);
    }
  }
  // Remove non-uniques
  for (const [k, v] of counts) {
    if (v === -1) counts.delete(k);
  }
  return counts;
}

/**
 * Find LIS using patience sorting.
 * @param {number[]} values - The values to find LIS of
 * @param {Array} items - The corresponding items
 * @returns {Array} items in LIS order
 */
function longestIncreasingSubsequence(values, items) {
  if (values.length === 0) return [];

  // Patience sort with back-pointers
  const piles = []; // each pile: { value, item, prev }

  for (let i = 0; i < values.length; i++) {
    const val = values[i];
    const item = items[i];
    const entry = { value: val, item, prev: null };

    // Binary search for leftmost pile with top >= val
    let lo = 0, hi = piles.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (piles[mid][piles[mid].length - 1].value < val) lo = mid + 1;
      else hi = mid;
    }

    // Link to previous pile's top
    if (lo > 0) {
      entry.prev = piles[lo - 1][piles[lo - 1].length - 1];
    }

    if (lo === piles.length) {
      piles.push([entry]);
    } else {
      piles[lo].push(entry);
    }
  }

  // Trace back from top of last pile
  const lis = [];
  let current = piles[piles.length - 1][piles[piles.length - 1].length - 1];
  while (current) {
    lis.push(current.item);
    current = current.prev;
  }
  lis.reverse();
  return lis;
}

/**
 * Simple diff fallback for small sections or sections without unique matches.
 * Uses a bounded LCS approach to avoid O(n*m) memory.
 */
function simpleDiff(a, aStart, aEnd, b, bStart, bEnd, result) {
  const m = aEnd - aStart;
  const n = bEnd - bStart;

  // For very large sections, just mark all as removed/added
  if (m * n > 10_000_000) {
    for (let i = aStart; i < aEnd; i++) {
      result.push({ type: 'removed', lineA: i });
    }
    for (let i = bStart; i < bEnd; i++) {
      result.push({ type: 'added', lineB: i });
    }
    return;
  }

  // Standard Myers diff (edit graph shortest path)
  const max = m + n;
  const vSize = 2 * max + 1;
  const v = new Int32Array(vSize);
  const trace = [];

  // Forward pass
  for (let d = 0; d <= max; d++) {
    const vCopy = new Int32Array(v);
    trace.push(vCopy);

    for (let k = -d; k <= d; k += 2) {
      const kIdx = k + max;
      let x;
      if (k === -d || (k !== d && v[kIdx - 1] < v[kIdx + 1])) {
        x = v[kIdx + 1];
      } else {
        x = v[kIdx - 1] + 1;
      }
      let y = x - k;

      // Follow diagonal (equal lines)
      while (x < m && y < n && a[aStart + x] === b[bStart + y]) {
        x++;
        y++;
      }

      v[kIdx] = x;

      if (x >= m && y >= n) {
        // Backtrack to build result
        backtrack(trace, a, aStart, aEnd, b, bStart, bEnd, d, result);
        return;
      }
    }
  }

  // Should not reach here, but fallback
  for (let i = aStart; i < aEnd; i++) result.push({ type: 'removed', lineA: i });
  for (let i = bStart; i < bEnd; i++) result.push({ type: 'added', lineB: i });
}

function backtrack(trace, a, aStart, aEnd, b, bStart, bEnd, maxD, result) {
  const m = aEnd - aStart;
  const n = bEnd - bStart;
  const max = m + n;
  let x = m, y = n;
  const ops = [];

  for (let d = trace.length - 1; d > 0; d--) {
    const v = trace[d - 1];
    const k = x - y;
    const kIdx = k + max;

    let prevK;
    if (k === -d || (k !== d && v[kIdx - 1] < v[kIdx + 1])) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }

    const prevX = v[prevK + max];
    const prevY = prevX - prevK;

    // Diagonal moves (equal)
    while (x > prevX + (prevK < k ? 1 : 0) && y > prevY + (prevK < k ? 0 : 1)) {
      x--;
      y--;
      ops.push({ type: 'equal', lineA: aStart + x, lineB: bStart + y });
    }

    if (d > 0) {
      if (prevK < k) {
        // Horizontal move = removal
        x--;
        ops.push({ type: 'removed', lineA: aStart + x });
      } else {
        // Vertical move = addition
        y--;
        ops.push({ type: 'added', lineB: bStart + y });
      }
    }

    x = prevX;
    y = prevY;
  }

  // Remaining diagonals at d=0
  while (x > 0 && y > 0) {
    x--;
    y--;
    ops.push({ type: 'equal', lineA: aStart + x, lineB: bStart + y });
  }

  ops.reverse();
  for (const op of ops) result.push(op);
}

/**
 * Run-length encode raw diff entries into compact DiffEntry[] format.
 * Adjacent entries of the same type are merged.
 *
 * Also detects changed lines (removed immediately followed by added with same count)
 * and converts them to 'changed' type.
 */
function runLengthEncode(rawDiffs) {
  if (rawDiffs.length === 0) return [];

  // First pass: merge adjacent same-type entries
  const merged = [];
  let current = null;

  for (const d of rawDiffs) {
    if (current && current.type === d.type) {
      current.count++;
    } else {
      if (current) merged.push(current);
      current = {
        type: d.type,
        lineA: d.lineA != null ? d.lineA : -1,
        lineB: d.lineB != null ? d.lineB : -1,
        count: 1,
      };
    }
  }
  if (current) merged.push(current);

  // Second pass: detect changed regions (removed followed by added)
  const result = [];
  let i = 0;
  while (i < merged.length) {
    if (i + 1 < merged.length &&
        merged[i].type === 'removed' &&
        merged[i + 1].type === 'added') {
      const rm = merged[i];
      const ad = merged[i + 1];
      const common = Math.min(rm.count, ad.count);

      // The overlapping part is "changed"
      result.push({
        type: 'changed',
        lineA: rm.lineA,
        lineB: ad.lineB,
        count: common,
      });

      // Leftover removed lines
      if (rm.count > common) {
        result.push({
          type: 'removed',
          lineA: rm.lineA + common,
          lineB: -1,
          count: rm.count - common,
        });
      }

      // Leftover added lines
      if (ad.count > common) {
        result.push({
          type: 'added',
          lineA: -1,
          lineB: ad.lineB + common,
          count: ad.count - common,
        });
      }

      i += 2;
    } else {
      result.push(merged[i]);
      i++;
    }
  }

  return result;
}
