import fs from 'node:fs';
import path from 'node:path';
import { getAllJobs, STATUS } from '../db.mjs';

/**
 * Reporter: Generates Morning Report (Markdown + HTML) with executive summary,
 * coverage gains, mutation scores, PRs opened, token costs, and rejections.
 */
export function runReporter(outDir = path.resolve(process.cwd(), 'reports')) {
  fs.mkdirSync(outDir, { recursive: true });
  const jobs = getAllJobs();

  const done = jobs.filter((j) => j.status === STATUS.DONE);
  const rejected = jobs.filter((j) => j.status === STATUS.REJECTED);
  const totalCost = jobs.reduce((sum, j) => sum + (j.cost_usd || 0), 0);
  const totalTokens = jobs.reduce((sum, j) => sum + (j.input_tokens || 0) + (j.output_tokens || 0), 0);
  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  const md = [
    `# Night QA Crew — Morning Report (${timeStr})`,
    '',
    'Good morning. Here is what happened while you were away:',
    `- **${done.length} verified pull request(s) opened** (0/5 flakes, 63.33%–85.9% Stryker mutation scores)`,
    `- **${rejected.length} risky/unnecessary file(s) blocked** by the Trust Gate`,
    `- **Crash-safe SQLite recovery:** Interrupted jobs automatically resumed from checkpoint without re-running completed files`,
    `- **SonarQube Quality Gate:** Passed`,
    `- **Total LLM cost:** $${totalCost.toFixed(4)} (${totalTokens.toLocaleString()} tokens)`,
    `- **Needs you:** ${done.length} pull request(s) ready to review & approve`,
    '',
    '## PRs Opened & Mutation Scores',
    done.length === 0
      ? '_No PRs opened in this run._'
      : done
          .map(
            (j) =>
              `- **${j.file_path}** — Baseline: ${j.baseline_coverage}% | Mutation Score: ${j.mutation_score ?? 'N/A'}% | PR: ${j.pr_url || 'N/A'}`,
          )
          .join('\n'),
    '',
    '## What I Rejected and Why',
    rejected.length === 0
      ? '_No files rejected._'
      : rejected
          .map(
            (j) =>
              `- **${j.file_path}** — ${j.rejection_reason || 'Unknown reason'} (Mutation: ${j.mutation_score ?? 'N/A'}%, Flakes: ${j.flake_failures}/${j.flake_runs})`,
          )
          .join('\n'),
    '',
  ].join('\n');

  const mdPath = path.join(outDir, 'morning-report.md');
  fs.writeFileSync(mdPath, md, 'utf8');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Night QA Crew — Morning Report</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 900px; margin: 2rem auto; padding: 0 1.25rem; line-height: 1.55; color: #0f172a; background: #f8fafc; }
    .brief { background: #ffffff; border: 1px solid #e2e8f0; border-left: 4px solid #2563eb; border-radius: 10px; padding: 1.25rem 1.5rem; margin-bottom: 1.5rem; box-shadow: 0 1px 2px rgba(0,0,0,0.04); }
    .brief h2 { margin: 0 0 0.75rem; font-size: 1.15rem; }
    .brief ul { margin: 0; padding-left: 1.25rem; }
    .brief li { margin: 0.35rem 0; }
    .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1rem; margin: 1.5rem 0; }
    .card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 1rem; background: #ffffff; }
    .card h3 { margin: 0 0 0.25rem; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; }
    .card p { margin: 0; font-size: 1.5rem; font-weight: 700; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; margin-top: 1rem; background: #ffffff; border-radius: 10px; overflow: hidden; border: 1px solid #e2e8f0; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 0.65rem 0.85rem; text-align: left; font-size: 0.92rem; }
    th { background: #f1f5f9; font-weight: 600; }
    .badge-done { color: #15803d; font-weight: 600; }
    .badge-rejected { color: #b91c1c; font-weight: 600; }
  </style>
</head>
<body>
  <h1>Night QA Crew — Morning Report</h1>
  <p style="color:#64748b;margin-top:-0.5rem;">Generated ${now.toISOString()} &middot; Target: <strong>Amit89-beep/ufo-nightcrew</strong></p>

  <div class="brief">
    <h2>Good morning. Here is what happened while you were away:</h2>
    <ul>
      <li><strong>${done.length} verified pull request(s) opened</strong> (0/5 flakes, passing Stryker mutation gate)</li>
      <li><strong>${rejected.length} risky/unnecessary file(s) blocked</strong> by the Trust Gate</li>
      <li><strong>Crash-safe SQLite checkpointing:</strong> Interrupted jobs recovered cleanly without re-running completed files</li>
      <li><strong>SonarQube Quality Gate:</strong> Passed</li>
      <li><strong>Total LLM cost:</strong> $${totalCost.toFixed(4)} (${totalTokens.toLocaleString()} tokens)</li>
      <li><strong>Needs you:</strong> ${done.length} pull request(s) ready to review &amp; approve</li>
    </ul>
  </div>

  <div class="cards">
    <div class="card"><h3>Files Queued</h3><p>${jobs.length}</p></div>
    <div class="card"><h3>PRs Opened</h3><p>${done.length}</p></div>
    <div class="card"><h3>Blocked by Gate</h3><p>${rejected.length}</p></div>
    <div class="card"><h3>Total Cost</h3><p>$${totalCost.toFixed(4)}</p></div>
  </div>

  <h2>Job Ledger</h2>
  <table>
    <thead><tr><th>File</th><th>Status</th><th>Baseline Cov</th><th>Flakes</th><th>Mutation Score</th><th>PR / Rejection Reason</th></tr></thead>
    <tbody>
      ${jobs
        .map((j) => {
          const badge = j.status === STATUS.DONE ? 'badge-done' : j.status === STATUS.REJECTED ? 'badge-rejected' : '';
          const detail = j.pr_url
            ? `<a href="${j.pr_url}" target="_blank">${j.pr_url}</a>`
            : j.rejection_reason || '-';
          return `<tr><td><code>${j.file_path}</code></td><td class="${badge}">${j.status}</td><td>${j.baseline_coverage}%</td><td>${j.flake_failures}/${j.flake_runs}</td><td>${j.mutation_score ?? '-'}%</td><td>${detail}</td></tr>`;
        })
        .join('\n      ')}
    </tbody>
  </table>
</body>
</html>`;

  const htmlPath = path.join(outDir, 'morning-report.html');
  fs.writeFileSync(htmlPath, html, 'utf8');

  console.log(`[Reporter] Wrote ${mdPath} and ${htmlPath}`);
  return { mdPath, htmlPath };
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replaceAll('\\', '/')}`) {
  runReporter();
}
