import { upsertQueuedJob } from '../db.mjs';

const SONAR_API_BASE = 'https://sonarcloud.io/api';

function authHeaders() {
  const token = process.env.SONAR_TOKEN;
  if (!token) throw new Error('SONAR_TOKEN is not set');
  const encoded = Buffer.from(`${token}:`).toString('base64');
  return { Authorization: `Basic ${encoded}` };
}

async function fetchCoverageTree(projectKey) {
  const url = `${SONAR_API_BASE}/measures/component_tree?component=${encodeURIComponent(
    projectKey,
  )}&metricKeys=coverage,ncloc&qualifiers=FIL&ps=100`;
  const res = await fetch(url, { headers: authHeaders() });
  if (!res.ok) throw new Error(`SonarQube measures API failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function fetchOpenIssuesByFile(projectKey) {
  const url = `${SONAR_API_BASE}/issues/search?componentKeys=${encodeURIComponent(
    projectKey,
  )}&resolved=false&ps=500`;
  const res = await fetch(url, { headers: authHeaders() });
  if (!res.ok) throw new Error(`SonarQube issues API failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  const counts = new Map();
  for (const issue of data.issues || []) {
    const file = issue.component?.split(':')[1];
    if (file) counts.set(file, (counts.get(file) || 0) + 1);
  }
  return counts;
}

/**
 * Scout: Queries SonarQube Cloud for low-coverage/open-issue files, ranks by risk, and pushes to SQLite.
 */
export async function runScout({ projectKey = process.env.SONAR_PROJECT, maxCoverage = 80 } = {}) {
  if (!projectKey) throw new Error('SONAR_PROJECT is not set');
  const [tree, issueCounts] = await Promise.all([
    fetchCoverageTree(projectKey),
    fetchOpenIssuesByFile(projectKey),
  ]);

  const queued = [];
  for (const comp of tree.components || []) {
    const filePath = comp.path;
    if (
      !filePath ||
      !filePath.startsWith('src/') ||
      !/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(filePath) ||
      filePath.endsWith('index.ts') ||
      filePath.includes('.test.')
    ) {
      continue;
    }

    const covMeasure = (comp.measures || []).find((m) => m.metric === 'coverage');
    const coverage = covMeasure ? Number.parseFloat(covMeasure.value) : 0;
    const openIssues = issueCounts.get(filePath) || 0;

    if (coverage >= maxCoverage && openIssues === 0) continue;

    const riskScore = Number(((100 - coverage) * (1 + openIssues * 0.5)).toFixed(2));
    upsertQueuedJob({ filePath, baselineCoverage: coverage, openIssues, riskScore });
    queued.push({ filePath, coverage, openIssues, riskScore });
  }

  queued.sort((a, b) => b.riskScore - a.riskScore);
  console.log(`[Scout] Queued ${queued.length} target file(s) from SonarQube Cloud.`);
  return queued;
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replaceAll('\\', '/')}`) {
  runScout().catch((err) => {
    console.error('[Scout] Error:', err.message);
    process.exit(1);
  });
}
