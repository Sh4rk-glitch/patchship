/**
 * Pure JavaScript unified diff generator (LCS line diff with context hunks).
 * Produces standard `git diff`-compatible unified patch text plus stats.
 */

function splitLines(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  if (normalized === '') return [];
  const lines = normalized.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function lcsOps(a, b) {
  const n = a.length;
  const m = b.length;

  // Trim shared prefix/suffix for speed on large files
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    a[n - 1 - suffix] === b[m - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, n - suffix);
  const midB = b.slice(prefix, m - suffix);
  const mn = midA.length;
  const mm = midB.length;

  const ops = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ type: 'eq', line: a[i], oldLine: i + 1, newLine: i + 1 });
  }

  // Fallback for huge middle sections to keep memory bounded
  if (mn * mm > 4_000_000) {
    for (let i = 0; i < mn; i++) {
      ops.push({ type: 'del', line: midA[i], oldLine: prefix + i + 1, newLine: prefix + 1 });
    }
    for (let j = 0; j < mm; j++) {
      ops.push({ type: 'add', line: midB[j], oldLine: prefix + mn + 1, newLine: prefix + j + 1 });
    }
  } else {
    const dp = Array.from({ length: mn + 1 }, () => new Int32Array(mm + 1));
    for (let i = mn - 1; i >= 0; i--) {
      for (let j = mm - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < mn && j < mm) {
      if (midA[i] === midB[j]) {
        ops.push({ type: 'eq', line: midA[i], oldLine: prefix + i + 1, newLine: prefix + j + 1 });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: 'del', line: midA[i], oldLine: prefix + i + 1, newLine: prefix + j + 1 });
        i++;
      } else {
        ops.push({ type: 'add', line: midB[j], oldLine: prefix + i + 1, newLine: prefix + j + 1 });
        j++;
      }
    }
    while (i < mn) {
      ops.push({ type: 'del', line: midA[i], oldLine: prefix + i + 1, newLine: prefix + j + 1 });
      i++;
    }
    while (j < mm) {
      ops.push({ type: 'add', line: midB[j], oldLine: prefix + i + 1, newLine: prefix + j + 1 });
      j++;
    }
  }

  for (let k = 0; k < suffix; k++) {
    ops.push({
      type: 'eq',
      line: a[n - suffix + k],
      oldLine: n - suffix + k + 1,
      newLine: m - suffix + k + 1,
    });
  }

  return ops;
}

export function createUnifiedDiff(filePath, oldText, newText, context = 3) {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const ops = lcsOps(a, b);

  const changeIndices = [];
  for (let i = 0; i < ops.length; i++) {
    if (ops[i].type !== 'eq') changeIndices.push(i);
  }

  if (changeIndices.length === 0) {
    return {
      filePath,
      patch: '',
      additions: 0,
      deletions: 0,
      hunks: [],
    };
  }

  // Group change indices into overlapping context windows
  const windows = [];
  let start = Math.max(0, changeIndices[0] - context);
  let end = Math.min(ops.length - 1, changeIndices[0] + context);

  for (let k = 1; k < changeIndices.length; k++) {
    const idx = changeIndices[k];
    if (idx - context <= end + 1) {
      end = Math.min(ops.length - 1, idx + context);
    } else {
      windows.push([start, end]);
      start = Math.max(0, idx - context);
      end = Math.min(ops.length - 1, idx + context);
    }
  }
  windows.push([start, end]);

  const lines = [
    `diff --git a/${filePath} b/${filePath}`,
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
  ];

  let additions = 0;
  let deletions = 0;
  const hunks = [];

  for (const [wStart, wEnd] of windows) {
    const slice = ops.slice(wStart, wEnd + 1);
    const oldStart = slice.find((o) => o.type !== 'add')?.oldLine ?? slice[0].oldLine;
    const newStart = slice.find((o) => o.type !== 'del')?.newLine ?? slice[0].newLine;
    const oldCount = slice.filter((o) => o.type !== 'add').length;
    const newCount = slice.filter((o) => o.type !== 'del').length;

    const header = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`;
    lines.push(header);

    const hunkLines = [];
    for (const op of slice) {
      if (op.type === 'eq') {
        lines.push(` ${op.line}`);
        hunkLines.push({ type: 'eq', line: op.line, oldLine: op.oldLine, newLine: op.newLine });
      } else if (op.type === 'del') {
        deletions++;
        lines.push(`-${op.line}`);
        hunkLines.push({ type: 'del', line: op.line, oldLine: op.oldLine, newLine: null });
      } else {
        additions++;
        lines.push(`+${op.line}`);
        hunkLines.push({ type: 'add', line: op.line, oldLine: null, newLine: op.newLine });
      }
    }

    hunks.push({ header, oldStart, oldCount, newStart, newCount, lines: hunkLines });
  }

  return {
    filePath,
    patch: lines.join('\n') + '\n',
    additions,
    deletions,
    hunks,
  };
}

export function combineDiffs(fileChanges) {
  const diffs = [];
  let totalAdditions = 0;
  let totalDeletions = 0;
  const patches = [];

  for (const change of fileChanges) {
    const diff = createUnifiedDiff(change.filePath, change.before, change.after);
    if (!diff.patch) continue;
    diffs.push(diff);
    patches.push(diff.patch);
    totalAdditions += diff.additions;
    totalDeletions += diff.deletions;
  }

  return {
    patch: patches.join('\n'),
    filesChanged: diffs.length,
    additions: totalAdditions,
    deletions: totalDeletions,
    diffs,
  };
}
