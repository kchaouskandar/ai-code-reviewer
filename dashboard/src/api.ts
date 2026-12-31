import { useCallback, useEffect, useState } from "react";

export type Finding = {
  path: string;
  line: number;
  severity: "high" | "medium" | "low";
  title: string;
  explanation: string;
  source: "ai" | "secret-scan";
};
export type Job = {
  id: number;
  repo: string;
  pullRequest: number;
  headSha: string;
  status: "pending" | "running" | "done" | "superseded" | "failed";
  attempts: number;
  createdAt: number;
  finishedAt: number | null;
  comments: number;
  tokens: number;
  error: string | null;
};
export type ReviewList = { reviews: number; failed: number; comments: number; tokens: number; jobs: Job[] };
export type ReviewDetails = Job & { findings: Finding[] };

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MESSAGES: Record<number, string> = {
  401: "That token is not correct.",
  404: "Not found. If every page says this, set DASHBOARD_TOKEN on the server.",
  502: "The AI provider did not give a usable answer. Try again in a moment.",
};

export async function call(path: string, token: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  if (!response.ok)
    throw new ApiError(response.status, MESSAGES[response.status] ?? `The server answered ${response.status}.`);
  return response;
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

/** Loads data and refreshes it every few seconds while the page is open. */
export function useLive<T>(path: string, token: string, onUnauthorized: () => void) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      try {
        const response = await call(path, token, { signal: abort.signal });
        setData(await response.json());
        setError("");
      } catch (e) {
        if (abort.signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) onUnauthorized();
        else setError(messageOf(e));
      }
    }
    load();
    const timer = setInterval(load, 10_000);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [path, token, onUnauthorized, version]);

  return { data, error, reload: useCallback(() => setVersion((v) => v + 1), []) };
}
