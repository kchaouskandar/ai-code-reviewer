import { useLive, type Job, type ReviewList } from "../api";

export type PageProps = { token: string; onUnauthorized: () => void };

export const duration = (job: Job) =>
  job.finishedAt === null ? "–" : `${((job.finishedAt - job.createdAt) / 1000).toFixed(1)} s`;

export default function Reviews({ token, onUnauthorized }: PageProps) {
  const { data, error } = useLive<ReviewList>("/api/reviews", token, onUnauthorized);
  return (
    <>
      <h1>Reviews</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {!data ? !error && <p>Loading…</p> : <List data={data} />}
    </>
  );
}

function List({ data }: { data: ReviewList }) {
  const stats = { "Reviews done": data.reviews, "Comments posted": data.comments, Failed: data.failed, "AI tokens used": data.tokens };
  return (
    <>
      <dl className="stats">
        {Object.entries(stats).map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>
        ))}
      </dl>
      {data.jobs.length === 0 ? (
        <p>No reviews yet. Open a pull request on a repository where the App is installed.</p>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr><th>Pull request</th><th>Status</th><th>Comments</th><th>Time</th><th>Received</th></tr>
            </thead>
            <tbody>
              {data.jobs.map((job) => (
                <tr key={job.id}>
                  <td><a href={`#/reviews/${job.id}`}>{job.repo} #{job.pullRequest}</a></td>
                  <td><span className={`status ${job.status}`}>{job.status}</span></td>
                  <td>{job.status === "done" ? job.comments : "–"}</td>
                  <td>{duration(job)}</td>
                  <td>{new Date(job.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
