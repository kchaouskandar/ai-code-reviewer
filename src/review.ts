import { createHash } from "node:crypto";
import { reviewWithAi, type AiResult, type AskModel } from "./ai-reviewer.ts";
import { addedLines, parsePatch, type FileDiff } from "./diff.ts";
import type { Finding, Severity } from "./finding.ts";
import type { GitHub } from "./github.ts";
import type { Job, JobResult } from "./jobs.ts";
import { scanSecrets } from "./secrets.ts";

const MAX_COMMENTS = 10;
const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
const GENERATED_FILE =
  /(^|\/)(bin|obj|node_modules|dist|vendor)\/|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock)$|\.min\.(js|css)$/;

/** One review from start to finish: read the diff, find problems, post one GitHub review. */
export async function reviewPullRequest(job: Job, github: GitHub, ask: AskModel): Promise<JobResult> {
  const pr = { installationId: job.installationId, repo: job.repo, number: job.pullRequest };

  // A newer commit has its own job; comments on the old one would land on the wrong lines.
  if ((await github.getHeadSha(pr)) !== job.headSha) return { status: "superseded", findings: [], tokens: 0 };

  const existing = await github.getExistingText(pr);
  const reviewMarker = `<!-- ai-review:${job.headSha} -->`;
  // Posted just before a crash: do not post again.
  if (existing.includes(reviewMarker)) return { status: "done", findings: [], tokens: 0 };

  const changed = (await github.getFiles(pr)).filter((file) => file.status !== "removed");
  const withoutText = changed.filter((file) => file.patch === undefined).map((file) => file.filename);
  const files = changed.flatMap((file) => (file.patch === undefined ? [] : parsePatch(file.filename, file.patch)));

  const result = await findProblems(files, ask);
  // Leave out what was already reported on an earlier commit.
  const fresh = result.findings.filter((finding) => !existing.includes(fingerprint(finding, files)));
  const posted = fresh.slice(0, MAX_COMMENTS);
  const comments = posted.map((finding) => ({
    path: finding.path,
    line: finding.line,
    body: `${format(finding)}\n\n${fingerprint(finding, files)}`,
  }));
  const summary = summarise(comments.length, fresh.length, [...withoutText, ...result.skippedFiles]);
  await github.postReview(pr, job.headSha, `${summary}\n\n${reviewMarker}`, comments);

  return { status: "done", findings: posted, tokens: result.tokens };
}

/** Runs both checks and returns at most one finding per line, the most serious first. */
export async function findProblems(files: FileDiff[], ask: AskModel): Promise<AiResult> {
  const reviewable = files.filter((file) => addedLines(file).length > 0 && !GENERATED_FILE.test(file.path));
  const ai = await reviewWithAi(ask, reviewable);
  const byLine = new Map<string, Finding>();
  for (const finding of [...files.flatMap(scanSecrets), ...ai.findings]) {
    const place = `${finding.path}:${finding.line}`;
    if (!byLine.has(place)) byLine.set(place, finding);
  }
  return { ...ai, findings: [...byLine.values()].sort((a, b) => RANK[a.severity] - RANK[b.severity]) };
}

/** Identifies a finding by the code it points at, so it survives line shifts between commits. */
function fingerprint(finding: Finding, files: FileDiff[]): string {
  const file = files.find((f) => f.path === finding.path)!;
  const text = addedLines(file).find((line) => line.number === finding.line)!.text.trim();
  const hash = createHash("sha256").update(`${finding.path}\n${finding.source}\n${text}`).digest("hex");
  return `<!-- ai-finding:${hash.slice(0, 16)} -->`;
}

const format = (finding: Finding) =>
  `**${finding.severity.toUpperCase()}: ${clean(finding.title)}**\n\n${clean(finding.explanation)}`;

/**
 * AI text is influenced by untrusted code: no mentions, images, links or hidden HTML.
 * An invisible space breaks them. "&lt;" would be shown as is inside code, and "i < n" must stay readable.
 */
export const clean = (text: string) =>
  text.replace(/<(?=[a-z/!?])/gi, "<\u200B").replaceAll("](", "] (").replaceAll("://", ":\u200B//").replaceAll("@", "@\u200B");

function summarise(posted: number, total: number, notReviewed: string[]): string {
  let text = posted === 0 ? "No new problems found." : `${posted} problem(s) to check.`;
  if (total > posted) text += ` ${total - posted} less important one(s) not shown.`;
  if (notReviewed.length > 0) {
    const names = notReviewed.slice(0, 20).map((name) => `\`${name.replaceAll("`", "")}\``).join(", ");
    const more = notReviewed.length > 20 ? ` and ${notReviewed.length - 20} more` : "";
    text += `\n\nNot fully reviewed (too large or binary): ${names}${more}`;
  }
  return `### AI code review\n\n${text}\n\n_Automated review: it can miss bugs or be wrong._`;
}
