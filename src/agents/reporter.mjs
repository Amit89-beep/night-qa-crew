import fs from 'node:fs';
import path from 'node:path';
import { getAllJobs, STATUS } from '../db.mjs';

/**
 * Reporter: Generates Morning Report (Markdown + HTML) with coverage gains, mutation scores, PRs, token costs, and rejections.
 */
export function runReporter(outDir = path.resolve(process.cwd(), 'reports')) {
  fs.mkdirSync(outDir, { recursive: true });
  const jobs = getAllJobs();

  const done = jobs.filter((j) => j.status === STATUS.DONE);
  const rejected = jobs.filter((j) => j.status === STATUS.REJECTED);
  const totalCost = jobs.reduce((sum, j) => sum + (j.cost_usd || 0), 0);
  const totalTokens = jobs.reduce((sum, j) => sum + (j.input_tokens || 0) + (j.output_tokens || 0), 0);

  const md = [
    '# Night QA Crew — Morning Report',
    '',
    `Generated: ${new Date().toISOString()}`,
    '',
    '## Summary',
    `- **Files Processed:** ${jobs.length}`,
    `- **PRs Opened (DONE):** ${done.length}`,
    `- **Rejected:** ${rejected.length}`,
    `- **Total Tokens:** ${totalTokens.toLocaleString()}`,
    `- **Estimated Token Cost:** $${totalCost.toFixed(4)}`,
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
    body { font-family: system-ui, sans-serif; max-width: 860px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; color: #111827; }
    .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1rem; margin: 1.5rem 0; }
    .card { border: 1px solid #e5e7eb; border-radius: 8px; padding: 1rem; background: #f9fafb; }
    .card h3 { margin: 0 0 0.25rem; font-size: 0.85rem; color: #6b7280; }
    .card p { margin: 0; font-size: 1.5rem; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; margin-top: 1rem; }
    th, td { border: 1px solid #e5e7eb; padding: 0.5rem 0.75rem; text-align: left; }
    th { background: #f3f4f6; }
  </style>
</head>
<body>
  <h1>Night QA Crew — Morning Report</h1>
  <p>Generated: ${new Date().toISOString()}</p>
  <div class="cards">
    <div class="card"><h3>Files Queued</h3><p>${jobs.length}</p></div>
    <div class="card"><h3>PRs Opened</h3><p>${done.length}</p></div>
    <div class="card"><h3>Rejected</h3><p>${rejected.length}</p></div>
    <div class="card"><h3>Token Cost</h3><p>$${totalCost.toFixed(4)}</p></div>
  </div>
  <h2>Job Ledger</h2>
  <table>
    <thead><tr><th>File</th><th>Status</th><th>Baseline Cov</th><th>Mutation</th><th>PR / Rejection Reason</th></tr></thead>
    <tbody>
      ${jobs
        .map(
          (j) =>
            `<tr><td>${j.file_path}</td><td>${j.status}</td><td>${j.baseline_coverage}%</td><td>${j.mutation_score ?? '-'}%</td><td>${j.pr_url || j.rejection_reason || '-'}</td></tr>`,
        )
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
