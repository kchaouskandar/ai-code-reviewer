import { useEffect, useState } from "react";
import type { Finding } from "../api";
import { CodeView } from "../CodeView";

const EXAMPLE = `export async function importRows(rows: Row[], db: Database) {
  let saved = 0;
  rows.forEach(async (row) => {
    await db.insert(row);
    saved++;
  });
  return saved;
}`;
const EXAMPLE_FINDING: Finding = {
  path: "src/import.ts",
  line: 3,
  severity: "high",
  title: "Returns before any row is saved",
  explanation:
    "forEach does not wait for async functions, so this returns 0 and errors from db.insert are lost. " +
    "Use a for…of loop with await, or await Promise.all.",
  source: "ai",
};

export default function Home() {
  const [installUrl, setInstallUrl] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/info")
      .then((response) => response.json())
      .then((info) => setInstallUrl(info.installUrl))
      .catch(() => {}); // The page is still useful without the install button.
  }, []);

  return (
    <>
      <section className="hero">
        <h1>Catches bugs in your pull requests before you merge</h1>
        <p className="lead">
          A GitHub App that reads each pull request, comments on the lines that look broken, and stays quiet when
          nothing is wrong.
        </p>
        <p className="actions">
          {installUrl && <a className="button" href={installUrl}>Install on GitHub</a>}
          <a className={installUrl ? "" : "button"} href="#/try">Try it on your code</a>
        </p>
      </section>

      <section aria-labelledby="example">
        <h2 id="example">Example of a comment</h2>
        <CodeView path="src/import.ts" code={EXAMPLE} findings={[EXAMPLE_FINDING]} />
      </section>

      <section aria-labelledby="how">
        <h2 id="how">Why you can trust its comments</h2>
        <dl className="reasons">
          <div>
            <dt>It must quote your code</dt>
            <dd>Each AI comment has to match a line you really added. If it doesn't, you never see it.</dd>
          </div>
          <div>
            <dt>It hides passwords</dt>
            <dd>Passwords and API keys it recognises are flagged by fixed rules and removed before the AI reads the code.</dd>
          </div>
          <div>
            <dt>It can only comment</dt>
            <dd>It cannot merge, approve or change your code, whatever a pull request tells it to do.</dd>
          </div>
        </dl>
      </section>
    </>
  );
}
