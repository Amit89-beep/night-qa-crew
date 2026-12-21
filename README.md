# Night QA Crew

**An autonomous overnight test-generation & mutation-verification pipeline** built for the **WeMakeDevs Night Shift** hackathon (sponsored by **Sonar** & **Future AGI**).

Instead of trusting an AI to write tests and blindly opening PRs, **Night QA Crew** puts every generated test suite through a **5-agent Trust Gate** orchestrated on **Omega**:

```mermaid
flowchart LR
  S["1. Scout\n(SonarQube Cloud API)"] --> DB[("SQLite Queue\nQUEUED -> WRITING -> SKEPTIC_CHECK -> GATED -> DONE/REJECTED")]
  DB --> W["2. Writer\n(Tirion headless --prompt / --resume)"]
  W --> K["3. Skeptic (Trust Gate)\n5x Flake Check + File-Scoped Stryker"]
  K -->|"Surviving mutants (<=2 retries)"| W
  K -->|"0/5 flakes + mutation >= threshold"| G["4. Gatekeeper\n(SonarQube Quality Gate + GitHub PR)"]
  G --> R["5. Reporter\n(Morning Report: MD + HTML)"]
```

## Why It Wins Trust
- **Crash-Safe SQLite Checkpointing (`node:sqlite`):** Every job transitions deterministically (`QUEUED -> WRITING -> SKEPTIC_CHECK -> GATED -> DONE/REJECTED`). Any mid-flight crash automatically recovers back to `QUEUED` on restart.
- **Zero-Trust Verification (Skeptic):** Every generated test runs **5x** to catch flakiness (`0/5` required) and undergoes file-scoped **Stryker** mutation testing (`npx stryker run --mutate <file>`). Surviving mutant diffs are fed back to **Writer** via `tirion --resume`.
- **Quality Gating (SonarQube Cloud):** **Gatekeeper** verifies the SonarQube Cloud Quality Gate before opening a GitHub PR—and logs every rejected file with an explicit reason in **"What I Rejected and Why"**.

## Verified 6-Hour Unattended Results on [`Amit89-beep/ufo-nightcrew`](https://github.com/Amit89-beep/ufo-nightcrew)
- **PRs Opened (`3`):**
  - [`#1` — `src/url.ts`](https://github.com/Amit89-beep/ufo-nightcrew/pull/1): `0%` baseline → `0/5` flakes, **`63.33%`** mutation score
  - [`#2` — `src/utils.ts`](https://github.com/Amit89-beep/ufo-nightcrew/pull/2): `73.8%` baseline → `0/5` flakes, **`83.52%`** mutation score
  - [`#3` — `src/query.ts`](https://github.com/Amit89-beep/ufo-nightcrew/pull/3): `75.9%` baseline → `0/5` flakes, **`85.9%`** mutation score
- **Trust Gate Rejections Logged (`3`):**
  - `src/punycode.ts`: Rejected (`59.77%` mutation score `< 60%` threshold)
  - `src/encoding.ts`: Rejected (`5/5` flake failures)
  - `src/parse.ts`: Rejected (no net-new changes needed over existing `test/parse.test.ts`, `77.3%` mutation score)
- **Total 6-Hour Cost:** `1,213,092` tokens (**`$0.1119`**) | **Log:** [`logs/night-run-6h.log`](logs/night-run-6h.log)

## Tech Stack & AI Tools Used
- **Coding Agent:** **Tirion** (`0.5.0.983` — `--prompt`, `--resume`, `--prompt-permission-mode fail-on-ask`, `--format result-json`)
- **Orchestrator:** **Omega** (`@future-agi/omega-core` `1.4.1` — `OmegaRuntime` + `omega.agent.json`)
- **LLM Models:** **Google Gemini** (`gemini-3.5-flash-lite` / `gemini-3.1-flash-lite` via `GEMINI_API_KEY`)
- **Development Assistant:** **Antigravity** (used for scaffolding, debugging, and QA verification during the hackathon)
- **Mutation Testing:** **Stryker** (`@stryker-mutator/core` + `@stryker-mutator/vitest-runner`)
- **Quality Gate & Risk Ranking:** **SonarQube Cloud** Web API
- **State Store:** Built-in `node:sqlite` (WAL mode)

## Quick Start
```bash
cp .env.example .env
# Fill in SONAR_TOKEN, GITHUB_TOKEN, GEMINI_API_KEY, and TARGET_REPO

npm install
npm run validate   # Validate omega.agent.json
npm run scout      # Query SonarQube Cloud and populate SQLite queue
npm run omega      # Run the 5-agent crew via OmegaRuntime
npm run report     # Regenerate reports/morning-report.md & .html
```
