# PatchShip — YC Application Workbook (Spring 2027)

Built from official YC partner advice:
* **Dalton Caldwell** (*How to Apply and Succeed at YC*): fill out every field, write plainly like you talk, zero corporate fluff, and create luck by applying even when early.
* **Michael Seibel** (*How to Talk to Users*): aim for **15 user interviews before shipping v2** and **100 before claiming PMF**. Use **The Mom Test** — ask about past behavior, never hypothetical *"would you pay for this?"*
* **Garry Tan** (*Nailing the 10-Minute Interview*): embed crisp **metrics & proof nuggets** directly into every short answer; run mock interviews before the real one.

---

## 1. Key Application Answers (Edit the `[brackets]` with YOUR real facts!)

* **Company name:** `PatchShip`
* **50-char description:** `Automated OpenAPI diff to verified migration PRs.`
* **URL:** `https://patchship.vercel.app`
* **GitHub:** `https://github.com/Sh4rk-glitch/patchship`
* **What is your company going to make?**
  PatchShip is infrastructure for self-maintaining APIs. When an API provider ships a breaking change, deprecates an endpoint, or retires a model ID, PatchShip diffs their OpenAPI contract, rewrites every affected customer repo inside an isolated sandbox using deterministic-first codemods (never touching test files), runs the repo's real test suite to prove `FAIL → PASS`, and opens ready-to-merge GitHub pull requests.
* **Why did you pick this idea?**
  AI coding agents are creating far more API integrations than human teams can maintain manually. Existing tools like Stainless, Speakeasy, and Fern generate provider SDKs, and Dependabot only bumps version numbers—neither migrates downstream application code safely. I also saw it firsthand in my own repos (`ClearMind`, `PeerPath`), where retired gateway-prefixed model IDs (`google/gemini-1.5-flash`, `openai/gpt-4o-mini`) sat broken across multiple files.
* **How far along are you?**
  Launched live at `https://patchship.vercel.app` (zero-dependency Node.js engine, open `/docs`, `/llms.txt` for AI coding agents, interactive no-login sandbox, batch campaign rollout, `.patchship.json` anti-noise policy generator, GitHub Actions CI workflow, and HTML verification reports). End-to-end verified on 3 sample consumer repos (`3/3 FAIL → PASS`, `21/21` call sites fixed, `99%` confidence) plus live dry-run migrations on 2 real GitHub repos (`ClearMind`, `PeerPath`). *[Add your real user/pilot/PR numbers here before Feb 22!]*
* **How will you make money?**
  API and devtool companies pay per connected customer repo (`$0` Starter up to 5 repos, `$499/mo` Growth up to 100 repos, Enterprise self-hosted VPC runner). Providers gladly pay to retire legacy v1 infrastructure months faster and cut migration support tickets.

---

## 2. Michael Seibel "Mom Test" User Interview Script (Do 15 Calls!)

Send the cold email from `YC_LAUNCH_KIT.md` to 30–50 API startup founders/CTOs, and on every 10-minute call ask:

1. *"Tell me about the last time you shipped a breaking API change or retired an old endpoint/model. What happened?"*
2. *"How long did it take the last 20% of customers to actually migrate off the old version?"*
3. *"What did you try to get them to upgrade—emails, Slack pings, docs, codemods? Why didn't they work?"*
4. *"How much engineering time or cloud cost did keeping the old version alive burn?"*
5. *(Show them a real PatchShip diff / `https://patchship.vercel.app`)* *"If you could hand me your v1 and v2 OpenAPI specs tonight, which 3 customer/example repos would you want to test first?"*

Log every call below (goal: **15+ real conversations before Feb 22, 2027**):

| # | Company / Contact | Last Breaking Change | Pain / Cost Mentioned | Willing to Pilot? |
| --- | --- | --- | --- | --- |
| 1 | | | | |
| 2 | | | | |
| 3 | | | | |

---

## 3. 10-Minute YC Interview "Proof Nuggets" (Memorize!)

Keep every answer under **15 seconds**, lead with the punchline, and weave in real numbers:
* *"We shipped the live product, open docs, `/llms.txt`, and public repo in days—`https://patchship.vercel.app`."*
* *"Unlike Dependabot or LLM wrappers, our deterministic engine hits zero external APIs by default, locks test files out (`@patchship-ignore-file`), and proves `FAIL → PASS` before opening a PR."*
* *"We already caught and migrated real retired gateway model IDs in two production GitHub repos (`ClearMind` and `PeerPath`) while leaving distinct sibling IDs like `gemini-1.5-flash-8b` untouched."*
* *"Target deadline: **February 22, 2027 at 8:00 PM PT** (`ycombinator.com/apply`)."*
