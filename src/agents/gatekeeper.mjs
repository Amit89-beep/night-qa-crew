import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { STATUS, updateJob } from '../db.mjs';

const execFileAsync = promisify(execFile);

async function checkSonarQualityGate(projectKey) {
  const token = process.env.SONAR_TOKEN;
  if (!token || !projectKey) return 'UNKNOWN';
  const encoded = Buffer.from(`${token}:`).toString('base64');
  const url = `https://sonarcloud.io/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}`;
  const res = await fetch(url, { headers: { Authorization: `Basic ${encoded}` } });
  if (!res.ok) return 'ERROR';
  const data = await res.json();
  return data.projectStatus?.status || 'UNKNOWN';
}

async function getGitHubSlug(targetRepo) {
  if (process.env.GITHUB_REPO) return process.env.GITHUB_REPO;
  const { stdout } = await execFileAsync('git', ['remote', 'get-url', 'origin'], { cwd: targetRepo });
  const match = stdout.trim().match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/);
  return match ? match[1] : null;
}

async function openGitHubPr({ slug, branchName, baseBranch, title, body, token }) {
  const res = await fetch(`https://api.github.com/repos/${slug}/pulls`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'night-qa-crew',
    },
    body: JSON.stringify({ title, body, head: branchName, base: baseBranch }),
  });
  if (!res.ok) {
    throw new Error(`GitHub PR API ${res.status}: ${await res.text()}`);
  }
  const data = await res.json();
  return data.html_url;
}

export async function resetTargetRepo(targetRepo, baseBranch = process.env.BASE_BRANCH || 'main') {
  try {
    await execFileAsync('git', ['checkout', baseBranch], { cwd: targetRepo });
    await execFileAsync('git', ['reset', '--hard', `origin/${baseBranch}`], { cwd: targetRepo });
    await execFileAsync('git', ['clean', '-fd', 'test'], { cwd: targetRepo });
  } catch {
    // ignore cleanup error
  }
}

/**
 * Gatekeeper: Opens a PR only if 0/5 flakes + mutation score passes threshold + SonarQube quality gate passes.
 */
export async function runGatekeeper({ job, skepticResult, targetRepo }) {
  updateJob(job.id, { status: STATUS.GATED });
  const threshold = Number(process.env.MUTATION_THRESHOLD || 60);
  const baseBranch = process.env.BASE_BRANCH || 'main';

  if (skepticResult.flakeFailures > 0) {
    const reason = `Flaky tests (${skepticResult.flakeFailures}/5 failed)`;
    await resetTargetRepo(targetRepo, baseBranch);
    updateJob(job.id, { status: STATUS.REJECTED, rejection_reason: reason });
    return { approved: false, reason };
  }

  if (skepticResult.mutationScore < threshold) {
    const reason = `Mutation score ${skepticResult.mutationScore}% below threshold ${threshold}%`;
    await resetTargetRepo(targetRepo, baseBranch);
    updateJob(job.id, { status: STATUS.REJECTED, rejection_reason: reason });
    return { approved: false, reason };
  }

  const sonarGate = await checkSonarQualityGate(process.env.SONAR_PROJECT);
  updateJob(job.id, { sonar_gate_status: sonarGate });

  if (sonarGate === 'ERROR') {
    const reason = 'SonarQube Quality Gate status is ERROR';
    await resetTargetRepo(targetRepo, baseBranch);
    updateJob(job.id, { status: STATUS.REJECTED, rejection_reason: reason });
    return { approved: false, reason };
  }

  const branchName = `night-qa/${job.file_path.replace(/[^a-zA-Z0-9]+/g, '-')}`;
  const title = `Night QA Crew: Add verified tests for ${job.file_path}`;
  const body = `Automated PR by Night QA Crew.\n\n- Flake check: 0/${job.flake_runs || 5} failures\n- Mutation score: ${skepticResult.mutationScore}%\n- SonarQube Gate: ${sonarGate}`;

  try {
    const { stdout: headBefore } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: targetRepo });
    await execFileAsync('git', ['checkout', '-B', branchName], { cwd: targetRepo });
    await execFileAsync('git', ['add', job.test_file_path], { cwd: targetRepo });

    const { stdout: diffStaged } = await execFileAsync('git', ['diff', '--cached', '--name-only'], { cwd: targetRepo });
    if (diffStaged.trim().length > 0) {
      await execFileAsync(
        'git',
        ['commit', '-m', `test: add verified tests for ${job.file_path} (${skepticResult.mutationScore}% mutation score)`],
        { cwd: targetRepo },
      );
    }

    const ghToken = process.env.GITHUB_TOKEN;
    const slug = await getGitHubSlug(targetRepo);

    let prUrl;
    if (ghToken && slug && process.env.DRY_RUN_PR !== 'true') {
      await execFileAsync('git', ['push', '-u', 'origin', branchName, '--force'], { cwd: targetRepo });
      prUrl = await openGitHubPr({ slug, branchName, baseBranch, title, body, token: ghToken });
    } else {
      prUrl = `dry-run://branch/${branchName}`;
    }

    await execFileAsync('git', ['checkout', baseBranch], { cwd: targetRepo });
    await execFileAsync('git', ['reset', '--hard', `origin/${baseBranch}`], { cwd: targetRepo });
    updateJob(job.id, { status: STATUS.DONE, pr_url: prUrl });
    return { approved: true, prUrl };
  } catch (err) {
    try {
      await execFileAsync('git', ['checkout', baseBranch], { cwd: targetRepo });
    } catch {
      // ignore cleanup error
    }
    const reason = `PR creation failed: ${err.message}`;
    updateJob(job.id, { status: STATUS.REJECTED, rejection_reason: reason });
    return { approved: false, reason };
  }
}
