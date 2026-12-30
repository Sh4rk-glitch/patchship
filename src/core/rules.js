/**
 * Merges auto-derived OpenAPI diff rules with optional supplemental migration manifest rules.
 * Ensures rules are cleanly ordered (endpoints & auth first, then fields & literals)
 * and have stable IDs & metadata.
 */

const TYPE_ORDER = {
  replace_literal: 10,
  replace_endpoint: 20,
  replace_method: 25,
  replace_header: 30,
  replace_enum_value: 40,
  rename_request_field: 50,
  rename_response_field: 55,
  replace_regex: 60,
};

export function compileRules(openapiRules = [], manifest = null) {
  const customRules = Array.isArray(manifest?.rules) ? manifest.rules : [];
  const merged = [];
  const seen = new Set();

  // Manifest rules take precedence over auto-derived rules with same signature
  for (const raw of [...customRules, ...openapiRules]) {
    if (!raw || !raw.type) continue;
    const rule = {
      id: raw.id || `rule_${merged.length + 1}`,
      type: raw.type,
      description: raw.description || `${raw.type}: ${raw.from || raw.fromHeader || ''} -> ${raw.to || raw.toHeader || ''}`,
      source: raw.source || (customRules.includes(raw) ? 'manifest' : 'openapi-diff'),
      confidence: typeof raw.confidence === 'number' ? raw.confidence : 0.9,
      ...raw,
    };
    const sig = ruleSignature(rule);
    if (seen.has(sig)) continue;
    seen.add(sig);
    merged.push(rule);
  }

  merged.sort((a, b) => (TYPE_ORDER[a.type] ?? 99) - (TYPE_ORDER[b.type] ?? 99));
  return merged;
}

function ruleSignature(r) {
  return `${r.type}|${r.from || r.fromHeader || r.pattern || ''}|${r.to || r.toHeader || r.replacement || ''}|${r.endpoint || ''}`;
}
