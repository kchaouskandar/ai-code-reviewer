import { addedLines, type DiffLine, type FileDiff } from "./diff.ts";
import type { Finding } from "./finding.ts";

// Finds credentials with fixed rules, so it is fast, free and predictable.
// The same rules hide credentials before any code is sent to the AI provider.
// The "s" group is the secret itself.
const RULES: [name: string, pattern: RegExp][] = [
  ["Private key", /(?<s>-----BEGIN [A-Z ]*PRIVATE KEY-----)/g],
  ["AWS access key", /\b(?<s>AKIA[0-9A-Z]{16})\b/g],
  ["GitHub token", /\b(?<s>gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/g],
  ["AI provider API key", /\b(?<s>sk-[A-Za-z0-9_-]{20,})/g],
  ["Slack token", /\b(?<s>xox[baprs]-[A-Za-z0-9-]{10,})/g],
  ["Google API key", /\b(?<s>AIza[0-9A-Za-z_-]{35})/g],
  [
    "Password in a connection string",
    /(?:server|host|data source|user id|uid)\s*=[^"']*?\b(?:password|pwd)\s*=\s*(?<s>[^;"'\s]{4,})/gi,
  ],
  ["Password in a URL", /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^/\s:@"']+:(?<s>[^/\s@"']{4,})@/gi],
  [
    "Hard-coded credential",
    /(?:api_?key|secret|password|passwd|access_?token|auth_?token)\w*["']?\s*[:=]\s*["'](?<s>[^"'\s]{8,})["']/gi,
  ],
];

const PLACEHOLDER = /your|example|changeme|placeholder|dummy|x{4,}|\*{3,}|^<|\$\{|\{\{|\{[a-z_]\w*\}|%\w+%/i;
const HIDDEN = "[REDACTED]";

/** Longer lines are cut, so a huge minified line cannot make the rules slow. */
const MAX_LINE = 2000;

const secretsIn = (pattern: RegExp, text: string) =>
  [...text.matchAll(pattern)].map((match) => match.groups!.s!).filter((s) => s !== HIDDEN && !PLACEHOLDER.test(s));

export function scanSecrets(file: FileDiff): Finding[] {
  return addedLines(file).flatMap((line) => {
    const rule = RULES.find(([, pattern]) => secretsIn(pattern, line.text.slice(0, MAX_LINE)).length > 0);
    if (!rule) return [];
    // The comment must never repeat the secret.
    return {
      path: file.path,
      line: line.number,
      severity: "high" as const,
      title: `${rule[0]} committed to the repository`,
      explanation:
        "Anyone who can read this repository can use this credential, and it stays in the Git history even after " +
        "you delete the line. Revoke or change it, then load it from an environment variable or a secret store.",
      source: "secret-scan" as const,
    };
  });
}

/** Returns the lines with every detected credential replaced by [REDACTED]. */
export function redact(lines: DiffLine[]): DiffLine[] {
  let insideKey = false;
  return lines.map((line) => {
    if (/-----BEGIN [A-Z ]*PRIVATE KEY/.test(line.text)) insideKey = true;
    const text = insideKey ? HIDDEN : redactText(line.text.slice(0, MAX_LINE));
    if (line.text.includes("-----END")) insideKey = false;
    return { ...line, text };
  });
}

function redactText(text: string) {
  for (const [, pattern] of RULES)
    for (const secret of secretsIn(pattern, text)) text = text.replaceAll(secret, HIDDEN);
  return text;
}
