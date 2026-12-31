import { useState } from "react";
import { ApiError, call, messageOf, useLive, type ReviewDetails } from "../api";
import { FindingCard } from "../CodeView";
import { duration, type PageProps } from "./Reviews";

const EXPLANATIONS: Partial<Record<ReviewDetails["status"], string>> = {
  pending: "Waiting to be reviewed.",
  running: "The review is running now.",
  superseded: "A newer commit arrived first, so this one was not reviewed.",
};

export default function ReviewPage({ id, token, onUnauthorized }: PageProps & { id: string }) {
  const { data, error, reload } = useLive<ReviewDetails>(`/api/reviews/${id}`, token, onUnauthorized);
  const [retryError, setRetryError] = useState("");

  async function retry() {
    setRetryError("");
    try {
      await call(`/api/reviews/${id}/retry`, token, { method: "POST" });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return onUnauthorized();
      // 409: it was already restarted, for example from another tab. Reloading shows that.
      if (!(e instanceof ApiError && e.status === 409)) setRetryError(messageOf(e));
    }
    reload();
  }

  if (!data) return error ? <p className="error" role="alert">{error}</p> : <p>Loading…</p>;

  const github = `https://github.com/${data.repo}`;
  return (
    <>
      <p><a href="#/reviews">All reviews</a></p>
      <h1>{data.repo} #{data.pullRequest}</h1>
      <p className="lead">
        <span className={`status ${data.status}`}>{data.status}</span>
        {` · commit ${data.headSha.slice(0, 7)} · ${duration(data)} · `}
        <a href={`${github}/pull/${data.pullRequest}`} target="_blank" rel="noreferrer">Open on GitHub</a>
      </p>

      {error && <p className="error" role="alert">{error}</p>}
      {EXPLANATIONS[data.status] && <p>{EXPLANATIONS[data.status]}</p>}
      {data.error && <p className="error">Attempt {data.attempts} failed: {data.error}</p>}
      {data.status === "failed" && <button onClick={retry}>Retry review</button>}
      {retryError && <p className="error" role="alert">{retryError}</p>}
      {data.status === "done" && data.findings.length === 0 && <p>No new problems found on this commit.</p>}

      {data.findings.map((finding) => (
        <section key={`${finding.path}:${finding.line}`} className="located">
          <h2 className="path">
            <a href={`${github}/blob/${data.headSha}/${encodeURI(finding.path)}#L${finding.line}`} target="_blank" rel="noreferrer">
              {finding.path}:{finding.line}
            </a>
          </h2>
          <FindingCard finding={finding} />
        </section>
      ))}
    </>
  );
}
