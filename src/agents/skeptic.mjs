import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { STATUS, updateJob } from '../db.mjs';

const execFileAsync = promisify(execFile);

/**
 * Skeptic (Trust Gate):
 * 1. Runs the target test file 5x to catch flakiness (must be 0/5 failures).
 * 2. Runs file-scoped Stryker (`npx stryker run --mutate <file>`) and extracts surviving mutant diffs.
 */
export async function runSkeptic({ job, targetRepo, testFile, flakeRuns = 5 }) {
  updateJob(job.id, { status: STATUS.SKEPTIC_CHECK });

  const vitestEntry = path.join(targetRepo, 'node_modules', 'vitest', 'vitest.mjs');
  let failures = 0;

  for (let i = 0; i < flakeRuns; i++) {
    try {
      await execFileAsync(process.execPath, [vitestEntry, 'run', testFile], {
        cwd: targetRepo,
        timeout: 60_000,
      });
    } catch {
      failures++;
    }
  }

  updateJob(job.id, { flake_runs: flakeRuns, flake_failures: failures });

  if (failures > 0) {
    return {
      passed: false,
      flakeFailures: failures,
      mutationScore: 0,
      survivingSummary: `Flaky test detected: ${failures}/${flakeRuns} runs failed.`,
    };
  }

  // Run file-scoped Stryker mutation testing
  const strykerEntry = path.join(targetRepo, 'node_modules', '@stryker-mutator', 'core', 'bin', 'stryker.js');
  try {
    await execFileAsync(
      process.execPath,
      [strykerEntry, 'run', '--mutate', job.file_path, '--reporters', 'json'],
      { cwd: targetRepo, timeout: 180_000, maxBuffer: 10 * 1024 * 1024 },
    );
  } catch (err) {
    // Stryker exits non-zero if threshold breaks, still writes report
    console.warn(`[Skeptic] Stryker exited with warning/error for ${job.file_path}:`, err.message);
  }

  const reportPath = path.join(targetRepo, 'reports', 'mutation', 'mutation.json');
  if (!fs.existsSync(reportPath)) {
    return {
      passed: false,
      flakeFailures: 0,
      mutationScore: 0,
      survivingSummary: 'Stryker mutation.json report was not generated.',
    };
  }

  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const fileReport = report.files?.[job.file_path] || Object.values(report.files || {})[0];
  const mutants = fileReport?.mutants || [];
  const total = mutants.filter((m) => m.status !== 'Ignored' && m.status !== 'CompileError').length;
  const killed = mutants.filter((m) => m.status === 'Killed' || m.status === 'Timeout').length;
  const surviving = mutants.filter((m) => m.status === 'Survived' || m.status === 'NoCoverage');

  const mutationScore = total > 0 ? Number(((killed / total) * 100).toFixed(2)) : 0;
  const survivingSummary = surviving
    .slice(0, 8)
    .map((m) => `- [${m.mutatorName}] line ${m.location?.start?.line}: ${m.replacement}`)
    .join('\n');

  updateJob(job.id, {
    mutation_score: mutationScore,
    surviving_mutants_summary: survivingSummary || null,
  });

  const threshold = Number(process.env.MUTATION_THRESHOLD || 60);
  return {
    passed: failures === 0 && mutationScore >= threshold,
    flakeFailures: failures,
    mutationScore,
    survivingSummary,
  };
}
