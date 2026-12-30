# PatchShip — Self-Maintaining APIs

> **Dependabot that actually rewrites consumer code for breaking API changes, verifies tests pass in an isolated workspace, and opens ready-to-merge PRs.**

Zero external npm dependencies. Runs locally on Node.js 20+ out of the box with deterministic OpenAPI-to-codemod patching, isolated contract verification, unified diff generation, a dark-mode web dashboard, CLI, and live GitHub PR integration.

## Quickstart

```bash
# 1. Run the full automated test suite (unit + E2E + live HTTP API)
npm test

# 2. Run the end-to-end CLI demo across all 3 seeded sample consumer repos
npm run demo

# 3. Start the interactive web dashboard & REST API
npm start
# Open http://127.0.0.1:4321
```

## CLI Usage

```bash
# Diff two OpenAPI 3.x specs and print detected breaking changes + rules
node src/cli.js diff examples/specs/payflow-v1.openapi.json examples/specs/payflow-v2.openapi.json

# Read-only call-site scan of any local repo
node src/cli.js scan examples/sample-repos/acme-checkout \
  --old examples/specs/payflow-v1.openapi.json \
  --new examples/specs/payflow-v2.openapi.json

# Full isolated migration (copy -> baseline test -> patch -> verify test -> PR bundle)
node src/cli.js migrate examples/sample-repos/acme-checkout \
  --old examples/specs/payflow-v1.openapi.json \
  --new examples/specs/payflow-v2.openapi.json
```

Add `--apply` to write verified edits back to the target local directory.

## How the Verification Demo Works

Each seeded consumer repo in `examples/sample-repos/` includes a real `node:http` contract mock server enforcing the strict **v2** API contract:
- `acme-checkout` (`src/billing.js`, `src/refunds.js`) vs PayFlow v2 (`/v2/payments`, `/v2/payments/refunds`, `Authorization: Bearer`, `amount.value` vs `amount_minor`).
- `indie-saas-billing` (`src/invoice.js`) vs PayFlow v2 (uses object destructuring `{ charge_id, status }`).
- `promptkit-app` (`src/assistant.js`) vs NovaAI v2 (`/v2/responses`, retires `nova-chat-1` → `nova-chat-2`, `prompt` → `input`, `max_tokens` → `max_output_tokens`, `completion_text` → `output_text`).

Test files are marked with `// @patchship-ignore-file` so PatchShip **never** modifies tests—every pre-migration run genuinely **FAILs**, and every post-migration run genuinely **PASSes**.

## Optional Live Integrations (`.env`)

Copy `.env.example` to `.env` to enable:
- **Live GitHub PRs:** set `GITHUB_TOKEN` (fine-grained PAT with `Contents: Read & Write` and `Pull requests: Read & Write`). Connect any `owner/repo` in the dashboard to download a snapshot, run migrations, and open a real Pull Request.
- **LLM Fallback Repair Loop:** set `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or `GEMINI_API_KEY`. When deterministic rules leave failing tests, PatchShip automatically invokes the LLM with failing stdout/stderr and re-verifies.

## Architecture

```text
src/
├── cli.js                  # CLI (diff, scan, migrate, demo, serve)
├── core/
│   ├── openapi-diff.js     # OpenAPI 3.x diff engine + endpoint-scoped rule compiler
│   ├── rules.js            # Rule merging, deduplication, and ordering
│   ├── scanner.js          # Read-only call-site scanner
│   ├── patcher.js          # Deterministic idempotent patcher + optional LLM repair
│   ├── diff.js             # Pure JS LCS unified diff generator
│   ├── verifier.js         # Isolated test runner (auto-detects node --test / npm / pytest)
│   ├── github.js           # GitHub REST API PR client + local PR preview bundler
│   ├── engine.js           # Orchestrator (isolate -> baseline -> patch -> verify -> PR)
│   ├── store.js            # Persistent JSON store with seeded demo data
│   └── util.js             # Helpers, safe path checks, endpoint boundary matching
├── server/server.js        # REST API + static SPA server
└── web/                    # Zero-CDN dark-mode developer dashboard
```
