# Night QA Crew — Morning Report (10:35 AM)

![Night QA Crew — Morning Report Comic](morning-report-comic.jpg)

Good morning. Here is what happened while you were away:
- **3 verified pull request(s) opened** (0/5 flakes, 63.33%–85.9% Stryker mutation scores)
- **3 risky/unnecessary file(s) blocked** by the Trust Gate
- **Crash-safe SQLite recovery:** Interrupted jobs automatically resumed from checkpoint without re-running completed files
- **SonarQube Quality Gate:** Passed
- **Total LLM cost:** $0.1119 (1,213,092 tokens)
- **Needs you:** 3 pull request(s) ready to review & approve

## PRs Opened & Mutation Scores
- **src/url.ts** — Baseline: 0% | Mutation Score: 63.33% | PR: https://github.com/Amit89-beep/ufo-nightcrew/pull/1
- **src/utils.ts** — Baseline: 73.8% | Mutation Score: 83.52% | PR: https://github.com/Amit89-beep/ufo-nightcrew/pull/2
- **src/query.ts** — Baseline: 75.9% | Mutation Score: 85.9% | PR: https://github.com/Amit89-beep/ufo-nightcrew/pull/3

## What I Rejected and Why
- **src/punycode.ts** — Mutation score 59.77% below threshold 60% (Mutation: 59.77%, Flakes: 0/5)
- **src/encoding.ts** — Flaky tests (5/5 failed) (Mutation: N/A%, Flakes: 5/5)
- **src/parse.ts** — PR creation failed: GitHub PR API 422: {"message":"Validation Failed","errors":[{"resource":"PullRequest","code":"custom","message":"No commits between main and night-qa/src-parse-ts"}],"documentation_url":"https://docs.github.com/rest/pulls/pulls#create-a-pull-request","status":"422"} (Mutation: 77.3%, Flakes: 0/5)
