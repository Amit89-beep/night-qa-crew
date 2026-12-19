import fs from 'node:fs';
import path from 'node:path';
import { claimNextJob, getAllJobs, recoverInFlightJobs, STATUS, updateJob } from './db.mjs';
import { runScout } from './agents/scout.mjs';
import { runWriter } from './agents/writer.mjs';
import { runSkeptic } from './agents/skeptic.mjs';
import { resetTargetRepo, runGatekeeper } from './agents/gatekeeper.mjs';
import { runReporter } from './agents/reporter.mjs';

const LOG_DIR = path.resolve(process.cwd(), 'logs');
const LOG_PATH = path.join(LOG_DIR, 'night-run-6h.log');

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.appendFileSync(LOG_PATH, line + '\n', 'utf8');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processOneJob(targetRepo, maxRetries) {
  const job = claimNextJob();
  if (!job) return false;

  log(`[Orchestrator] Claimed ${job.file_path} (risk=${job.risk_score})`);
  try {
    let survivingPrompt = null;
    let skepticResult = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      updateJob(job.id, { retries: attempt });
      log(`[Writer] Running Tirion on ${job.file_path} (attempt ${attempt + 1}/${maxRetries + 1})`);
      const { sessionId, testFileGuess } = await runWriter({
        job,
        targetRepo,
        survivingMutantsPrompt: survivingPrompt,
      });
      job.tirion_session_id = sessionId;
      job.test_file_path = testFileGuess;

      log(`[Skeptic] Running 5x flake check + Stryker on ${job.file_path}`);
      skepticResult = await runSkeptic({ job, targetRepo, testFile: testFileGuess });
      log(
        `[Skeptic] Result for ${job.file_path}: flakes=${skepticResult.flakeFailures}/5, mutation=${skepticResult.mutationScore}%`,
      );

      if (skepticResult.passed) break;
      survivingPrompt = skepticResult.survivingSummary;
    }

    const gate = await runGatekeeper({ job, skepticResult, targetRepo });
    log(
      gate.approved
        ? `[Gatekeeper] APPROVED ${job.file_path} -> ${gate.prUrl}`
        : `[Gatekeeper] REJECTED ${job.file_path} -> ${gate.reason}`,
    );
  } catch (err) {
    log(`[Orchestrator] ERROR on ${job.file_path}: ${err.message}`);
    await resetTargetRepo(targetRepo);
    updateJob(job.id, { status: STATUS.REJECTED, rejection_reason: err.message });
  }
  return true;
}

async function main() {
  const targetRepo = process.env.TARGET_REPO;
  if (!targetRepo) throw new Error('TARGET_REPO is required');

  const hours = Number(process.env.OVERNIGHT_HOURS || 6);
  const pollMinutes = Number(process.env.POLL_INTERVAL_MINUTES || 20);
  const maxRetries = Number(process.env.MAX_RETRIES || 2);
  const durationMs = hours * 60 * 60 * 1000;
  const startedAt = Date.now();
  const endAt = startedAt + durationMs;

  log(`[Overnight] Starting ${hours}-hour unattended Night QA Crew shift (poll every ${pollMinutes}m).`);

  const recovered = recoverInFlightJobs();
  if (recovered > 0) {
    log(`[Overnight] Recovered ${recovered} interrupted in-flight job(s) back to QUEUED.`);
  }

  let cycle = 0;
  while (Date.now() < endAt) {
    cycle++;
    log(`[Overnight] --- Cycle #${cycle} ---`);

    try {
      const queued = await runScout();
      log(`[Scout] Polled SonarQube Cloud: ${queued.length} candidate(s) in queue.`);
    } catch (err) {
      log(`[Scout] Poll warning: ${err.message}`);
    }

    const processed = await processOneJob(targetRepo, maxRetries);
    if (!processed) {
      log('[Overnight] No QUEUED jobs right now; waiting for next SonarQube poll.');
    }

    runReporter();
    const jobs = getAllJobs();
    const counts = jobs.reduce((acc, j) => {
      acc[j.status] = (acc[j.status] || 0) + 1;
      return acc;
    }, {});
    const elapsedMin = Math.round((Date.now() - startedAt) / 60000);
    log(`[Heartbeat] Elapsed: ${elapsedMin}m/${Math.round(hours * 60)}m | Ledger: ${JSON.stringify(counts)}`);

    const remainingMs = endAt - Date.now();
    if (remainingMs <= 0) break;

    const waitMs = Math.min(pollMinutes * 60 * 1000, remainingMs);
    log(`[Overnight] Sleeping ${Math.round(waitMs / 60000)}m until next cycle...`);
    await sleep(waitMs);
  }

  runReporter();
  log(`[Overnight] Completed ${hours}-hour unattended shift. Log saved at ${LOG_PATH}`);
}

main().catch((err) => {
  log(`[Overnight] Fatal error: ${err.message}`);
  process.exit(1);
});
