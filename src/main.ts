import { createModel } from "./ai-reviewer.ts";
import { loadConfig } from "./config.ts";
import { GitHub } from "./github.ts";
import { JobStore } from "./jobs.ts";
import { createServer } from "./server.ts";
import { runWorker } from "./worker.ts";

const config = loadConfig();
const jobs = new JobStore(config.DATABASE_PATH);
const github = new GitHub(config);
const ask = createModel(config);
const server = createServer({ jobs, github, ask, token: config.DASHBOARD_TOKEN, appSlug: config.GITHUB_APP_SLUG });

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    stop.abort();
    await server.close();
    // A review still running is picked up again at the next start.
    process.exit(0);
  });
}

await server.listen({ host: config.HOST, port: config.PORT });
console.log(`Listening on http://${config.HOST}:${config.PORT}`);
await runWorker(jobs, github, ask, stop.signal);
