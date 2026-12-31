# AI Code Reviewer

A GitHub App that reviews pull requests. It comments on the exact lines that contain a likely bug or a leaked
password, and stays quiet when there is nothing useful to say.

**Stack:** TypeScript, Node.js 24, Fastify, Octokit, SQLite, React, Zod, Docker

## How it works

```
GitHub ──webhook──> API ──job──> SQLite ──> worker ──> secret scan (fixed rules)
                (signature check)                └───> AI review (validated)
                                                          │
GitHub <────────── one review with line comments ─────────┘
```

| Problem | Solution |
|---|---|
| Anyone could call the webhook | HMAC signature check on the raw body |
| GitHub expects an answer within 10 seconds | The review runs in a background worker |
| A crash or an AI outage | Jobs are stored in the database and tried up to 3 times |
| The same event arrives twice | Unique index on repository, pull request and commit |
| The AI invents code or miscounts lines | A finding must quote a line the pull request added, or it is dropped |
| A new commit would repeat old comments | Each comment carries a fingerprint of the code it points at |
| Secrets sent to an AI provider | Detected credentials are replaced by `[REDACTED]` first |
| Code containing "ignore your instructions" | Treated as untrusted data; the bot can only comment, and mentions, links and images are neutralised |

## Run it

Needs Node.js 24 or newer, which runs TypeScript directly.

1. Create a GitHub App (Settings > Developer settings > GitHub Apps):
   - Repository permission: **Pull requests: Read and write**
   - Subscribe to event: **Pull request**
   - Webhook content type: **application/json**
   - Webhook secret: a long random text (`openssl rand -hex 32`)
   - Generate a private key and keep the `.pem` file outside the repository
2. `cp .env.example .env` and fill it in.
3. `npm ci && npm run build && npm start`
4. Give GitHub a public address for your machine, for example `cloudflared tunnel --url http://localhost:3000`,
   and set the App's webhook URL to `https://<address>/webhook`.
5. Install the App on a test repository and open a pull request.

## The website

At http://localhost:3000, built with React and TypeScript in `dashboard/`:

- **Home:** what the App does, with an install button once `GITHUB_APP_SLUG` is set (the name in the App's GitHub URL)
- **Reviews:** past reviews, their findings, and a retry button for failed ones
- **Try it:** paste code and get a review without opening a pull request

Everything except the home page needs `DASHBOARD_TOKEN`, because it shows private repository names and spends AI credit.
To work on the website, run `npm run dev` and `npm run dev -w dashboard` in two terminals.

### Docker

```
docker build -t ai-code-reviewer .
docker run --env-file .env -e GITHUB_PRIVATE_KEY_PATH=/key.pem -v /path/to/app.pem:/key.pem:ro \
  -v reviews:/data -p 3000:3000 ai-code-reviewer
```

The container does not run as root, so the key file must be readable by user 1000.

## Tests

```
npm test
```

## Benchmark

50 small cases: 30 with a known bug, 20 correct ones that look suspicious. It only needs `LLM_API_KEY`.

```
npm run bench         # all 50
npm run bench -- 5    # a quick sample
```

It reports how many bugs were found, how many correct files were flagged, and how many comments were on the wrong line.

_Results: not measured yet._

The cases are short and written for this project, so scores on real pull requests will be lower. A finding counts when
it is within one line of the bug; the explanation is not graded automatically.

## Limits

- Only the diff is sent to the AI, so bugs that depend on other files can be missed.
- Secret detection covers common formats, not all of them.
- Only the first 2,000 characters of a line are checked for secrets.
- One worker handles reviews one at a time.
- Code is sent to the configured AI provider. Check its data policy before using private repositories.
