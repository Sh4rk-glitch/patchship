/**
 * Real OpenAPI 3.x JSON diff engine.
 * Compares `oldSpec` and `newSpec`, classifies breaking changes, detects likely
 * renames/replacements (via `x-replaced-by`, `x-renamed-to`, `operationId`, and
 * token similarity), and compiles executable migration rules for PatchShip.
 */

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

function resolveRef(spec, obj) {
  if (!obj || typeof obj !== 'object' || !obj.$ref) return obj;
  const ref = obj.$ref;
  if (!ref.startsWith('#/')) return obj;
  const parts = ref.slice(2).split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur = spec;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && part in cur) {
      cur = cur[part];
    } else {
      return obj;
    }
  }
  return cur;
}

function getJsonSchema(spec, contentOwner) {
  if (!contentOwner) return null;
  const resolved = resolveRef(spec, contentOwner);
  const jsonContent =
    resolved?.content?.['application/json'] ||
    resolved?.content?.['application/vnd.api+json'] ||
    resolved?.content?.['*/*'];
  if (!jsonContent?.schema) return null;
  return resolveRef(spec, jsonContent.schema);
}

function extractProperties(spec, schema, prefix = '', visited = new Set()) {
  const result = {};
  if (!schema || typeof schema !== 'object') return result;
  const resolved = resolveRef(spec, schema);
  if (!resolved || typeof resolved !== 'object' || visited.has(resolved)) return result;
  visited.add(resolved);

  // Merge allOf schemas
  if (Array.isArray(resolved.allOf)) {
    for (const sub of resolved.allOf) {
      Object.assign(result, extractProperties(spec, sub, prefix, visited));
    }
  }

  const requiredSet = new Set(Array.isArray(resolved.required) ? resolved.required : []);
  const props = resolved.properties || {};
  for (const [name, rawProp] of Object.entries(props)) {
    const prop = resolveRef(spec, rawProp) || {};
    const fullName = prefix ? `${prefix}.${name}` : name;
    result[fullName] = {
      name,
      fullName,
      type: prop.type || (prop.properties ? 'object' : prop.items ? 'array' : 'any'),
      required: requiredSet.has(name),
      deprecated: Boolean(prop.deprecated),
      enum: Array.isArray(prop.enum) ? prop.enum : null,
      renamedTo: prop['x-renamed-to'] || prop['x-replaced-by'] || null,
      replacementMap: prop['x-replacement-map'] || null,
      description: prop.description || '',
    };
    if (prop.properties) {
      Object.assign(result, extractProperties(spec, prop, fullName, visited));
    }
  }
  return result;
}

function extractOperations(spec) {
  const ops = [];
  const paths = spec?.paths || {};
  for (const [apiPath, pathItemRaw] of Object.entries(paths)) {
    const pathItem = resolveRef(spec, pathItemRaw) || {};
    for (const method of HTTP_METHODS) {
      if (!pathItem[method]) continue;
      const op = resolveRef(spec, pathItem[method]) || {};
      const requestSchema = getJsonSchema(spec, op.requestBody);
      const okResponse =
        op.responses?.['200'] ||
        op.responses?.['201'] ||
        op.responses?.['202'] ||
        op.responses?.['2XX'] ||
        op.responses?.default;
      const responseSchema = getJsonSchema(spec, okResponse);
      const params = [
        ...(Array.isArray(pathItem.parameters) ? pathItem.parameters : []),
        ...(Array.isArray(op.parameters) ? op.parameters : []),
      ].map((p) => resolveRef(spec, p)).filter(Boolean);

      ops.push({
        key: `${method.toUpperCase()} ${apiPath}`,
        method: method.toUpperCase(),
        path: apiPath,
        operationId: op.operationId || null,
        summary: op.summary || '',
        deprecated: Boolean(op.deprecated),
        replacedBy: op['x-replaced-by'] || null,
        requestProps: extractProperties(spec, requestSchema),
        responseProps: extractProperties(spec, responseSchema),
        parameters: params,
        security: op.security ?? spec.security ?? [],
      });
    }
  }
  return ops;
}

function extractSecuritySchemes(spec) {
  const raw = spec?.components?.securitySchemes || {};
  const schemes = {};
  for (const [name, val] of Object.entries(raw)) {
    const s = resolveRef(spec, val) || {};
    schemes[name] = {
      name,
      type: s.type,
      in: s.in || null,
      headerName: s.type === 'apiKey' && s.in === 'header' ? s.name : (s.type === 'http' ? 'Authorization' : null),
      scheme: s.scheme || null,
      replacedBy: s['x-replaced-by'] || null,
    };
  }
  return schemes;
}

function tokenize(str) {
  return new Set(
    String(str || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t && !['v1', 'v2', 'v3', 'api', 'get', 'post', 'put', 'patch', 'delete'].includes(t))
  );
}

function jaccard(a, b) {
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const t of setA) if (setB.has(t)) inter++;
  return inter / (setA.size + setB.size - inter);
}

function normalizePathStem(p) {
  return String(p || '').replace(/^\/v\d+(?=\/|$)/i, '');
}

function matchReplacementOperation(oldOp, newOps, matchedNewKeys) {
  // 1. Explicit vendor extension x-replaced-by (e.g., "POST /v2/payments" or "/v2/payments")
  if (oldOp.replacedBy) {
    const target = oldOp.replacedBy.trim();
    const found = newOps.find(
      (n) => n.key.toUpperCase() === target.toUpperCase() || n.path === target
    );
    if (found) return found;
  }

  // 2. Same operationId
  if (oldOp.operationId) {
    const found = newOps.find(
      (n) => !matchedNewKeys.has(n.key) && n.operationId === oldOp.operationId
    );
    if (found) return found;
  }

  // 3. Same path without version prefix + same method
  const oldStem = normalizePathStem(oldOp.path);
  const stemMatch = newOps.find(
    (n) => !matchedNewKeys.has(n.key) && n.method === oldOp.method && normalizePathStem(n.path) === oldStem
  );
  if (stemMatch) return stemMatch;

  // 4. Token similarity heuristic (e.g., POST /v1/charges -> POST /v2/payments via summary/tokens)
  let best = null;
  let bestScore = 0;
  for (const n of newOps) {
    if (matchedNewKeys.has(n.key)) continue;
    let score = 0;
    if (n.method === oldOp.method) score += 0.25;
    score += 0.45 * jaccard(`${oldOp.path} ${oldOp.summary}`, `${n.path} ${n.summary}`);
    // Property overlap boost
    const oldPropNames = Object.keys(oldOp.requestProps);
    const newPropNames = new Set(Object.keys(n.requestProps));
    if (oldPropNames.length > 0 && newPropNames.size > 0) {
      const overlap = oldPropNames.filter((p) => newPropNames.has(p)).length;
      score += 0.3 * (overlap / Math.max(oldPropNames.length, newPropNames.size));
    }
    if (score > bestScore) {
      bestScore = score;
      best = n;
    }
  }
  return bestScore >= 0.48 ? best : null;
}

function diffProperties(oldProps, newProps, opKey, direction, endpointMeta = {}) {
  const changes = [];
  const rules = [];
  const matchedNew = new Set();

  for (const [fullName, oldProp] of Object.entries(oldProps)) {
    const newProp = newProps[fullName];

    if (newProp) {
      matchedNew.add(fullName);

      // Type change
      if (oldProp.type !== newProp.type) {
        changes.push({
          id: `chg_${direction}_type_${fullName}`,
          severity: 'breaking',
          category: `${direction}_type_changed`,
          operation: opKey,
          path: fullName,
          from: oldProp.type,
          to: newProp.type,
          message: `${direction} field \`${fullName}\` changed type from \`${oldProp.type}\` to \`${newProp.type}\`.`,
        });
      }

      // Removed enum values (e.g., deprecated LLM model IDs!)
      if (oldProp.enum && newProp.enum) {
        const newSet = new Set(newProp.enum);
        for (const val of oldProp.enum) {
          if (!newSet.has(val)) {
            const replacement =
              oldProp.replacementMap?.[val] ||
              newProp.replacementMap?.[val] ||
              null;
            changes.push({
              id: `chg_enum_removed_${fullName}_${val}`,
              severity: 'breaking',
              category: 'enum_value_removed',
              operation: opKey,
              path: fullName,
              from: String(val),
              to: replacement ? String(replacement) : null,
              message: replacement
                ? `Deprecated value \`${val}\` on \`${fullName}\` was removed; replace with \`${replacement}\`.`
                : `Value \`${val}\` on \`${fullName}\` was removed.`,
            });
            if (replacement) {
              rules.push({
                id: `rule_enum_${fullName.replace(/\./g, '_')}_${String(val).replace(/[^a-zA-Z0-9]+/g, '_')}`,
                type: 'replace_enum_value',
                description: `Replace deprecated ${fullName} value "${val}" with "${replacement}"`,
                field: oldProp.name,
                from: String(val),
                to: String(replacement),
                source: 'openapi-diff',
                confidence: 0.96,
              });
            }
          }
        }
      }
      continue;
    }

    // Missing in new spec — check for explicit rename
    const explicitTarget = oldProp.renamedTo;
    if (explicitTarget && newProps[explicitTarget]) {
      matchedNew.add(explicitTarget);
      const fromLeaf = oldProp.name;
      const toProp = newProps[explicitTarget];
      changes.push({
        id: `chg_${direction}_renamed_${fullName}`,
        severity: 'breaking',
        category: `${direction}_field_renamed`,
        operation: opKey,
        path: fullName,
        from: fullName,
        to: explicitTarget,
        message: `${direction} field \`${fullName}\` was renamed to \`${explicitTarget}\`.`,
      });

      // Emit targeted rewrite rule (scoped to operation endpoint when available)
      const scope = endpointMeta.toPath
        ? { endpoint: endpointMeta.toPath, fromEndpoint: endpointMeta.fromPath }
        : {};
      if (direction === 'request') {
        rules.push({
          id: `rule_req_${slugToken(opKey)}_${fromLeaf}_to_${toProp.name}`,
          type: 'rename_request_field',
          description: `Rename request field "${fromLeaf}" -> "${explicitTarget}" (${opKey})`,
          from: fromLeaf,
          to: explicitTarget,
          fromPath: fullName,
          toPath: explicitTarget,
          ...scope,
          source: 'openapi-diff',
          confidence: 0.95,
        });
      } else {
        rules.push({
          id: `rule_res_${slugToken(opKey)}_${fromLeaf}_to_${toProp.name}`,
          type: 'rename_response_field',
          description: `Rename response field "${fromLeaf}" -> "${toProp.name}" (${opKey})`,
          from: fromLeaf,
          to: toProp.name,
          fromPath: fullName,
          toPath: explicitTarget,
          ...scope,
          source: 'openapi-diff',
          confidence: 0.94,
        });
      }
      continue;
    }

    // Removed field with no explicit replacement
    changes.push({
      id: `chg_${direction}_removed_${fullName}`,
      severity: 'breaking',
      category: `${direction}_field_removed`,
      operation: opKey,
      path: fullName,
      from: fullName,
      to: null,
      message: `${direction} field \`${fullName}\` was removed in the new spec.`,
    });
  }

  // Newly added required request fields
  if (direction === 'request') {
    for (const [fullName, newProp] of Object.entries(newProps)) {
      if (matchedNew.has(fullName) || oldProps[fullName]) continue;
      if (newProp.required) {
        changes.push({
          id: `chg_request_new_required_${fullName}`,
          severity: 'breaking',
          category: 'request_required_field_added',
          operation: opKey,
          path: fullName,
          from: null,
          to: fullName,
          message: `New required request field \`${fullName}\` (${newProp.type}) was added.`,
        });
      }
    }
  }

  return { changes, rules };
}

export function diffOpenApiSpecs(oldSpec, newSpec) {
  if (!oldSpec || typeof oldSpec !== 'object' || !newSpec || typeof newSpec !== 'object') {
    throw new Error('Both oldSpec and newSpec must be valid OpenAPI JSON objects.');
  }

  const oldOps = extractOperations(oldSpec);
  const newOps = extractOperations(newSpec);
  const newByKey = new Map(newOps.map((o) => [o.key, o]));

  const changes = [];
  const rules = [];
  const matchedNewKeys = new Set();

  // 1. Compare security schemes (e.g., X-API-Key -> Authorization: Bearer)
  const oldSchemes = extractSecuritySchemes(oldSpec);
  const newSchemes = extractSecuritySchemes(newSpec);
  for (const [schemeName, oldS] of Object.entries(oldSchemes)) {
    const newS = oldS.replacedBy ? newSchemes[oldS.replacedBy] : newSchemes[schemeName];
    if (oldS.type === 'apiKey' && oldS.in === 'header') {
      if (!newS && Object.values(newSchemes).some((s) => s.type === 'http' && s.scheme === 'bearer')) {
        const bearerScheme = Object.values(newSchemes).find((s) => s.type === 'http' && s.scheme === 'bearer');
        changes.push({
          id: `chg_auth_${schemeName}`,
          severity: 'breaking',
          category: 'auth_scheme_changed',
          operation: '*',
          path: oldS.headerName,
          from: `${oldS.headerName} header`,
          to: 'Authorization: Bearer <token>',
          message: `Auth header \`${oldS.headerName}\` replaced by HTTP Bearer (\`${bearerScheme.name}\`).`,
        });
        rules.push({
          id: `rule_header_bearer_${slugToken(oldS.headerName)}`,
          type: 'replace_header',
          description: `Migrate "${oldS.headerName}" header to "Authorization: Bearer ..."`,
          fromHeader: oldS.headerName,
          toHeader: 'Authorization',
          prefix: 'Bearer ',
          source: 'openapi-diff',
          confidence: 0.96,
        });
      } else if (newS && newS.type === 'http' && newS.scheme === 'bearer') {
        changes.push({
          id: `chg_auth_${schemeName}`,
          severity: 'breaking',
          category: 'auth_scheme_changed',
          operation: '*',
          path: oldS.headerName,
          from: `${oldS.headerName} header`,
          to: 'Authorization: Bearer <token>',
          message: `Auth scheme \`${schemeName}\` changed from header \`${oldS.headerName}\` to HTTP Bearer.`,
        });
        rules.push({
          id: `rule_header_bearer_${slugToken(oldS.headerName)}`,
          type: 'replace_header',
          description: `Migrate "${oldS.headerName}" header to "Authorization: Bearer ..."`,
          fromHeader: oldS.headerName,
          toHeader: 'Authorization',
          prefix: 'Bearer ',
          source: 'openapi-diff',
          confidence: 0.96,
        });
      }
    }
  }

  // 2. Compare operations
  for (const oldOp of oldOps) {
    let targetOp = newByKey.get(oldOp.key);

    if (targetOp && !targetOp.deprecated) {
      matchedNewKeys.add(targetOp.key);
    } else if (targetOp && targetOp.deprecated) {
      matchedNewKeys.add(targetOp.key);
      changes.push({
        id: `chg_op_deprecated_${slugToken(oldOp.key)}`,
        severity: 'warning',
        category: 'endpoint_deprecated',
        operation: oldOp.key,
        path: oldOp.path,
        from: oldOp.key,
        to: targetOp.replacedBy || null,
        message: `Endpoint \`${oldOp.key}\` is deprecated${targetOp.replacedBy ? `; use \`${targetOp.replacedBy}\`` : ''}.`,
      });
    } else {
      targetOp = matchReplacementOperation(oldOp, newOps, matchedNewKeys);
      if (targetOp) {
        matchedNewKeys.add(targetOp.key);
        changes.push({
          id: `chg_op_replaced_${slugToken(oldOp.key)}`,
          severity: 'breaking',
          category: 'endpoint_replaced',
          operation: oldOp.key,
          path: oldOp.path,
          from: oldOp.key,
          to: targetOp.key,
          message: `Endpoint \`${oldOp.key}\` replaced by \`${targetOp.key}\`.`,
        });

        if (oldOp.path !== targetOp.path) {
          rules.push({
            id: `rule_endpoint_${slugToken(oldOp.path)}_to_${slugToken(targetOp.path)}`,
            type: 'replace_endpoint',
            description: `Migrate endpoint "${oldOp.path}" -> "${targetOp.path}"`,
            from: oldOp.path,
            to: targetOp.path,
            fromMethod: oldOp.method,
            toMethod: targetOp.method,
            source: 'openapi-diff',
            confidence: 0.97,
          });
        }

        if (oldOp.method !== targetOp.method) {
          changes.push({
            id: `chg_method_${slugToken(oldOp.key)}`,
            severity: 'breaking',
            category: 'method_changed',
            operation: targetOp.key,
            path: targetOp.path,
            from: oldOp.method,
            to: targetOp.method,
            message: `HTTP method for \`${targetOp.path}\` changed from \`${oldOp.method}\` to \`${targetOp.method}\`.`,
          });
          rules.push({
            id: `rule_method_${slugToken(targetOp.path)}`,
            type: 'replace_method',
            description: `Change HTTP method near "${targetOp.path}" from ${oldOp.method} -> ${targetOp.method}`,
            endpoint: targetOp.path,
            fromMethod: oldOp.method,
            toMethod: targetOp.method,
            source: 'openapi-diff',
            confidence: 0.9,
          });
        }
      } else {
        changes.push({
          id: `chg_op_removed_${slugToken(oldOp.key)}`,
          severity: 'breaking',
          category: 'endpoint_removed',
          operation: oldOp.key,
          path: oldOp.path,
          from: oldOp.key,
          to: null,
          message: `Endpoint \`${oldOp.key}\` was removed with no replacement detected.`,
        });
        continue;
      }
    }

    // Diff request/response schemas when matched
    if (targetOp) {
      const endpointMeta = { fromPath: oldOp.path, toPath: targetOp.path };
      const reqDiff = diffProperties(oldOp.requestProps, targetOp.requestProps, oldOp.key, 'request', endpointMeta);
      const resDiff = diffProperties(oldOp.responseProps, targetOp.responseProps, oldOp.key, 'response', endpointMeta);
      changes.push(...reqDiff.changes, ...resDiff.changes);
      rules.push(...reqDiff.rules, ...resDiff.rules);
    }
  }

  // 3. Server base URL version changes (e.g., https://api.payflow.dev/v1 -> /v2)
  const oldServer = oldSpec.servers?.[0]?.url || null;
  const newServer = newSpec.servers?.[0]?.url || null;
  if (oldServer && newServer && oldServer !== newServer) {
    changes.push({
      id: 'chg_server_url',
      severity: 'info',
      category: 'server_url_changed',
      operation: '*',
      path: 'servers[0].url',
      from: oldServer,
      to: newServer,
      message: `Default API base URL changed from \`${oldServer}\` to \`${newServer}\`.`,
    });
    rules.push({
      id: 'rule_server_url',
      type: 'replace_literal',
      description: `Update API base URL "${oldServer}" -> "${newServer}"`,
      from: oldServer,
      to: newServer,
      source: 'openapi-diff',
      confidence: 0.95,
    });
  }

  // Deduplicate rules by ID / signature
  const seen = new Set();
  const dedupedRules = [];
  for (const r of rules) {
    const sig = `${r.type}:${r.from || r.fromHeader || ''}:${r.to || r.toHeader || ''}:${r.endpoint || ''}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    dedupedRules.push(r);
  }

  const breakingCount = changes.filter((c) => c.severity === 'breaking').length;
  const warningCount = changes.filter((c) => c.severity === 'warning').length;

  return {
    oldInfo: {
      title: oldSpec.info?.title || 'API',
      version: oldSpec.info?.version || '1.0.0',
      endpoints: oldOps.length,
    },
    newInfo: {
      title: newSpec.info?.title || 'API',
      version: newSpec.info?.version || '2.0.0',
      endpoints: newOps.length,
    },
    summary: {
      totalChanges: changes.length,
      breakingChanges: breakingCount,
      warnings: warningCount,
      autoFixableRules: dedupedRules.length,
    },
    changes,
    rules: dedupedRules,
  };
}

function slugToken(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}
