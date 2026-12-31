import { setTimeout as sleep } from "node:timers/promises";
import type { AskModel } from "./ai-reviewer.ts";
import type { GitHub } from "./github.ts";
import type { JobStore } from "./jobs.ts";
import { reviewPullRequest } from "./review.ts";

/** Runs the oldest waiting job. Returns false when there is nothing to do. */
export async function runNextJob(jobs: JobStore, github: GitHub, ask: AskModel): Promise<boolean> {
  const job = jobs.takeNext();
  if (!job) return false;
  const name = `${job.repo}#${job.pullRequest}`;
  try {
    const result = await reviewPullRequest(job, github, ask);
    jobs.finish(job, result);
    console.log(`${name}: ${result.status}, ${result.findings.length} comment(s)`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    jobs.fail(job, message.slice(0, 500));
    console.warn(`${name}: attempt ${job.attempts} failed: ${message}`);
  }
  return true;
}

export async function runWorker(jobs: JobStore, github: GitHub, ask: AskModel, stop: AbortSignal): Promise<void> {
  while (!stop.aborted) {
    const worked = await runNextJob(jobs, github, ask).catch((error) => {
      console.error("Worker error", error);
      return false;
    });
    if (!worked) await sleep(2000, undefined, { signal: stop }).catch(() => {});
  }
}
