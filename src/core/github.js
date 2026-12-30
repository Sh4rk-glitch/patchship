import fs from 'node:fs';
import path from 'node:path';
import { slugify } from './util.js';

/**
 * GitHub REST API client for opening real Pull Requests from PatchShip migrations.
 * Falls back cleanly to a local PR bundle (unified .patch + markdown PR body) when
 * GITHUB_TOKEN is not configured or when targeting a local repository.
 */

const GH_API = 'https://api.github.com';

function ghHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'PatchShip/1.0',
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function ghFetch(token, urlPath, init = {}) {
  const res = await fetch(`${GH_API}${urlPath}`, {
    ...init,
    headers: { ...ghHeaders(token), ...(init.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const hint = !token && res.status === 403
      ? ' (add GITHUB_TOKEN in .env to raise GitHub rate limits)'
      : '';
    throw new Error(`GitHub API ${res.status} ${urlPath}: ${data?.message || text.slice(0, 300)}${hint}`);
  }
  return data;
}

export function buildPrDescription({ campaign, run }) {
  const testBadge = run.afterTest?.ok
    ? `PASS (\`${run.afterTest.command}\` in ${run.afterTest.durationMs}ms)`
    : run.afterTest?.skipped
      ? 'SKIPPED (no test suite found)'
      : `FAIL (exit ${run.afterTest?.exitCode})`;

  const baselineLine = run.beforeTest && !run.beforeTest.skipped
    ? `- **Pre-migration contract check:** ${run.beforeTest.ok ? 'PASS' : `FAIL (exit ${run.beforeTest.exitCode})`}`
    : null;

  const rulesList = (run.appliedRules || []).length
    ? run.appliedRules.map((r) => `- \`${r.filePath}\`: ${r.rules.map((x) => `${x.description} (${x.hits}×)`).join('; ')}`).join('\n')
    : '- No rules applied.';

  const breakingList = (run.breakingChanges || []).slice(0, 12)
    .map((c) => `- **${c.category}** (\`${c.operation}\`): ${c.message}`)
    .join('\n');

  return [
    `## Automated API Migration: ${campaign.name}`,
    '',
    `PatchShip detected **${run.scan?.totalFindings ?? 0} affected call site(s)** across **${run.diff?.filesChanged ?? 0} file(s)** and prepared this migration PR to move off deprecated \`${campaign.fromVersion}\` contracts onto \`${campaign.toVersion}\`.`,
    '',
    '### Verification Summary',
    baselineLine,
    `- **Post-migration test check:** ${testBadge}`,
    `- **Diff stats:** +${run.diff?.additions ?? 0} / -${run.diff?.deletions ?? 0} lines across ${run.diff?.filesChanged ?? 0} files`,
    `- **Confidence score:** ${Math.round((run.confidence ?? 0) * 100)}%`,
    `- **Repair mode:** ${run.repair?.used ? `Deterministic + LLM (${run.repair.provider})` : 'Deterministic codemod (zero external data egress)'}`,
    '',
    '### Changes Applied',
    rulesList,
    '',
    breakingList ? '### Breaking Changes Addressed\n' + breakingList + '\n' : '',
    '---',
    '_Opened automatically by [PatchShip](https://github.com/patchship) — Self-Maintaining APIs._',
  ].filter((l) => l !== null).join('\n');
}

export async function openGithubPullRequest({
  token = process.env.GITHUB_TOKEN,
  owner,
  repo,
  baseBranch = null,
  campaign,
  run,
  fileChanges,
}) {
  if (!token) {
    throw new Error('GITHUB_TOKEN is not set. Add it to .env to open live GitHub PRs.');
  }
  if (!owner || !repo) {
    throw new Error('Target GitHub owner and repo are required.');
  }
  if (!fileChanges?.length) {
    throw new Error('No file changes to submit in PR.');
  }

  // 1. Inspect repo metadata & default branch
  const repoMeta = await ghFetch(token, `/repos/${owner}/${repo}`);
  const base = baseBranch || repoMeta.default_branch || 'main';

  // 2. Get base branch SHA
  const refData = await ghFetch(token, `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(base)}`);
  const baseCommitSha = refData.object.sha;

  // 3. Get base commit tree SHA
  const baseCommit = await ghFetch(token, `/repos/${owner}/${repo}/git/commits/${baseCommitSha}`);
  const baseTreeSha = baseCommit.tree.sha;

  // 4. Create blobs for each changed file
  const treeItems = [];
  for (const fc of fileChanges) {
    const blob = await ghFetch(token, `/repos/${owner}/${repo}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({ content: fc.after, encoding: 'utf-8' }),
    });
    treeItems.push({
      path: fc.filePath,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
  }

  // 5. Create new tree
  const newTree = await ghFetch(token, `/repos/${owner}/${repo}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({ base_tree: baseTreeSha, tree: treeItems }),
  });

  // 6. Create commit
  const branchName = `patchship/${slugify(campaign.name)}-${run.id.slice(-5)}`;
  const commitTitle = `chore(api): migrate ${campaign.name} (${campaign.fromVersion} -> ${campaign.toVersion})`;
  const newCommit = await ghFetch(token, `/repos/${owner}/${repo}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: `${commitTitle}\n\nVerified with PatchShip (${run.afterTest?.ok ? 'tests passing' : 'needs review'}).`,
      tree: newTree.sha,
      parents: [baseCommitSha],
    }),
  });

  // 7. Create branch ref
  await ghFetch(token, `/repos/${owner}/${repo}/git/refs`, {
    method: 'POST',
    body: JSON.stringify({
      ref: `refs/heads/${branchName}`,
      sha: newCommit.sha,
    }),
  });

  // 8. Open Pull Request
  const pr = await ghFetch(token, `/repos/${owner}/${repo}/pulls`, {
    method: 'POST',
    body: JSON.stringify({
      title: commitTitle,
      head: branchName,
      base,
      body: buildPrDescription({ campaign, run }),
    }),
  });

  return {
    mode: 'github',
    number: pr.number,
    url: pr.html_url,
    branch: branchName,
    base,
    commitSha: newCommit.sha,
    title: commitTitle,
  };
}

export function saveLocalPrBundle({ outDir, campaign, run }) {
  fs.mkdirSync(outDir, { recursive: true });
  const branch = `patchship/${slugify(campaign.name)}-${run.id.slice(-5)}`;
  const title = `chore(api): migrate ${campaign.name} (${campaign.fromVersion} -> ${campaign.toVersion})`;
  const body = buildPrDescription({ campaign, run });

  const patchPath = path.join(outDir, `${run.id}.patch`);
  const mdPath = path.join(outDir, `${run.id}.pr.md`);

  fs.writeFileSync(patchPath, run.diff?.patch || '', 'utf8');
  fs.writeFileSync(mdPath, `# ${title}\n\n- **Branch:** \`${branch}\`\n\n${body}\n`, 'utf8');

  return {
    mode: 'local-preview',
    branch,
    title,
    body,
    patchPath,
    mdPath,
  };
}

export async function fetchGithubFileTree({ token = process.env.GITHUB_TOKEN, owner, repo, ref = 'HEAD' }) {
  const tree = await ghFetch(token, `/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  return (tree.tree || []).filter((item) => item.type === 'blob');
}

export async function downloadGithubRepoSnapshot({ token = process.env.GITHUB_TOKEN, owner, repo, destDir, maxFiles = 250 }) {
  const repoMeta = await ghFetch(token, `/repos/${owner}/${repo}`);
  const branch = repoMeta.default_branch || 'main';
  const blobs = await fetchGithubFileTree({ token, owner, repo, ref: branch });
  const allowedExt = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.json', '.yaml', '.yml']);
  const candidates = blobs
    .filter((b) => {
      if (b.path.includes('node_modules/') || b.path.includes('dist/') || b.path.includes('build/')) return false;
      if (b.path.endsWith('package-lock.json')) return false;
      return allowedExt.has(path.extname(b.path).toLowerCase()) && (b.size ?? 0) < 250_000;
    })
    .slice(0, maxFiles);

  fs.mkdirSync(destDir, { recursive: true });
  for (const item of candidates) {
    const fileData = await ghFetch(token, `/repos/${owner}/${repo}/contents/${item.path}?ref=${encodeURIComponent(branch)}`);
    if (fileData.encoding === 'base64' && fileData.content) {
      const target = path.join(destDir, item.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.from(fileData.content, 'base64'));
    }
  }

  return { owner, repo, defaultBranch: branch, filesDownloaded: candidates.length };
}

export async function getGithubStatus(token = process.env.GITHUB_TOKEN) {
  if (!token) {
    return { configured: false, authenticated: false, login: null, rateLimitRemaining: null, rateLimitLimit: null };
  }
  const [user, rl] = await Promise.all([
    ghFetch(token, '/user'),
    ghFetch(token, '/rate_limit'),
  ]);
  return {
    configured: true,
    authenticated: true,
    login: user.login || null,
    avatarUrl: user.avatar_url || null,
    rateLimitRemaining: rl.resources?.core?.remaining ?? null,
    rateLimitLimit: rl.resources?.core?.limit ?? null,
  };
}

export async function listUserGithubRepos(token = process.env.GITHUB_TOKEN, perPage = 30) {
  if (!token) {
    throw new Error('GITHUB_TOKEN is not configured.');
  }
  const data = await ghFetch(token, `/user/repos?per_page=${perPage}&sort=updated`);
  return (Array.isArray(data) ? data : []).map((r) => ({
    fullName: r.full_name,
    owner: r.owner?.login || '',
    repo: r.name,
    private: Boolean(r.private),
    language: r.language || 'unknown',
    defaultBranch: r.default_branch || 'main',
    stars: r.stargazers_count || 0,
    updatedAt: r.pushed_at || r.updated_at || null,
  }));
}
