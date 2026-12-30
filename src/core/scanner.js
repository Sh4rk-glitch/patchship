import fs from 'node:fs';
import path from 'node:path';
import { escapeRegex, listFilesRecursive, textHasEndpoint, toPosixPath } from './util.js';

/**
 * Finds all matching call sites in a target repository for a given set of migration rules.
 * Pure read-only operation. Returns structured findings with file, line, column, snippet, and rule.
 */

function getLineCol(text, index) {
  const before = text.slice(0, index);
  const lines = before.split('\n');
  const line = lines.length;
  const col = lines[lines.length - 1].length + 1;
  const allLines = text.split('\n');
  const snippet = (allLines[line - 1] || '').trim().slice(0, 180);
  return { line, col, snippet };
}

function isCommentLine(text, index) {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  const prefix = text.slice(lineStart, index).trimStart();
  return prefix.startsWith('//') || prefix.startsWith('*') || prefix.startsWith('#');
}

export function buildMatchRegexForRule(rule) {
  switch (rule.type) {
    case 'replace_endpoint': {
      const escaped = escapeRegex(rule.from);
      // Match endpoint path as standalone URL segment inside strings, template literals, or URLs
      return new RegExp(`(?<![A-Za-z0-9_/-])${escaped}(?![A-Za-z0-9_-])`, 'g');
    }
    case 'replace_method': {
      const fromM = escapeRegex(rule.fromMethod);
      return new RegExp(`method\\s*[:=]\\s*(['"\`])${fromM}\\1`, 'gi');
    }
    case 'replace_header': {
      const escaped = escapeRegex(rule.fromHeader);
      return new RegExp(`(['"\`])${escaped}\\1\\s*:`, 'gi');
    }
    case 'replace_enum_value': {
      const escaped = escapeRegex(rule.from);
      // Match exact model/enum values as well as provider-prefixed ("google/gemini-1.5-flash")
      // or URL-embedded ("models/gemini-1.5-flash:generateContent") forms.
      return new RegExp(`(?<![A-Za-z0-9._-])${escaped}(?![A-Za-z0-9._-])`, 'g');
    }
    case 'rename_request_field': {
      const escaped = escapeRegex(rule.from);
      // Match object literal key (`amount_cents:`) or quoted JSON key (`"amount_cents":`)
      return new RegExp(`(?:(['"\`])${escaped}\\1|\\b${escaped}\\b)\\s*:`, 'g');
    }
    case 'rename_response_field': {
      const escaped = escapeRegex(rule.from);
      // Match dot property access (`.charge_id`), bracket access (`['charge_id']`),
      // or destructuring assignment (`{ ... } = ...`) — filtered precisely in scanRepo.
      return new RegExp(`\\.${escaped}\\b|\\[(['"\`])${escaped}\\1\\]|\\{[^\\n{}]*\\b${escaped}\\b[^\\n{}]*\\}(?=\\s*=)`, 'g');
    }
    case 'replace_literal': {
      return new RegExp(escapeRegex(rule.from), 'g');
    }
    case 'replace_regex': {
      return new RegExp(rule.pattern, rule.flags || 'g');
    }
    default:
      return null;
  }
}

export function scanRepo(repoPath, rules, options = {}) {
  const files = listFilesRecursive(repoPath, options);
  const findings = [];
  const fileHits = new Map();

  for (const absPath of files) {
    const relPath = toPosixPath(path.relative(repoPath, absPath));
    // Skip lockfiles & PatchShip artifacts
    if (relPath.endsWith('package-lock.json') || relPath.endsWith('yarn.lock') || relPath.endsWith('pnpm-lock.yaml')) {
      continue;
    }

    const content = fs.readFileSync(absPath, 'utf8');
    // Skip mock v2 contract test files if explicitly annotated with patchship-ignore
    if (content.includes('@patchship-ignore-file')) continue;

    for (const rule of rules) {
      // Skip test files for literal/field replacements if rule opts out
      if (rule.skipTests && /(^|\/)(test|tests|__tests__)\//.test(relPath)) continue;
      // Scope endpoint-specific rules only to files that reference that exact endpoint
      if (rule.endpoint || rule.fromEndpoint) {
        const matchesEndpoint =
          textHasEndpoint(content, rule.fromEndpoint) ||
          textHasEndpoint(content, rule.endpoint);
        if (!matchesEndpoint) continue;
      }

      const regex = buildMatchRegexForRule(rule);
      if (!regex) continue;

      let match;
      while ((match = regex.exec(content)) !== null) {
        if (isCommentLine(content, match.index)) continue;
        // Skip already-aliased destructuring (`{ payment_id: charge_id } = ...`)
        if (rule.type === 'rename_response_field' && match[0].startsWith('{')) {
          const inside = match[0].slice(1, -1);
          const alreadyAliased = new RegExp(`\\b${escapeRegex(rule.to)}\\s*:\\s*${escapeRegex(rule.from)}\\b`);
          const isShorthandKey = new RegExp(`(?:^|,)\\s*${escapeRegex(rule.from)}\\s*(?:,|$|=)`).test(inside);
          if (alreadyAliased.test(inside) || !isShorthandKey) continue;
        }
        // Skip lines explicitly annotated with patchship-ignore
        const { line, col, snippet } = getLineCol(content, match.index);
        if (snippet.includes('patchship-ignore')) continue;

        findings.push({
          filePath: relPath,
          line,
          column: col,
          ruleId: rule.id,
          ruleType: rule.type,
          description: rule.description,
          match: match[0],
          snippet,
          confidence: rule.confidence ?? 0.9,
        });
        fileHits.set(relPath, (fileHits.get(relPath) || 0) + 1);
      }
    }
  }

  return {
    repoPath,
    filesScanned: files.length,
    filesAffected: fileHits.size,
    totalFindings: findings.length,
    findings,
    affectedFiles: Array.from(fileHits.entries())
      .map(([filePath, count]) => ({ filePath, count }))
      .sort((a, b) => b.count - a.count),
  };
}
