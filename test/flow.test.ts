import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { GitHub, type ReviewComment } from "../src/github.ts";
import { JobStore } from "../src/jobs.ts";
import { createServer } from "../src/server.ts";
import { runNextJob } from "../src/worker.ts";

// The real server, job store and Octokit, against a fake GitHub and a fake AI.
const SECRET = "test-secret";
const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const BUG = JSON.stringify({
  findings: [
    {
      path: "a.ts", line: 1, quote: "const x = total / count;", severity: "high", title: "Division by zero",
      explanation: "Ping @everyone ![x](http://evil.test/a)", confidence: 0.95,
    },
  ],
});

type Review = { event: string; commit_id: string; body: string; comments: (ReviewComment & { side: string })[] };
let head: string, patch: string, answer: string, posted: Review[];
let jobs: JobStore, server: ReturnType<typeof createServer>, github: GitHub;

async function fakeGitHub(url: string, options: { method?: string; body?: string } = {}) {
  const path = new URL(url).pathname;
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
  if (path.endsWith("/access_tokens"))
    return json({ token: "t", expires_at: new Date(Date.now() + 3_600_000).toISOString(), permissions: {} }, 201);
  if (options.method === "POST") {
    posted.push(JSON.parse(options.body!));
    return json({ id: 1 });
  }
  if (path.endsWith("/files")) return json([{ filename: "a.ts", status: "added", patch }]);
  if (path.endsWith("/reviews")) return json(posted.map(({ body }) => ({ body })));
  if (path.endsWith("/comments")) return json(posted.flatMap((review) => review.comments));
  return json({ head: { sha: head } });
}

beforeEach(() => {
  head = "sha1";
  patch = "@@ -0,0 +1 @@\n+const x = total / count;";
  answer = BUG;
  posted = [];
  jobs = new JobStore(":memory:", 0);
  github = new GitHub(
    { GITHUB_APP_ID: "1", GITHUB_WEBHOOK_SECRET: SECRET, GITHUB_API_URL: "http://github.test", privateKey },
    { request: { fetch: fakeGitHub }, throttle: { enabled: false }, retry: { enabled: false } },
  );
  server = createServer({ jobs, github, ask, token: "dash", appSlug: "my-app" });
});
afterEach(async () => {
  await server.close();
  jobs.close();
});

async function send({ sha = "sha1", action = "opened", draft = false, secret = SECRET, signature = "" } = {}) {
  const payload = JSON.stringify({
    action,
    pull_request: { number: 7, draft, head: { sha } },
    repository: { full_name: "me/repo" },
    installation: { id: 5 },
  });
  const response = await server.inject({
    method: "POST",
    url: "/webhook",
    payload,
    headers: {
      "content-type": "application/json",
      "x-github-event": "pull_request",
      "x-hub-signature-256": signature || "sha256=" + createHmac("sha256", secret).update(payload).digest("hex"),
    },
  });
  return response.statusCode;
}
// The second check confirms everything here; the unit tests cover a refusal.
const ask = async (system: string) =>
  system.includes('"verdicts"')
    ? { text: '{"verdicts":[{"id":0,"real":true}]}', tokens: 5 }
    : { text: answer, tokens: 10 };
const work = () => runNextJob(jobs, github, ask);

test("comments on the buggy line with safe text", async () => {
  assert.equal(await send(), 202);
  await work();
  assert.equal(posted.length, 1);
  const [comment, ...rest] = posted[0]!.comments;
  assert.equal(rest.length, 0);
  assert.deepEqual([posted[0]!.event, posted[0]!.commit_id], ["COMMENT", "sha1"]);
  assert.deepEqual([comment!.path, comment!.line, comment!.side], ["a.ts", 1, "RIGHT"]);
  assert.ok(!comment!.body.includes("@everyone") && !comment!.body.includes("](http"));
  assert.deepEqual({ ...jobs.totals() }, { reviews: 1, failed: 0, comments: 1, tokens: 15 });
});

test("rejects wrong or malformed signatures", async () => {
  assert.equal(await send({ secret: "wrong" }), 401);
  assert.equal(await send({ signature: "sha256=00" }), 401);
  assert.equal(await send({ signature: "nonsense" }), 401);
  assert.equal(jobs.latest().length, 0);
});

test("ignores drafts and other actions", async () => {
  await send({ draft: true });
  await send({ action: "closed" });
  assert.equal(jobs.latest().length, 0);
});

test("the same event twice gives one review", async () => {
  await send();
  assert.equal(await send(), 200);
  assert.equal(await work(), true);
  assert.equal(await work(), false);
  assert.equal(posted.length, 1);
});

test("a new commit does not repeat an old comment", async () => {
  await send();
  await work();
  head = "sha2";
  patch = "@@ -0,0 +1,2 @@\n+// moved down\n+const x = total / count;";
  await send({ sha: "sha2", action: "synchronize" });
  await work();
  assert.deepEqual(posted.map((review) => review.comments.length), [1, 0]);
});

test("skips a commit that is no longer the latest", async () => {
  head = "newer";
  await send();
  await work();
  assert.equal(jobs.latest()[0]!.status, "superseded");
  assert.equal(posted.length, 0);
});

test("retries after a failure, then gives up after three", async () => {
  answer = "not json";
  await send();
  await work();
  assert.deepEqual([jobs.latest()[0]!.status, jobs.latest()[0]!.attempts], ["pending", 1]);
  await work();
  await work();
  assert.equal(jobs.latest()[0]!.status, "failed");
  assert.equal(await work(), false);
  assert.equal(posted.length, 0);
});

test("recovers when a retry succeeds", async () => {
  answer = "not json";
  await send();
  await work();
  answer = BUG;
  await work();
  assert.deepEqual([jobs.latest()[0]!.status, jobs.latest()[0]!.error, posted.length], ["done", null, 1]);
});

test("the dashboard needs the token", async () => {
  await send();
  const get = (authorization?: string) =>
    server.inject({ url: "/api/reviews", headers: authorization ? { authorization } : {} });
  assert.equal((await get()).statusCode, 401);
  assert.equal((await get("Bearer wrong")).statusCode, 401);
  const response = await get("Bearer dash");
  assert.equal(response.json().jobs[0].repo, "me/repo");

  const off = createServer({ jobs, github, ask });
  assert.equal((await off.inject({ url: "/api/reviews", headers: { authorization: "Bearer undefined" } })).statusCode, 404);
});

const api = (method: "GET" | "POST", url: string, payload?: object) =>
  server.inject({ method, url, headers: { authorization: "Bearer dash" }, ...(payload && { payload }) });

test("review details list the findings", async () => {
  await send();
  await work();
  const body = (await api("GET", "/api/reviews/1")).json();
  assert.deepEqual([body.repo, body.findings.length, body.findings[0].title], ["me/repo", 1, "Division by zero"]);
  assert.equal(body.installationId, undefined);
  assert.equal((await api("GET", "/api/reviews/99")).statusCode, 404);
  assert.equal((await api("GET", "/api/reviews/abc")).statusCode, 404);
});

test("only a failed review can be retried", async () => {
  answer = "not json";
  await send();
  assert.equal((await api("POST", "/api/reviews/1/retry")).statusCode, 409);
  for (let i = 0; i < 3; i++) await work();
  assert.equal(jobs.latest()[0]!.status, "failed");
  answer = BUG;
  assert.equal((await api("POST", "/api/reviews/1/retry")).statusCode, 202);
  await work();
  assert.deepEqual([jobs.latest()[0]!.status, posted.length], ["done", 1]);
});

test("try-it reviews pasted code and handles bad input and AI failures", async () => {
  const good = await api("POST", "/api/try", { path: "a.ts", code: "const x = total / count;" });
  assert.equal(good.json().findings[0].title, "Division by zero");
  assert.equal((await api("POST", "/api/try", { path: "a.ts", code: "" })).statusCode, 400);
  assert.equal((await api("POST", "/api/try", { path: "a.ts", code: "x".repeat(20_001) })).statusCode, 400);
  answer = "not json";
  assert.equal((await api("POST", "/api/try", { path: "a.ts", code: "x" })).statusCode, 502);
  assert.equal(posted.length, 0);
});

test("every private route needs the token, the install link does not", async () => {
  for (const [method, url] of [["GET", "/api/reviews/1"], ["POST", "/api/reviews/1/retry"], ["POST", "/api/try"]] as const)
    assert.equal((await server.inject({ method, url })).statusCode, 401, url);
  const info = await server.inject({ url: "/api/info" });
  assert.equal(info.json().installUrl, "https://github.com/apps/my-app/installations/new");
});
