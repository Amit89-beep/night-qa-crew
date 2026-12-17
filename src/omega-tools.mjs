import { jsonObjectSchema, tool } from '@future-agi/omega-core';
import { claimNextJob, getDb, recoverInFlightJobs } from './db.mjs';
import { runScout } from './agents/scout.mjs';
import { runWriter } from './agents/writer.mjs';
import { runSkeptic } from './agents/skeptic.mjs';
import { runGatekeeper } from './agents/gatekeeper.mjs';
import { runReporter } from './agents/reporter.mjs';

function resolveActiveJob(input) {
  const db = getDb();
  if (input?.jobId) {
    const byId = db.prepare('SELECT * FROM jobs WHERE id = ?').get(input.jobId);
    if (byId) return byId;
  }
  if (input?.filePath) {
    const byPath = db.prepare('SELECT * FROM jobs WHERE file_path = ?').get(input.filePath);
    if (byPath) return byPath;
  }
  if (input?.job?.id) {
    const byNested = db.prepare('SELECT * FROM jobs WHERE id = ?').get(input.job.id);
    if (byNested) return byNested;
  }
  return db
    .prepare(
      "SELECT * FROM jobs WHERE status IN ('WRITING', 'SKEPTIC_CHECK', 'GATED') ORDER BY updated_at DESC LIMIT 1",
    )
    .get();
}

export function createNightQaTools(targetRepo) {
  return [
    tool({
      name: 'scout_sonarqube',
      description: 'Query SonarQube Cloud for low-coverage/open-issue files, rank by risk, and push to SQLite queue.',
      inputSchema: jsonObjectSchema({}, { additionalProperties: true }),
      async execute() {
        const recovered = recoverInFlightJobs();
        const queued = await runScout();
        return { recovered, queuedCount: queued.length, topTargets: queued.slice(0, 5) };
      },
    }),
    tool({
      name: 'writer_tirion',
      description: 'Claim next QUEUED file (or retry an active job) and run Tirion headlessly to write/strengthen Vitest unit tests.',
      inputSchema: jsonObjectSchema({}, { additionalProperties: true }),
      async execute(input) {
        const job = input?.survivingMutantsPrompt ? resolveActiveJob(input) : claimNextJob();
        if (!job) return { done: true, message: 'No QUEUED jobs remaining.' };
        const res = await runWriter({
          job,
          targetRepo,
          survivingMutantsPrompt: input?.survivingMutantsPrompt || null,
        });
        return {
          jobId: job.id,
          filePath: job.file_path,
          testFile: res.testFileGuess,
          sessionId: res.sessionId,
        };
      },
    }),
    tool({
      name: 'skeptic_trust_gate',
      description: 'Run 5x flake check and file-scoped Stryker mutation testing on the active job.',
      inputSchema: jsonObjectSchema({}, { additionalProperties: true }),
      async execute(input) {
        const job = resolveActiveJob(input);
        if (!job) throw new Error('No active job found for skeptic_trust_gate');
        const testFile = input?.testFile || job.test_file_path;
        return runSkeptic({ job, targetRepo, testFile });
      },
    }),
    tool({
      name: 'gatekeeper_pr',
      description: 'Verify 0/5 flakes, mutation score threshold, and SonarQube Quality Gate, then open PR or log rejection.',
      inputSchema: jsonObjectSchema({}, { additionalProperties: true }),
      async execute(input) {
        const job = resolveActiveJob(input);
        if (!job) throw new Error('No active job found for gatekeeper_pr');
        const skepticResult = input?.skepticResult || {
          flakeFailures: job.flake_failures ?? 0,
          mutationScore: job.mutation_score ?? 0,
        };
        return runGatekeeper({ job, skepticResult, targetRepo });
      },
    }),
    tool({
      name: 'reporter_morning',
      description: 'Generate Morning Report (Markdown + HTML) from SQLite job ledger.',
      inputSchema: jsonObjectSchema({}, { additionalProperties: true }),
      async execute() {
        return runReporter();
      },
    }),
  ];
}
