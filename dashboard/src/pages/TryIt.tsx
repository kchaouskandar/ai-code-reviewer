import { useState, type FormEvent } from "react";
import { ApiError, call, messageOf, type Finding } from "../api";
import { CodeView } from "../CodeView";
import type { PageProps } from "./Reviews";

const SAMPLE = `export function averageLatency(samples: number[]) {
  // samples is empty when the service had no traffic
  let total = 0;
  for (let i = 0; i <= samples.length; i++) {
    total += samples[i];
  }
  return total / samples.length;
}`;

type Result = { path: string; code: string; findings: Finding[] };

export default function TryIt({ token, onUnauthorized }: PageProps) {
  const [path, setPath] = useState("metrics.ts");
  const [code, setCode] = useState(SAMPLE);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const response = await call("/api/try", token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, code }),
      });
      setResult({ path, code, findings: (await response.json()).findings });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onUnauthorized();
      setError(messageOf(err));
    }
    setBusy(false);
  }

  return (
    <>
      <h1>Try it on your code</h1>
      <p className="lead">The code is sent to the AI provider set on this server. Nothing is saved or posted to GitHub.</p>
      <form onSubmit={submit}>
        <label htmlFor="path">File name</label>
        <input id="path" value={path} onChange={(e) => setPath(e.target.value)} maxLength={200} required />
        <label htmlFor="code">Code</label>
        <textarea id="code" value={code} onChange={(e) => setCode(e.target.value)} rows={12} maxLength={20_000}
          spellCheck={false} autoCapitalize="off" required />
        <button disabled={busy}>{busy ? "Reviewing…" : "Review this code"}</button>
      </form>
      <div aria-live="polite">
        {busy && <p>This can take up to a minute.</p>}
        {error && <p className="error">{error}</p>}
        {result && (
          <section>
            <h2>{result.findings.length === 0 ? "No problems found" : `Problems found: ${result.findings.length}`}</h2>
            <CodeView {...result} />
          </section>
        )}
      </div>
    </>
  );
}
