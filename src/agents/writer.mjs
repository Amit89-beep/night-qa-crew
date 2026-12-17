import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { updateJob } from '../db.mjs';

const execFileAsync = promisify(execFile);

function resolveTirionBin() {
  return process.env.TIRION_BIN || 'C:\\Users\\amitd\\AppData\\Local\\Programs\\tirion\\tirion.exe';
}

/**
 * Writer: Calls `tirion --prompt` (or `--resume` on retry) to write/strengthen unit tests for a single file.
 */
export async function runWriter({ job, targetRepo, survivingMutantsPrompt = null }) {
  const timeoutSec = Number(process.env.TIRION_TIMEOUT || 180);
  const testFileGuess = job.test_file_path || `test/${path.basename(job.file_path, path.extname(job.file_path))}.test.ts`;

  const prompt = survivingMutantsPrompt
    ? `Stryker mutation testing found surviving mutants for ${job.file_path}. Strengthen ${testFileGuess} to kill these surviving mutants without breaking existing tests. Do NOT run pnpm, stryker, require(), or git. Verify ONLY with: .\\node_modules\\.bin\\vitest.cmd run ${testFileGuess} and stop as soon as all tests pass.\n\n${survivingMutantsPrompt}`
    : `Write comprehensive Vitest unit tests for ${job.file_path} in ${testFileGuess}. Cover edge cases, error paths, and branch conditions. Do NOT run pnpm, stryker, require(), or git. Verify ONLY with: .\\node_modules\\.bin\\vitest.cmd run ${testFileGuess} and stop as soon as all tests pass.`;

  const args = [
    '--prompt',
    prompt,
    '--prompt-permission-mode',
    'fail-on-ask',
    '--timeout',
    String(timeoutSec),
    '--format',
    'result-json',
  ];

  if (survivingMutantsPrompt && job.tirion_session_id) {
    args.push('--resume', job.tirion_session_id);
  }

  const { stdout } = await execFileAsync(resolveTirionBin(), args, {
    cwd: targetRepo,
    timeout: (timeoutSec + 30) * 1000,
    maxBuffer: 10 * 1024 * 1024,
  });

  let parsed = {};
  try {
    const jsonLine = stdout
      .split(/\r?\n/)
      .find((line) => line.trim().startsWith('{') && line.includes('"session_id"'));
    parsed = jsonLine ? JSON.parse(jsonLine) : JSON.parse(stdout.trim());
  } catch {
    parsed = { raw: stdout };
  }

  const sessionId = parsed.session_id || parsed.sessionId || job.tirion_session_id || null;
  const inputTokens = Number(parsed.usage?.turn?.input_tokens || parsed.usage?.input_tokens || 0);
  const outputTokens = Number(parsed.usage?.turn?.output_tokens || parsed.usage?.output_tokens || 0);
  const costUsd = Number(
    parsed.usage?.turn?.estimated_usd_micros != null
      ? parsed.usage.turn.estimated_usd_micros / 1_000_000
      : parsed.cost_usd || 0,
  );

  updateJob(job.id, {
    tirion_session_id: sessionId,
    test_file_path: testFileGuess,
    input_tokens: (job.input_tokens || 0) + inputTokens,
    output_tokens: (job.output_tokens || 0) + outputTokens,
    cost_usd: Number(((job.cost_usd || 0) + costUsd).toFixed(6)),
  });

  return { sessionId, testFileGuess, parsed };
}
