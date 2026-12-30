import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

export function uid(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

export function slugify(input) {
  return String(input || 'item')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'item';
}

export function nowIso() {
  return new Date().toISOString();
}

export function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

export function loadEnv(envPath = path.join(PROJECT_ROOT, '.env'), { override = false } = {}) {
  if (process.env.VERCEL) return;
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (override || !(key in process.env) || process.env[key] === '') {
      process.env[key] = val;
    }
  }
}

export function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function textHasEndpoint(text, endpoint) {
  if (!endpoint) return false;
  const re = new RegExp(`(?<![A-Za-z0-9_/-])${escapeRegex(endpoint)}(?![A-Za-z0-9_/-])`);
  return re.test(text);
}

export function toPosixPath(p) {
  return p.split(path.sep).join('/');
}

export function copyDirSync(src, dst, ignoreNames = new Set(['node_modules', '.git', '.patchship-tmp'])) {
  fs.mkdirSync(dst, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    if (ignoreNames.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, dstPath, ignoreNames);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

export function listFilesRecursive(rootDir, {
  ignoreDirs = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.patchship-runs', '__pycache__']),
  extensions = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.py', '.json', '.env', '.yaml', '.yml']),
} = {}) {
  const results = [];
  if (!fs.existsSync(rootDir)) return results;

  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!ignoreDirs.has(entry.name)) walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (extensions.has(ext) || entry.name === '.env.example') {
          results.push(path.join(dir, entry.name));
        }
      }
    }
  };

  walk(rootDir);
  return results.sort();
}

export function ensureWithinDir(targetPath, allowedRoot) {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedRoot = path.resolve(allowedRoot);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`Path escapes allowed directory: ${targetPath}`);
  }
  return resolvedTarget;
}

export function isAbsoluteLikePath(p) {
  return path.isAbsolute(p);
}

export function truncate(str, max = 12000) {
  const s = String(str ?? '');
  if (s.length <= max) return s;
  return s.slice(0, max) + `\n... [truncated ${s.length - max} chars]`;
}

export function safeJsonParse(raw, fallback = null) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
