# PatchShip — YC Launch & Outreach Kit

Everything you need to demo and send PatchShip out today (aligned with YC's Fall 2026 RFS: *"Self-Maintaining APIs"*).

---

## 1. 60-Second YC Demo Video Script

Record your screen showing `http://127.0.0.1:4321`:

* **0:00–0:10 (The Problem):** *"Every time an API company ships a breaking change, they email a changelog and hope hundreds of customer engineers rewrite their code. Nobody reads changelogs—so APIs maintain v1/v2/v3 forever and customers break."*
* **0:10–0:22 (The Product):** *"This is PatchShip—Dependabot that actually rewrites consumer code. You give it your old and new OpenAPI specs."* (Click **OpenAPI Diff Studio** → show the 11 breaking changes & 11 compiled rules.)
* **0:22–0:40 (Live Proof):** *"Watch it run against 3 real consumer repos with strict v2 contract servers."* (Click a completed run on **Overview**, show **Before: FAIL → After: PASS**, scroll the unified diff showing `/v1/charges → /v2/payments`, `X-API-Key → Bearer`, `amount_cents → amount.value`, and `charge_id → payment_id: charge_id`.)
* **0:40–0:52 (Safety & PRs):** *"PatchShip never modifies test files, runs inside an isolated workspace, and outputs a clean PR bundle—or opens a live GitHub PR directly. Here's the shareable proof report we send customers."* (Click **Share Report ↗**.)
* **0:52–1:00 (Ask / Traction):** *"We're turning this into the default upgrade rail for every devtool and API company."*

---

## 2. Cold Email / DM to API Startups (Send to 30–50 Founders Today)

**Subject:** Auto-migrate your customers off deprecated endpoints (demo inside)

Hey [Name] —

Saw you're shipping [API/SDK name]. One headache every API team hits is getting customers off older endpoints/SDK versions without breaking production or maintaining v1 forever.

I built **PatchShip** — you hand it your v1/v2 OpenAPI diff, and it automatically rewrites opted-in customer repos, runs their test suite in an isolated sandbox, and opens a verified, ready-to-merge PR.

Happy to run your next deprecation or SDK upgrade on a few customer/example repos for free this week and send you the verified PR diffs + HTML proof report. Worth a 10-min look?

— [Your Name]

---

## 3. Core YC Application Draft Answers (Fill in Your Real Numbers Before Submitting!)

* **Describe what your company does in 50 characters or less:**
  `Dependabot that rewrites code for breaking APIs.`
* **What is your company going to make?**
  PatchShip is infrastructure for self-maintaining APIs. When an API provider ships a breaking change, deprecates an endpoint/model, or releases a major SDK upgrade, PatchShip diffs the OpenAPI contract, locates every affected call site across connected customer GitHub repos, applies deterministic + LLM-verified code rewrites, runs each repo's real test suite in an isolated sandbox (without touching test files), and opens ready-to-merge pull requests.
* **Why did you pick this idea?**
  AI coding agents are exploding the number of API integrations faster than human engineers can maintain them. Tools like Stainless/Speakeasy/Fern generate provider SDKs, and Dependabot only bumps version numbers—nobody owns the verified downstream consumer PR loop.
* **What's your progress so far?**
  *[Replace with your real numbers before Feb 22!]* Shipped working zero-dependency MVP with OpenAPI 3.x diff engine, endpoint-scoped codemod patcher, isolated test verifier, batch campaign rollout, `.patchship.json` anti-noise policy & GitHub Action generator, interactive sandbox, public `/docs`, GitHub PR API client, web console, and shareable HTML proof reports. Tested end-to-end across 3 sample consumer repos (21/21 breaking call sites migrated, FAIL → PASS, 99% confidence) plus live dry-runs on real public GitHub repos (`ClearMind` and `PeerPath`). Next milestone: X real merged PRs on public GitHub repos + Y API provider pilots.

---

## 4. Show HN Post Draft (Zero-Fluff Technical Format)

**Title:** `Show HN: PatchShip – OpenAPI diff to verified consumer migration PRs (zero deps)`

Hey HN —

Whenever an API team ships a breaking change, they email a changelog and hope hundreds of customer engineers rewrite their code. Tools like Stainless/Speakeasy/Fern regenerate provider SDKs, and Dependabot only bumps version numbers—neither touches downstream application code.

I built **PatchShip** (Node.js 20+, zero runtime npm deps) to close that loop:

1. **Diff OpenAPI v1 → v2** (supports `x-replaced-by`, `x-renamed-to`, and `x-replacement-map` hints).
2. **Rewrite inside an isolated copy** with endpoint-scoped rules (so `/v2/payments` `amount.value` doesn't collide with `/v2/payments/refunds` `amount_minor`), prefix-safe model IDs (`"google/gemini-1.5-flash"` → `"google/gemini-2.5-flash"` without touching `-8b` siblings), and locked test files (`@patchship-ignore-file`).
3. **Run pre- and post-migration tests** (`node --test` / `pytest`) so PRs carry honest `FAIL → PASS` proof—when no test suite exists, confidence is capped instead of faking a green badge.
4. **Anti-noise by default:** deterministic first (zero external egress), optional LLM repair only when tests still fail, plus generated `.patchship.json` policies (reviewer ownership, grouping, confidence thresholds) and GitHub Actions YAML.

Current limitations: deterministic engine is strongest on JS/TS/JSON HTTP call sites; complex structural refactors still need the optional LLM fallback pass or human review.

Live sandbox (no login) + open docs are built right in. Happy to hear what breaks on your own OpenAPI specs or real repos.
