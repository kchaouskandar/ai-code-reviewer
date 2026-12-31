import { App, Octokit } from "octokit";

export type PullRequest = { installationId: number; repo: string; number: number };
export type ReviewComment = { path: string; line: number; body: string };
export type ChangedFile = { filename: string; status: string; patch?: string };

type Settings = { GITHUB_APP_ID: string; GITHUB_WEBHOOK_SECRET: string; GITHUB_API_URL: string; privateKey: string };

/** The few GitHub calls the bot needs. It can read a pull request and comment, nothing else. */
export class GitHub {
  readonly #app: App;

  constructor(settings: Settings, octokitOptions: ConstructorParameters<typeof Octokit>[0] = {}) {
    this.#app = new App({
      appId: settings.GITHUB_APP_ID,
      privateKey: settings.privateKey,
      webhooks: { secret: settings.GITHUB_WEBHOOK_SECRET },
      Octokit: Octokit.defaults({ baseUrl: settings.GITHUB_API_URL, userAgent: "ai-code-reviewer", ...octokitOptions }),
    });
  }

  /** Checks that a webhook was really sent by GitHub (HMAC-SHA256 of the raw body, compared in constant time). */
  async isFromGitHub(body: string, signature: string | undefined): Promise<boolean> {
    return signature ? this.#app.webhooks.verify(body, signature) : false;
  }

  async getHeadSha(pr: PullRequest): Promise<string> {
    const { octokit, params } = await this.#open(pr);
    return (await octokit.rest.pulls.get(params)).data.head.sha;
  }

  async getFiles(pr: PullRequest): Promise<ChangedFile[]> {
    const { octokit, params } = await this.#open(pr);
    return octokit.paginate(octokit.rest.pulls.listFiles, { ...params, per_page: 100 });
  }

  /** Text of all reviews and line comments already on the pull request. */
  async getExistingText(pr: PullRequest): Promise<string> {
    const { octokit, params } = await this.#open(pr);
    const reviews = await octokit.paginate(octokit.rest.pulls.listReviews, { ...params, per_page: 100 });
    const comments = await octokit.paginate(octokit.rest.pulls.listReviewComments, { ...params, per_page: 100 });
    return [...reviews, ...comments].map((item) => item.body).join("\n");
  }

  async postReview(pr: PullRequest, sha: string, body: string, comments: ReviewComment[]): Promise<void> {
    const { octokit, params } = await this.#open(pr);
    await octokit.rest.pulls.createReview({
      ...params,
      commit_id: sha,
      event: "COMMENT",
      body,
      comments: comments.map((comment) => ({ ...comment, side: "RIGHT" })),
    });
  }

  // Octokit signs a short-lived token with the private key, exchanges it for an installation token, and caches it.
  async #open(pr: PullRequest) {
    const [owner = "", repo = ""] = pr.repo.split("/");
    const octokit = await this.#app.getInstallationOctokit(pr.installationId);
    return { octokit, params: { owner, repo, pull_number: pr.number } };
  }
}
