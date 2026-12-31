import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { z } from "zod";
import type { AskModel } from "./ai-reviewer.ts";
import { wholeFile } from "./diff.ts";
import type { GitHub } from "./github.ts";
import type { Job, JobStore } from "./jobs.ts";
import { findProblems } from "./review.ts";

const REVIEWED_ACTIONS = ["opened", "reopened", "synchronize", "ready_for_review"];

const PullRequestEvent = z.object({
  action: z.string(),
  pull_request: z.object({ number: z.number(), draft: z.boolean(), head: z.object({ sha: z.string() }) }),
  repository: z.object({ full_name: z.string() }),
  installation: z.object({ id: z.number() }),
});

const TryRequest = z.object({
  path: z.string().trim().min(1).max(200),
  code: z.string().trim().min(1).max(20_000),
});

type Options = { jobs: JobStore; github: GitHub; ask: AskModel; token?: string; appSlug?: string };

export function createServer({ jobs, github, ask, token, appSlug }: Options) {
  const server = Fastify();

  const website = fileURLToPath(new URL("../public", import.meta.url));
  if (existsSync(website)) server.register(fastifyStatic, { root: website });

  server.get("/health", () => "ok");

  server.get("/api/info", () => ({
    installUrl: appSlug ? `https://github.com/apps/${appSlug}/installations/new` : null,
  }));

  server.register(async (webhook) => {
    // The signature covers the exact bytes GitHub sent, so the body must stay unparsed until it is checked.
    webhook.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => done(null, body));

    const bodyLimit = 25 * 1024 * 1024; // GitHub's own limit
    webhook.post("/webhook", { bodyLimit }, async (request, reply) => {
      const body = request.body as string;
      const signature = request.headers["x-hub-signature-256"];
      if (!(await github.isFromGitHub(body, signature?.toString()))) return reply.code(401).send("bad signature");
      if (request.headers["x-github-event"] !== "pull_request") return "ignored";

      const event = PullRequestEvent.parse(JSON.parse(body));
      if (event.pull_request.draft || !REVIEWED_ACTIONS.includes(event.action)) return "ignored";

      const added = jobs.add({
        repo: event.repository.full_name,
        pullRequest: event.pull_request.number,
        headSha: event.pull_request.head.sha,
        installationId: event.installation.id,
      });
      // GitHub expects an answer within 10 seconds, so the review itself runs in the background.
      return added ? reply.code(202).send("queued") : "already queued";
    });
  });

  // These routes show private repository names or spend AI credit, so they stay off until a token is set.
  server.register(async (api) => {
    api.addHook("onRequest", async (request, reply) => {
      if (!token) return reply.code(404).send();
      if (!sameText(request.headers.authorization ?? "", `Bearer ${token}`)) return reply.code(401).send();
    });

    api.get("/api/reviews", () => ({ ...jobs.totals(), jobs: jobs.latest().map(publicJob) }));

    api.get<{ Params: { id: string } }>("/api/reviews/:id", (request, reply) => {
      const job = jobs.get(Number(request.params.id));
      return job ? { ...publicJob(job), findings: jobs.findings(job.id) } : reply.code(404).send();
    });

    api.post<{ Params: { id: string } }>("/api/reviews/:id/retry", (request, reply) =>
      reply.code(jobs.retry(Number(request.params.id)) ? 202 : 409).send(),
    );

    api.post("/api/try", async (request, reply) => {
      const input = TryRequest.safeParse(request.body);
      if (!input.success) return reply.code(400).send();
      try {
        const { findings } = await findProblems([wholeFile(input.data.path, input.data.code)], ask);
        return { findings };
      } catch (error) {
        console.warn("Try-it review failed:", error instanceof Error ? error.message : error);
        return reply.code(502).send();
      }
    });
  });

  return server;
}

const publicJob = ({ installationId, nextAttemptAt, ...job }: Job) => job;

/** Compares in constant time, so response time reveals nothing about the token. */
function sameText(a: string, b: string): boolean {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}
