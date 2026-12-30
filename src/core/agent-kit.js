/**
 * Generates Stripe-Workbench-style targeted upgrade checklists,
 * Fern/Stripe-style coding-agent prompts (for Claude Code / Cursor / Codex),
 * and the public `/llms.txt` machine-readable index for PatchShip.
 */

export function generateAgentPrompt(campaign, repoName = null) {
  const target = repoName ? `repository \`${repoName}\`` : 'this repository';
  const rules = (campaign.rules || [])
    .map((r, i) => `${i + 1}. [${r.type}] ${r.description}`)
    .join('\n');
  const changes = (campaign.diff?.changes || [])
    .filter((c) => c.severity === 'breaking')
    .slice(0, 12)
    .map((c) => `- ${c.category} (${c.operation}): ${c.message}`)
    .join('\n');

  return [
    `Migrate ${target} using PatchShip campaign "${campaign.name}" (${campaign.fromVersion} -> ${campaign.toVersion}).`,
    '',
    'Rules (apply deterministically, keep diffs minimal, NEVER modify test files):',
    rules || '- Follow the breaking changes listed below.',
    '',
    changes ? 'Breaking changes addressed:\n' + changes : '',
    '',
    'Constraints:',
    '- Match exact URL-segment boundaries so sibling endpoints (e.g. /v2/payments vs /v2/payments/refunds) never collide.',
    '- Preserve provider prefixes on model IDs (e.g. google/gemini-1.5-flash -> google/gemini-2.5-flash) and do not alter distinct sibling IDs (e.g. -8b).',
    '- Keep destructuring aliases intact when renaming response keys (e.g. { charge_id } -> { payment_id: charge_id }).',
    '- Run the repository test suite before and after patching and report exact FAIL -> PASS output.',
    '- Never weaken, delete, or skip existing tests.',
  ].filter(Boolean).join('\n');
}

export function generateTargetedChecklist(campaign, run = null) {
  const appliedRuleIds = new Set();
  for (const fileEntry of run?.appliedRules || []) {
    for (const r of fileEntry.rules || []) appliedRuleIds.add(r.ruleId);
  }
  const affectedFiles = new Set((run?.diff?.diffs || []).map((d) => d.filePath));

  const items = (campaign.rules || []).map((rule) => {
    const matched = run ? appliedRuleIds.has(rule.id) : null;
    return {
      id: rule.id,
      type: rule.type,
      description: rule.description,
      source: rule.source || 'openapi-diff',
      matchedInRun: matched,
      status: run ? (matched ? 'migrated' : 'not_applicable') : 'pending',
    };
  });

  const testCheck = run?.afterTest
    ? {
        id: 'chk_tests',
        type: 'verification',
        description: run.afterTest.skipped
          ? 'No automated test suite detected — verify changed endpoints manually in staging'
          : `Automated test suite verification (${run.afterTest.command})`,
        status: run.afterTest.skipped ? 'manual_required' : run.afterTest.ok ? 'passed' : 'failed',
      }
    : null;

  return {
    campaignId: campaign.id,
    campaignName: campaign.name,
    fromVersion: campaign.fromVersion,
    toVersion: campaign.toVersion,
    affectedFiles: Array.from(affectedFiles),
    applicableCount: run ? items.filter((i) => i.matchedInRun).length : items.length,
    totalRules: items.length,
    items,
    testCheck,
  };
}

export function buildLlmsTxt({ baseUrl = 'https://patchship.vercel.app' } = {}) {
  return `# PatchShip — Self-Maintaining APIs

> Deterministic-first API migration runner: diff OpenAPI 3.x specs, rewrite opted-in consumer repositories with endpoint-scoped rules, verify tests fail before and pass after in an isolated sandbox, and open ready-to-merge GitHub pull requests.

## Key Links
- Landing page & live sandbox: ${baseUrl}/
- Interactive migration console: ${baseUrl}/dashboard
- Open documentation: ${baseUrl}/docs
- GitHub source (zero runtime npm deps): https://github.com/Sh4rk-glitch/patchship

## Core Workflow
1. Diff OpenAPI v1 vs v2 (\`POST ${baseUrl}/api/diff\`) using standard schema changes plus optional hints:
   - \`x-replaced-by\`: target endpoint or security scheme replacement
   - \`x-renamed-to\`: flat or dot-path field rename (e.g. \`amount.value\`)
   - \`x-replacement-map\`: enum / model ID replacement map (preserves prefixes like \`google/\` or \`openai/\`)
2. Test a snippet with zero login (\`POST ${baseUrl}/api/sandbox/rewrite\`)
3. Roll out across connected repos (\`POST ${baseUrl}/api/campaigns/:id/rollout\`)
4. Generate \`.patchship.json\` policy & GitHub Action YAML (\`GET ${baseUrl}/api/campaigns/:id/policy\`)
5. Export targeted upgrade checklist (\`GET ${baseUrl}/api/campaigns/:id/checklist\`)
6. Export coding-agent migration prompt (\`GET ${baseUrl}/api/campaigns/:id/agent-prompt\`)

## CLI Usage
\`\`\`bash
node src/cli.js diff v1.openapi.json v2.openapi.json
node src/cli.js scan ./my-repo --old v1.openapi.json --new v2.openapi.json
node src/cli.js migrate ./my-repo --old v1.openapi.json --new v2.openapi.json
\`\`\`

## Safety Guarantees
- Isolated workspace copy (source repos untouched unless \`--apply\` is passed)
- Test files annotated \`@patchship-ignore-file\` are never modified
- Deterministic-first (zero external LLM egress by default)
- Honest confidence scoring (capped when no test suite is present)
- Path-traversal guard on local writes
`;
}
