import { Fragment } from "react";
import type { Finding } from "./api";

export function FindingCard({ finding }: { finding: Finding }) {
  return (
    <article className={`finding ${finding.severity}`}>
      <h3>{finding.title}</h3>
      <p>{finding.explanation}</p>
      <p className="meta">
        <span className="severity">{finding.severity} severity</span>
        {" · "}
        {finding.source === "ai" ? "found by the AI" : "found by the secret scan"}
      </p>
    </article>
  );
}

/** Code with each finding shown under the line it is about, like on a pull request. */
export function CodeView({ path, code, findings }: { path: string; code: string; findings: Finding[] }) {
  return (
    <figure className="code">
      <figcaption>{path}</figcaption>
      <div className="lines">
        {code.split(/\r?\n/).map((text, i) => {
          const here = findings.filter((finding) => finding.line === i + 1);
          return (
            <Fragment key={i}>
              <div className={here.length > 0 ? "line flagged" : "line"}>
                <span className="number" aria-hidden="true">{i + 1}</span>
                <code>{text || " "}</code>
              </div>
              {here.map((finding) => <FindingCard key={finding.title} finding={finding} />)}
            </Fragment>
          );
        })}
      </div>
    </figure>
  );
}
