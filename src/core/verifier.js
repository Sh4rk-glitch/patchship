import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { truncate } from './util.js';

/**
 * Runs a repository's test/build command inside an isolated workspace directory.
 * Auto-detects Node (`package.json` scripts.test or test/*.test.js) and Python (`pytest`).
 */

export function detectTestCommand(repoPath) {
  const pkgPath = path.join(repoPath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const testScript = pkg?.scripts?.test;
      if (testScript && !testScript.includes('no test specified')) {
        // Use process.execPath directly when the script is simply `node --test ...`
        // so it works reliably on Windows even if npm isn't on PATH inside child shells.
        const nodeMatch = testScript.match(/^node\s+(.+)$/);
        if (nodeMatch) {
          return {
            cmd: process.execPath,
            args: parseSimpleArgs(nodeMatch[1]),
            display: `node ${nodeMatch[1]}`,
          };
        }
        return {
          cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm',
          args: ['test'],
          display: 'npm test',
        };
      }
    } catch {
      // fall through
    }
  }

  const testDir = path.join(repoPath, 'test');
  if (fs.existsSync(testDir)) {
    const entries = fs.readdirSync(testDir).filter((f) => f.endsWith('.test.js') || f.endsWith('.test.mjs'));
    if (entries.length > 0) {
      return {
        cmd: process.execPath,
        args: ['--test', ...entries.map((e) => path.join('test', e))],
        display: `node --test ${entries.map((e) => `test/${e}`).join(' ')}`,
      };
    }
  }

  if (fs.existsSync(path.join(repoPath, 'pytest.ini')) || fs.existsSync(path.join(repoPath, 'pyproject.toml'))) {
    return {
      cmd: 'pytest',
      args: ['-q'],
      display: 'pytest -q',
    };
  }

  return null;
}

function parseSimpleArgs(argStr) {
  const args = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) args.push(current);
  return args;
}

export function runCommand({ cmd, args = [], cwd, env = {}, timeoutMs = 45000 }) {
  return new Promise((resolve) => {
    const start = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    // Strip parent node:test runner env vars so child `node --test` runs independently
    // with its own real exit code and stdout/stderr report.
    const cleanEnv = { ...process.env };
    delete cleanEnv.NODE_TEST_CONTEXT;

    const child = spawn(cmd, args, {
      cwd,
      env: { ...cleanEnv, ...env, NO_COLOR: '1' },
      shell: false,
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        exitCode: -1,
        timedOut: false,
        durationMs: Date.now() - start,
        stdout: truncate(stdout, 8000),
        stderr: truncate(stderr + `\nSpawn error: ${err.message}`, 8000),
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        ok: !timedOut && code === 0,
        exitCode: code ?? -1,
        timedOut,
        durationMs: Date.now() - start,
        stdout: truncate(stdout, 8000),
        stderr: truncate(stderr, 8000),
      });
    });
  });
}

export async function runVerification(workDir, explicitCommand = null) {
  const detected = explicitCommand
    ? parseExplicitCommand(explicitCommand)
    : detectTestCommand(workDir);

  if (!detected) {
    return {
      skipped: true,
      ok: true,
      command: 'none',
      exitCode: 0,
      durationMs: 0,
      stdout: 'No test suite detected in repository.',
      stderr: '',
    };
  }

  const res = await runCommand({
    cmd: detected.cmd,
    args: detected.args,
    cwd: workDir,
    env: { PATCHSHIP_VERIFY: '1' },
  });

  return {
    skipped: false,
    command: detected.display,
    ...res,
  };
}

function parseExplicitCommand(commandStr) {
  const trimmed = commandStr.trim();
  const nodeMatch = trimmed.match(/^node\s+(.+)$/);
  if (nodeMatch) {
    return {
      cmd: process.execPath,
      args: parseSimpleArgs(nodeMatch[1]),
      display: trimmed,
    };
  }
  const parts = parseSimpleArgs(trimmed);
  let cmd = parts[0];
  if (process.platform === 'win32' && (cmd === 'npm' || cmd === 'npx')) {
    cmd = `${cmd}.cmd`;
  }
  return {
    cmd,
    args: parts.slice(1),
    display: trimmed,
  };
}
