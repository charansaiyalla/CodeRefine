/**
 * Line diff (LCS) split into hunks, so each change in a rewrite can be accepted or rejected.
 */

function lcsTable(a, b) {
  const n = a.length;
  const m = b.length;
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  return table;
}

/**
 * Returns hunks: [{id, aStart, aEnd, bStart, bEnd, removed:[...], added:[...]}]
 * (0-based, end-exclusive line ranges in the original `a` and rewrite `b`).
 */
const lines = (text) => text.replace(/\r\n?/g, "\n").split("\n");

export function diffHunks(original, rewrite) {
  const a = lines(original);
  const b = lines(rewrite);
  // Trim common prefix/suffix so the table stays small for typical rewrites.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length * midB.length > 4_000_000) {
    // Too large to diff line by line: treat as one change.
    return midA.length || midB.length
      ? [{ id: 0, aStart: start, aEnd: endA, bStart: start, bEnd: endB, removed: midA, added: midB }]
      : [];
  }
  const table = lcsTable(midA, midB);
  const hunks = [];
  let i = 0;
  let j = 0;
  let current = null;
  const flush = () => {
    if (current) {
      hunks.push({ ...current, id: hunks.length });
      current = null;
    }
  };
  while (i < midA.length || j < midB.length) {
    if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
      flush();
      i++;
      j++;
    } else {
      if (!current) current = { aStart: start + i, aEnd: start + i, bStart: start + j, bEnd: start + j, removed: [], added: [] };
      if (j < midB.length && (i >= midA.length || table[i][j + 1] >= table[i + 1][j])) {
        current.added.push(midB[j]);
        current.bEnd = start + ++j;
      } else {
        current.removed.push(midA[i]);
        current.aEnd = start + ++i;
      }
    }
  }
  flush();
  return hunks;
}

/** Build the result of applying only the accepted hunks (a Set of ids) to the original. */
export function applyHunks(original, hunks, accepted) {
  const a = lines(original);
  const out = [];
  let pos = 0;
  for (const h of hunks) {
    out.push(...a.slice(pos, h.aStart));
    out.push(...(accepted.has(h.id) ? h.added : h.removed));
    pos = h.aEnd;
  }
  out.push(...a.slice(pos));
  return out.join("\n");
}

/** Lines added/removed between two texts, for version summaries. */
export function diffStats(original, rewrite) {
  return diffHunks(original, rewrite).reduce(
    (acc, h) => ({ added: acc.added + h.added.length, removed: acc.removed + h.removed.length }),
    { added: 0, removed: 0 }
  );
}
