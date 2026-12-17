import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';

const DB_PATH = process.env.NIGHT_QA_DB || path.resolve(process.cwd(), 'night-qa.db');

export const STATUS = {
  QUEUED: 'QUEUED',
  WRITING: 'WRITING',
  SKEPTIC_CHECK: 'SKEPTIC_CHECK',
  GATED: 'GATED',
  DONE: 'DONE',
  REJECTED: 'REJECTED',
};

let _db = null;

export function getDb() {
  if (_db) return _db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  _db = new DatabaseSync(DB_PATH);
  _db.exec('PRAGMA journal_mode = WAL;');
  _db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_path TEXT NOT NULL UNIQUE,
      baseline_coverage REAL DEFAULT 0,
      open_issues INTEGER DEFAULT 0,
      risk_score REAL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'QUEUED',
      retries INTEGER DEFAULT 0,
      tirion_session_id TEXT,
      test_file_path TEXT,
      flake_runs INTEGER DEFAULT 0,
      flake_failures INTEGER DEFAULT 0,
      mutation_score REAL,
      surviving_mutants_summary TEXT,
      sonar_gate_status TEXT,
      pr_url TEXT,
      rejection_reason TEXT,
      input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      cost_usd REAL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  return _db;
}

/**
 * Crash-safe recovery: any job left mid-flight when the process died is returned to QUEUED.
 */
export function recoverInFlightJobs() {
  const db = getDb();
  const stmt = db.prepare(`
    UPDATE jobs
    SET status = 'QUEUED', updated_at = datetime('now')
    WHERE status IN ('WRITING', 'SKEPTIC_CHECK', 'GATED')
  `);
  const res = stmt.run();
  return res.changes;
}

export function upsertQueuedJob({ filePath, baselineCoverage, openIssues, riskScore }) {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO jobs (file_path, baseline_coverage, open_issues, risk_score, status)
    VALUES (?, ?, ?, ?, 'QUEUED')
    ON CONFLICT(file_path) DO UPDATE SET
      baseline_coverage = excluded.baseline_coverage,
      open_issues = excluded.open_issues,
      risk_score = excluded.risk_score,
      updated_at = datetime('now')
    WHERE jobs.status = 'QUEUED'
  `);
  return stmt.run(filePath, baselineCoverage, openIssues, riskScore);
}

export function claimNextJob() {
  const db = getDb();
  const row = db.prepare(`
    SELECT * FROM jobs WHERE status = 'QUEUED' ORDER BY risk_score DESC LIMIT 1
  `).get();
  if (!row) return null;
  db.prepare(`UPDATE jobs SET status = 'WRITING', updated_at = datetime('now') WHERE id = ?`).run(row.id);
  return { ...row, status: STATUS.WRITING };
}

export function updateJob(id, fields) {
  const db = getDb();
  const keys = Object.keys(fields);
  if (keys.length === 0) return;
  const setClause = keys.map((k) => `${k} = ?`).join(', ');
  const values = keys.map((k) => fields[k]);
  db.prepare(`UPDATE jobs SET ${setClause}, updated_at = datetime('now') WHERE id = ?`).run(...values, id);
}

export function getAllJobs() {
  const db = getDb();
  return db.prepare(`SELECT * FROM jobs ORDER BY risk_score DESC`).all();
}
