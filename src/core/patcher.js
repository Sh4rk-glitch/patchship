import fs from 'node:fs';
import path from 'node:path';
import { escapeRegex, listFilesRecursive, textHasEndpoint, toPosixPath } from './util.js';

/**
 * Deterministic, idempotent patch engine for API migrations + optional LLM fallback.
 * Safely rewrites endpoints, HTTP methods, auth headers, request/response field names,
 * deprecated enum/model values, and literal/regex transforms.
 */

function splitLinePreservingEnding(content) {
  return content.split(/(\r?\n)/);
}

function shouldSkipLine(line) {
  const trimmed = line.trimStart();
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('#') ||
    line.includes('patchship-ignore')
  );
}

function applyRuleToLine(line, rule, fileContext) {
  if (shouldSkipLine(line)) return { line, hits: 0 };
  let hits = 0;
  let updated = line;

  switch (rule.type) {
    case 'replace_endpoint': {
      const re = new RegExp(`(?<![A-Za-z0-9_/-])${escapeRegex(rule.from)}(?![A-Za-z0-9_-])`, 'g');
      updated = updated.replace(re, () => {
        hits++;
        return rule.to;
      });
      break;
    }

    case 'replace_method': {
      // Only rewrite if the file references the relevant endpoint
      const endpointHit =
        textHasEndpoint(fileContext, rule.fromEndpoint) ||
        textHasEndpoint(fileContext, rule.endpoint);
      if (!endpointHit) break;
      const re = new RegExp(`(method\\s*[:=]\\s*(['"\`]))${escapeRegex(rule.fromMethod)}(\\2)`, 'gi');
      updated = updated.replace(re, (_, prefix, quote) => {
        hits++;
        const nextMethod = rule.preserveCase === false
          ? rule.toMethod
          : rule.toMethod.toUpperCase();
        return `${prefix}${nextMethod}${quote}`;
      });
      break;
    }

    case 'replace_header': {
      // Rewrite `'X-API-Key': expr` -> `'Authorization': \`Bearer \${expr}\``
      // Handles already-prefixed literals safely
      const re = new RegExp(
        `(['"\`])${escapeRegex(rule.fromHeader)}\\1\\s*:\\s*([^,\\n}]+)`,
        'gi'
      );
      updated = updated.replace(re, (_, quote, rawValue) => {
        hits++;
        const val = rawValue.trim();
        if (!rule.prefix) {
          return `${quote}${rule.toHeader}${quote}: ${val}`;
        }
        // If string literal: `'sk_123'` -> `'Bearer sk_123'`
        const strLit = val.match(/^(['"`])(.*)\1$/);
        if (strLit) {
          const inner = strLit[2];
          const nextInner = inner.startsWith(rule.prefix) ? inner : `${rule.prefix}${inner}`;
          return `${quote}${rule.toHeader}${quote}: ${strLit[1]}${nextInner}${strLit[1]}`;
        }
        // Dynamic expression: `apiKey` -> `` `Bearer ${apiKey}` ``
        if (val.includes('Bearer ')) {
          return `${quote}${rule.toHeader}${quote}: ${val}`;
        }
        return `${quote}${rule.toHeader}${quote}: \`${rule.prefix}\${${val}}\``;
      });
      break;
    }

    case 'replace_enum_value': {
      // Matches standalone ("gemini-1.5-flash"), provider-prefixed ("google/gemini-1.5-flash"),
      // and URL-embedded ("models/gemini-1.5-flash:generateContent") occurrences while preserving prefixes.
      const re = new RegExp(`(?<![A-Za-z0-9._-])${escapeRegex(rule.from)}(?![A-Za-z0-9._-])`, 'g');
      updated = updated.replace(re, () => {
        hits++;
        return rule.to;
      });
      break;
    }

    case 'rename_request_field': {
      const fromKey = rule.from;
      const toKey = rule.to;

      // Support nested target (e.g., `amount_cents: x` -> `amount: { value: x }`)
      if (toKey.includes('.')) {
        const parts = toKey.split('.');
        if (parts.length === 2) {
          const [outer, inner] = parts;
          const re = new RegExp(
            `(?:(['"\`])${escapeRegex(fromKey)}\\1|\\b${escapeRegex(fromKey)}\\b)\\s*:\\s*([^,\\n}]+)`,
            'g'
          );
          updated = updated.replace(re, (_, quote, rawVal) => {
            hits++;
            const val = rawVal.trim();
            if (quote) {
              return `${quote}${outer}${quote}: { ${quote}${inner}${quote}: ${val} }`;
            }
            return `${outer}: { ${inner}: ${val} }`;
          });
          break;
        }
      }

      // Standard key rename: `amount_cents:` -> `amount_minor:` or `"amount_cents":` -> `"amount_minor":`
      const re = new RegExp(
        `(^|[,{\\s])(?:(['"\`])${escapeRegex(fromKey)}\\2|\\b${escapeRegex(fromKey)}\\b)(\\s*:)`,
        'g'
      );
      updated = updated.replace(re, (_, lead, quote, colon) => {
        hits++;
        return quote ? `${lead}${quote}${toKey}${quote}${colon}` : `${lead}${toKey}${colon}`;
      });
      break;
    }

    case 'rename_response_field': {
      const fromKey = rule.from;
      const toKey = rule.to;

      // Dot access: `res.charge_id` -> `res.payment_id`
      const dotRe = new RegExp(`\\.${escapeRegex(fromKey)}\\b`, 'g');
      updated = updated.replace(dotRe, () => {
        hits++;
        return `.${toKey}`;
      });

      // Bracket access: `res['charge_id']` -> `res['payment_id']`
      const bracketRe = new RegExp(`\\[(['"\`])${escapeRegex(fromKey)}\\1\\]`, 'g');
      updated = updated.replace(bracketRe, (_, quote) => {
        hits++;
        return `[${quote}${toKey}${quote}]`;
      });

      // Object destructuring: `const { charge_id, paid } = await res.json()`
      // -> `const { payment_id: charge_id, status: paid } = ...` (keeps local var names intact!)
      // Guard against already-aliased keys (`payment_id: charge_id`) for strict idempotency.
      if (updated.includes('{') && updated.includes('}') && !updated.includes('function ')) {
        const destrRe = new RegExp(`\\{([^\\n{}]*\\b${escapeRegex(fromKey)}\\b[^\\n{}]*)\\}(?=\\s*=)`, 'g');
        updated = updated.replace(destrRe, (full, inside) => {
          const alreadyAliased = new RegExp(`\\b${escapeRegex(toKey)}\\s*:\\s*${escapeRegex(fromKey)}\\b`);
          if (alreadyAliased.test(inside)) return full;
          const nextInside = inside.replace(
            new RegExp(`(^|,)(\\s*)\\b${escapeRegex(fromKey)}\\b(?=\\s*(?:,|\\s*$|=))`, 'g'),
            (_, lead, space) => {
              hits++;
              return `${lead}${space}${toKey}: ${fromKey}`;
            }
          );
          return `{${nextInside}}`;
        });
      }
      break;
    }

    case 'replace_literal': {
      const re = new RegExp(escapeRegex(rule.from), 'g');
      updated = updated.replace(re, () => {
        hits++;
        return rule.to;
      });
      break;
    }

    case 'replace_regex': {
      const re = new RegExp(rule.pattern, rule.flags || 'g');
      updated = updated.replace(re, (...args) => {
        hits++;
        // Support $1, $2 capture substitutions
        return String(rule.replacement ?? '').replace(/\$(\d+)/g, (_, n) => args[Number(n)] ?? '');
      });
      break;
    }

    default:
      break;
  }

  return { line: updated, hits };
}

export function applyRulesToContent(content, rules) {
  const parts = splitLinePreservingEnding(content);
  const appliedRules = [];
  let totalReplacements = 0;

  for (const rule of rules) {
    let ruleHits = 0;
    const contextSnapshot = parts.join('');
    // Scope endpoint-specific rules only to files referencing the exact matching endpoint
    if (rule.endpoint || rule.fromEndpoint) {
      const matchesEndpoint =
        textHasEndpoint(contextSnapshot, rule.fromEndpoint) ||
        textHasEndpoint(contextSnapshot, rule.endpoint);
      if (!matchesEndpoint) continue;
    }
    for (let i = 0; i < parts.length; i += 2) {
      const { line, hits } = applyRuleToLine(parts[i], rule, contextSnapshot);
      if (hits > 0) {
        parts[i] = line;
        ruleHits += hits;
      }
    }
    if (ruleHits > 0) {
      totalReplacements += ruleHits;
      appliedRules.push({
        ruleId: rule.id,
        ruleType: rule.type,
        description: rule.description,
        hits: ruleHits,
      });
    }
  }

  return {
    content: parts.join(''),
    changed: totalReplacements > 0,
    totalReplacements,
    appliedRules,
  };
}

export function patchRepoDeterministic(repoPath, rules, options = {}) {
  const files = listFilesRecursive(repoPath, options);
  const fileChanges = [];
  const appliedSummary = [];

  for (const absPath of files) {
    const relPath = toPosixPath(path.relative(repoPath, absPath));
    if (relPath.endsWith('package-lock.json') || relPath.endsWith('yarn.lock') || relPath.endsWith('pnpm-lock.yaml')) {
      continue;
    }

    const before = fs.readFileSync(absPath, 'utf8');
    if (before.includes('@patchship-ignore-file')) continue;

    // Filter out skipTests rules when patching test files
    const activeRules = /(^|\/)(test|tests|__tests__)\//.test(relPath)
      ? rules.filter((r) => !r.skipTests)
      : rules;

    const result = applyRulesToContent(before, activeRules);
    if (result.changed && result.content !== before) {
      fs.writeFileSync(absPath, result.content, 'utf8');
      fileChanges.push({
        filePath: relPath,
        before,
        after: result.content,
        replacements: result.totalReplacements,
        appliedRules: result.appliedRules,
      });
      appliedSummary.push({ filePath: relPath, rules: result.appliedRules });
    }
  }

  return {
    filesModified: fileChanges.length,
    totalReplacements: fileChanges.reduce((acc, f) => acc + f.replacements, 0),
    fileChanges,
    appliedSummary,
  };
}

/**
 * Detect whether an LLM API key is configured for optional fallback repair.
 */
export function detectLlmProvider() {
  if (process.env.ANTHROPIC_API_KEY) {
    return { provider: 'anthropic', model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5' };
  }
  if (process.env.OPENAI_API_KEY) {
    return { provider: 'openai', model: process.env.OPENAI_MODEL || 'gpt-4.1' };
  }
  if (process.env.GEMINI_API_KEY) {
    return { provider: 'gemini', model: process.env.GEMINI_MODEL || 'gemini-2.5-flash' };
  }
  return null;
}

/**
 * Optional LLM-powered repair pass used ONLY when tests still fail after deterministic rules.
 * Sends failing test output + affected file contents + breaking change summary to the configured
 * LLM provider and writes back minimal JSON-structured file edits.
 */
export async function repairWithLlm({ workDir, filePaths, testOutput, changes, rules }) {
  const llm = detectLlmProvider();
  if (!llm) {
    return { used: false, reason: 'No LLM API key configured (running in deterministic mode).' };
  }

  const filesPayload = filePaths
    .slice(0, 8)
    .map((rel) => {
      const abs = path.join(workDir, rel);
      if (!fs.existsSync(abs)) return null;
      return { path: rel, content: fs.readFileSync(abs, 'utf8') };
    })
    .filter(Boolean);

  if (!filesPayload.length) {
    return { used: false, reason: 'No candidate files to repair.' };
  }

  const prompt = [
    'You are PatchShip, an automated API migration repair engine.',
    'The deterministic codemod ran, and the target repository tests still fail.',
    'Return ONLY valid JSON of the form: {"edits":[{"path":"relative/path","content":"full updated file content"}],"explanation":"concise reason"}',
    'Do not modify test files to cheat. Make the minimal fix in application code.',
    '',
    'Breaking Changes:',
    JSON.stringify(changes.slice(0, 20), null, 2),
    '',
    'Rules already applied:',
    JSON.stringify(rules.slice(0, 20), null, 2),
    '',
    'Failing test output:',
    testOutput.slice(0, 4000),
    '',
    'Candidate source files:',
    JSON.stringify(filesPayload, null, 2),
  ].join('\n');

  const raw = await callLlm(llm, prompt);
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return { used: true, provider: llm.provider, editsApplied: 0, reason: 'LLM did not return valid JSON.' };
  }

  const parsed = JSON.parse(jsonMatch[0]);
  const edits = Array.isArray(parsed.edits) ? parsed.edits : [];
  const applied = [];

  for (const edit of edits) {
    if (!edit?.path || typeof edit.content !== 'string') continue;
    if (/(^|\/)(test|tests|__tests__)\//.test(edit.path)) continue;
    const abs = path.resolve(workDir, edit.path);
    if (!abs.startsWith(path.resolve(workDir) + path.sep)) continue;
    const before = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
    if (before === edit.content) continue;
    fs.writeFileSync(abs, edit.content, 'utf8');
    applied.push({ filePath: edit.path, before, after: edit.content });
  }

  return {
    used: true,
    provider: llm.provider,
    model: llm.model,
    editsApplied: applied.length,
    explanation: parsed.explanation || '',
    fileChanges: applied,
  };
}

async function callLlm({ provider, model }, prompt) {
  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) throw new Error(`Anthropic API error ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return data.content?.map((c) => c.text || '').join('') || '';
  }

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
      }),
    });
    if (!res.ok) throw new Error(`OpenAI API error ${res.status}: ${await res.text()}`);
    const data = await res.json();
    return data.choices?.[0]?.message?.content || '';
  }

  // Gemini
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0 },
    }),
  });
  if (!res.ok) throw new Error(`Gemini API error ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
}
