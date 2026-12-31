import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewWithAi } from "../src/ai-reviewer.ts";
import { loadCases } from "../bench/cases.ts";
import { addedLines, parsePatch, type FileDiff } from "../src/diff.ts";
import { clean } from "../src/review.ts";
import { redact, scanSecrets } from "../src/secrets.ts";

const fileOf = (...lines: string[]): FileDiff => ({
  path: "f",
  lines: lines.map((text, i) => ({ kind: "added", number: i + 1, text })),
});

test("diff: numbers lines across hunks", () => {
  const file = parsePatch(
    "a.ts",
    "@@ -1,3 +1,3 @@ class A\n one\n-old\n+new\n three\n@@ -10 +10,2 @@\n ten\n+eleven\n\\ No newline at end of file",
  );
  assert.deepEqual(addedLines(file).map((l) => [l.number, l.text]), [[2, "new"], [11, "eleven"]]);
  assert.equal(file.lines.length, 6);
  assert.equal(file.lines.find((l) => l.kind === "removed")!.number, null);
});

test("diff: keeps added lines that look like diff syntax", () => {
  const file = parsePatch("a.md", "@@ -0,0 +1,3 @@\n+@@ -1 +1 @@\n+++ b/x\n+");
  assert.deepEqual(addedLines(file).map((l) => l.text), ["@@ -1 +1 @@", "++ b/x", ""]);
});

// Built from pieces so that no scanner mistakes this file for a real leak.
const leaks = [
  '"Default": "Server=localhost,1433;Database=PFA;User Id=sa;Pass' + 'word=Str0ng!Pass;Encrypt=False"',
  'key = "AKIA' + 'ABCDEFGHIJKLMNOP"',
  "token: ghp_" + "a".repeat(36),
  "OPENROUTER=sk-" + "or-v1-0123456789abcdef0123",
  "-----BEGIN RSA PRIVATE " + "KEY-----",
  "var pass" + 'word = "hunter2hunter2";',
  "postgres://admin:" + "s3cretpw@db.internal/app",
];
for (const leak of leaks) {
  test(`secrets: finds and hides ${leak.slice(0, 12)}...`, () => {
    const findings = scanSecrets(fileOf(leak));
    assert.equal(findings.length, 1);
    assert.doesNotMatch(JSON.stringify(findings), /Str0ng|hunter2|s3cretpw/);
    assert.match(redact(fileOf(leak).lines)[0]!.text, /\[REDACTED\]/);
  });
}

for (const safe of [
  "const password = process.env.DB_PASSWORD;",
  'password = "your-password-here"',
  "Server=db;User Id=app;Password=${DB_PASSWORD}",
  '<input type="password" name="password">',
  'const url = "https://example.com:8080/a@b";',
  "passwordHash: string;",
]) {
  test(`secrets: ignores ${safe}`, () => assert.deepEqual(scanSecrets(fileOf(safe)), []));
}

test("secrets: ignores lines the pull request did not add", () => {
  const line = { kind: "context" as const, number: 1, text: "pass" + 'word = "hunter2hunter2"' };
  assert.deepEqual(scanSecrets({ path: "f", lines: [line] }), []);
});

test("secrets: hides a whole private key", () => {
  const lines = fileOf("a", "-----BEGIN PRIVATE " + "KEY-----", "MIIEv", "-----END PRIVATE KEY-----", "b").lines;
  assert.deepEqual(redact(lines).map((l) => l.text), ["a", "[REDACTED]", "[REDACTED]", "[REDACTED]", "b"]);
});

test("secrets: a huge line stays fast", () => {
  const start = performance.now();
  scanSecrets(fileOf("server=password".repeat(100_000)));
  assert.ok(performance.now() - start < 500);
});

const code = parsePatch("a.ts", "@@ -1,2 +1,4 @@\n class A\n+let x = 1 / 0;\n+let y;\n end");
const finding = (change: object = {}) =>
  JSON.stringify({
    findings: [
      { path: "a.ts", line: 2, quote: "let x = 1 / 0;", severity: "high", title: "t", explanation: "e", confidence: 0.9, ...change },
    ],
  });

async function review(answer: string, files = [code], real = true) {
  const sent: string[] = [];
  const result = await reviewWithAi(async (system, user) => {
    if (system.includes('"verdicts"')) return { text: JSON.stringify({ verdicts: [{ id: 0, real }] }), tokens: 1 };
    sent.push(user);
    return { text: answer, tokens: 1 };
  }, files);
  return { ...result, sent };
}

test("ai: reads an answer wrapped in reasoning and markdown", async () => {
  const { findings } = await review("<think>{hmm}</think>```json\n" + finding() + "\n```");
  assert.deepEqual(findings.map((f) => [f.line, f.severity]), [[2, "high"]]);
});

test("ai: corrects a miscounted line using the quote", async () => {
  assert.equal((await review(finding({ line: 40 }))).findings[0]!.line, 2);
});

for (const [name, change] of Object.entries({
  "another file": { path: "other.ts" },
  "invented code": { quote: "invented();" },
  "a line that was not added": { line: 1, quote: "class A" },
  "low confidence": { confidence: 0.3 },
  "a missing title": { title: undefined },
})) {
  test(`ai: rejects ${name}`, async () => assert.deepEqual((await review(finding(change))).findings, []));
}

for (const broken of ["Looks good to me!", '{"findings": [', '{"result": 1}', ""]) {
  test(`ai: "${broken}" is an error, not a clean review`, () => assert.rejects(review(broken)));
}

test("ai: drops a finding that the second check does not confirm", async () => {
  assert.equal((await review(finding())).findings.length, 1);
  assert.equal((await review(finding(), [code], false)).findings.length, 0);
});

test("ai: never receives secrets", async () => {
  const { sent } = await review('{"findings":[]}', [fileOf(leaks[0]!)]);
  assert.match(sent[0]!, /\[REDACTED\]/);
  assert.doesNotMatch(sent[0]!, /Str0ng/);
});

test("ai: splits large changes and reports what it skipped", async () => {
  const big = (path: string) => ({ ...fileOf(...Array<string>(400).fill("a".repeat(100))), path });
  const { sent, skippedFiles } = await review('{"findings":[]}', [0, 1, 2, 3, 4, 5].map((i) => big(`f${i}`)));
  assert.equal(sent.length, 6);
  assert.ok(skippedFiles.includes("f5") && !skippedFiles.includes("f0"));
});

test("benchmark: all cases are well formed", () => {
  assert.equal(loadCases().length, 50);
  assert.equal(loadCases("holdout").length, 20);
  for (const c of [...loadCases(), ...loadCases("holdout")]) {
    assert.equal(c.hasBug, c.bugLines.length > 0, c.id);
    assert.ok(!c.file.lines.some((l) => l.text.includes("§")), c.id);
  }
});

test("comments: code stays readable, HTML and mentions do not work", () => {
  assert.equal(clean("change to `i < n`"), "change to `i < n`");
  for (const bad of ["<img src=x>", "</details>", "<!-- hidden -->", "@everyone", "[a](http://evil.test)"])
    assert.ok(!clean(bad).includes(bad), bad);
});
