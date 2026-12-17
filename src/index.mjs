import { recoverInFlightJobs, claimNextJob, updateJob, STATUS } from './db.mjs';
import { runScout } from './agents/scout.mjs';
import { runWriter } from './agents/writer.mjs';
import { runSkeptic } from './agents/skeptic.mjs';
import { runGatekeeper } from './agents/gatekeeper.mjs';
import { runReporter } from './agents/reporter.mjs';

async function main() {
  const targetRepo = process.env.TARGET_REPO;
  if (!targetRepo) throw new Error('TARGET_REPO environment variable is required');

  const recovered = recoverInFlightJobs();
  if (recovered > 0) {
    console.log(`[Orchestrator] Recovered ${recovered} in-flight job(s) back to QUEUED.`);
  }

  await runScout();

  const maxRetries = Number(process.env.MAX_RETRIES || 2);
  const maxFiles = Number(process.env.MAX_FILES || 0);
  let processed = 0;

  while (true) {
    if (maxFiles > 0 && processed >= maxFiles) break;
    const job = claimNextJob();
    if (!job) break;
    processed++;

    console.log(`\n[Orchestrator] Processing ${job.file_path} (risk=${job.risk_score})`);
    try {
      let survivingPrompt = null;
      let skepticResult = null;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        updateJob(job.id, { retries: attempt });
        const { sessionId, testFileGuess } = await runWriter({
          job,
          targetRepo,
          survivingMutantsPrompt: survivingPrompt,
        });
        job.tirion_session_id = sessionId;
        job.test_file_path = testFileGuess;

        skepticResult = await runSkeptic({ job, targetRepo, testFile: testFileGuess });
        if (skepticResult.passed) break;

        survivingPrompt = skepticResult.survivingSummary;
        console.log(
          `[Orchestrator] Skeptic retry ${attempt + 1}/${maxRetries} for ${job.file_path} (mutation=${skepticResult.mutationScore}%)`,
        );
      }

      await runGatekeeper({ job, skepticResult, targetRepo });
    } catch (err) {
      console.error(`[Orchestrator] Job failed for ${job.file_path}:`, err.message);
      updateJob(job.id, { status: STATUS.REJECTED, rejection_reason: err.message });
    }
  }

  runReporter();
}

main().catch((err) => {
  console.error('[Night QA Crew] Fatal:', err);
  process.exit(1);
});
