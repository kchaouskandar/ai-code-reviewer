// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";

const job = {
  id: 3, repo: "me/repo", pullRequest: 7, headSha: "abcdef123", status: "failed", attempts: 3,
  createdAt: 1000, finishedAt: 3500, comments: 0, tokens: 0, error: "AI down",
};
const finding = { path: "a.ts", line: 2, severity: "high", title: "Division by zero", explanation: "count is 0", source: "ai" };

let requests: string[];
let tryStatus: number;

beforeEach(() => {
  requests = [];
  tryStatus = 200;
  // Recent browsers return a Promise here; React must not treat it as a cleanup function.
  window.scrollTo = vi.fn(() => Promise.resolve()) as unknown as typeof window.scrollTo;
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    requests.push(`${init.method ?? "GET"} ${path}`);
    if (path === "/api/info") return json({ installUrl: "https://github.com/apps/x/installations/new" });
    if (new Headers(init.headers).get("Authorization") !== "Bearer good") return json(null, 401);
    if (path === "/api/try") return json({ findings: [finding] }, tryStatus);
    if (path.endsWith("/retry")) {
      job.status = "pending";
      return json(null, 202);
    }
    if (path === "/api/reviews/3") return json({ ...job, findings: job.status === "done" ? [finding] : [] });
    return json({ reviews: 12, failed: 1, comments: 34, tokens: 5600, jobs: [job] });
  });
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  job.status = "failed";
});

function open(route: string, token = "good") {
  if (token) sessionStorage.setItem("dashboard-token", token);
  window.location.hash = route;
  render(<App />);
  return userEvent.setup();
}

test("home is public and links to the installation", async () => {
  open("/", "");
  const link = await screen.findByRole("link", { name: "Install on GitHub" });
  expect(link.getAttribute("href")).toContain("/apps/x/");
});

test("private pages ask for the token, reject a wrong one and accept the right one", async () => {
  const user = open("/reviews", "");
  await user.type(screen.getByLabelText("Dashboard token"), "bad{Enter}");
  expect((await screen.findByRole("alert")).textContent).toBe("That token is not correct.");
  await user.clear(screen.getByLabelText("Dashboard token"));
  await user.type(screen.getByLabelText("Dashboard token"), "good{Enter}");
  expect(await screen.findByRole("link", { name: "me/repo #7" })).toBeTruthy();
  expect(screen.getByText("34")).toBeTruthy();
});

test("an expired token leads back to sign-in", async () => {
  open("/reviews", "old");
  expect(await screen.findByLabelText("Dashboard token")).toBeTruthy();
  expect(sessionStorage.getItem("dashboard-token")).toBeNull();
});

test("a failed review shows its error and can be retried", async () => {
  const user = open("/reviews/3");
  expect(await screen.findByText(/AI down/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Retry review" }));
  expect(await screen.findByText("Waiting to be reviewed.")).toBeTruthy();
  expect(requests).toContain("POST /api/reviews/3/retry");
});

test("a finished review lists findings with a link to the exact line", async () => {
  job.status = "done";
  open("/reviews/3");
  expect(await screen.findByText("Division by zero")).toBeTruthy();
  expect(screen.getByRole("link", { name: "a.ts:2" }).getAttribute("href"))
    .toBe("https://github.com/me/repo/blob/abcdef123/a.ts#L2");
});

test("try it shows findings, and a clear message when the AI fails", async () => {
  const user = open("/try");
  await user.click(screen.getByRole("button", { name: "Review this code" }));
  expect(await screen.findByText("Problems found: 1")).toBeTruthy();
  tryStatus = 502;
  await user.click(screen.getByRole("button", { name: "Review this code" }));
  expect(await screen.findByText(/did not give a usable answer/)).toBeTruthy();
  expect(screen.queryByText("Problems found: 1")).toBeNull();
});

test("moving between pages works", async () => {
  const user = open("/");
  await user.click(screen.getByRole("link", { name: "Reviews" }));
  await user.click(await screen.findByRole("link", { name: "me/repo #7" }));
  expect(await screen.findByRole("heading", { name: "me/repo #7" })).toBeTruthy();
  await user.click(screen.getByRole("link", { name: "Try it" }));
  expect(await screen.findByLabelText("Code")).toBeTruthy();
});
