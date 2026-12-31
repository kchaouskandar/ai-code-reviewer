import { DatabaseSync } from "node:sqlite";
import type { Finding } from "./finding.ts";

export type JobStatus = "pending" | "running" | "done" | "superseded" | "failed";
export type NewJob = { repo: string; pullRequest: number; headSha: string; installationId: number };
export type Job = NewJob & {
  id: number;
  status: JobStatus;
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
  finishedAt: number | null;
  comments: number;
  tokens: number;
  error: string | null;
};
export type JobResult = { status: "done" | "superseded"; findings: Finding[]; tokens: number };

const MAX_ATTEMPTS = 3;

/** The list of reviews to do. It lives in SQLite, so a restart loses nothing. */
export class JobStore {
  readonly #db: DatabaseSync;
  readonly #retryMs: number;

  constructor(path: string, retryMs = 15_000) {
    this.#db = new DatabaseSync(path);
    this.#retryMs = retryMs;
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY,
        repo TEXT NOT NULL,
        pullRequest INTEGER NOT NULL,
        headSha TEXT NOT NULL,
        installationId INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        nextAttemptAt INTEGER NOT NULL DEFAULT 0,
        createdAt INTEGER NOT NULL,
        finishedAt INTEGER,
        comments INTEGER NOT NULL DEFAULT 0,
        tokens INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        UNIQUE (repo, pullRequest, headSha)
      );
      CREATE TABLE IF NOT EXISTS findings (
        id INTEGER PRIMARY KEY,
        jobId INTEGER NOT NULL REFERENCES jobs (id),
        path TEXT NOT NULL,
        line INTEGER NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        explanation TEXT NOT NULL,
        source TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS findings_job ON findings (jobId)`);
    // Jobs still marked running were interrupted by a crash or restart.
    this.#db.exec("UPDATE jobs SET status = 'pending' WHERE status = 'running'");
  }

  /** GitHub can send the same event twice: the UNIQUE rule keeps one job per commit. Returns false for a duplicate. */
  add(job: NewJob): boolean {
    const result = this.#db
      .prepare(`INSERT INTO jobs (repo, pullRequest, headSha, installationId, createdAt)
                VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .run(job.repo, job.pullRequest, job.headSha, job.installationId, Date.now());
    return result.changes === 1;
  }

  /** Picks the oldest waiting job and marks it running in a single statement, so it cannot be picked twice. */
  takeNext(): Job | undefined {
    return this.#db
      .prepare(`UPDATE jobs SET status = 'running', attempts = attempts + 1
                WHERE id = (SELECT id FROM jobs WHERE status = 'pending' AND nextAttemptAt <= ? ORDER BY id LIMIT 1)
                RETURNING *`)
      .get(Date.now()) as Job | undefined;
  }

  finish(job: Job, result: JobResult): void {
    const insert = this.#db.prepare(
      "INSERT INTO findings (jobId, path, line, severity, title, explanation, source) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    // One transaction: a job is never marked done without its findings.
    this.#db.exec("BEGIN");
    try {
      for (const f of result.findings) insert.run(job.id, f.path, f.line, f.severity, f.title, f.explanation, f.source);
      this.#db
        .prepare("UPDATE jobs SET status = ?, comments = ?, tokens = ?, error = NULL, finishedAt = ? WHERE id = ?")
        .run(result.status, result.findings.length, result.tokens, Date.now(), job.id);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Waits longer after each failure, then gives up. */
  fail(job: Job, message: string): void {
    const final = job.attempts >= MAX_ATTEMPTS;
    this.#db
      .prepare("UPDATE jobs SET status = ?, error = ?, nextAttemptAt = ?, finishedAt = ? WHERE id = ?")
      .run(final ? "failed" : "pending", message, Date.now() + this.#retryMs * job.attempts ** 2, final ? Date.now() : null, job.id);
  }

  /** Gives a failed job three new attempts. Returns false if it has not failed. */
  retry(id: number): boolean {
    const result = this.#db
      .prepare(`UPDATE jobs SET status = 'pending', attempts = 0, nextAttemptAt = 0, error = NULL, finishedAt = NULL
                WHERE id = ? AND status = 'failed'`)
      .run(id);
    return result.changes === 1;
  }

  get(id: number): Job | undefined {
    return this.#db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as Job | undefined;
  }

  findings(jobId: number): Finding[] {
    return this.#db
      .prepare("SELECT path, line, severity, title, explanation, source FROM findings WHERE jobId = ? ORDER BY id")
      .all(jobId) as Finding[];
  }

  latest(limit = 50): Job[] {
    return this.#db.prepare("SELECT * FROM jobs ORDER BY id DESC LIMIT ?").all(limit) as Job[];
  }

  totals() {
    return this.#db
      .prepare(`SELECT COUNT(*) FILTER (WHERE status = 'done') AS reviews, COUNT(*) FILTER (WHERE status = 'failed') AS failed,
                COALESCE(SUM(comments), 0) AS comments, COALESCE(SUM(tokens), 0) AS tokens FROM jobs`)
      .get() as { reviews: number; failed: number; comments: number; tokens: number };
  }

  close() {
    this.#db.close();
  }
}
