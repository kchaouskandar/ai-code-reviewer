export type DiffLine =
  | { kind: "added" | "context"; number: number; text: string }
  | { kind: "removed"; number: null; text: string };
export type AddedLine = DiffLine & { kind: "added"; number: number };
export type FileDiff = { path: string; lines: DiffLine[] };

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Parses the "patch" text GitHub returns for one file. Numbers are those of the new version of the file. */
export function parsePatch(path: string, patch: string): FileDiff {
  const lines: DiffLine[] = [];
  let next: number | null = null; // unknown until the first hunk header

  for (const raw of patch.split("\n")) {
    const header = HUNK_HEADER.exec(raw);
    if (header) {
      next = Number(header[1]);
      continue;
    }
    if (next === null) continue;

    const text = raw.slice(1).replace(/\r$/, "");
    if (raw[0] === "+") lines.push({ kind: "added", number: next++, text });
    else if (raw[0] === " ") lines.push({ kind: "context", number: next++, text });
    else if (raw[0] === "-") lines.push({ kind: "removed", number: null, text });
    // "\" is git's "No newline at end of file" note, not a line of code.
  }
  return { path, lines };
}

/** Treats a whole piece of code as newly added. */
export const wholeFile = (path: string, code: string): FileDiff => ({
  path,
  lines: code.split(/\r?\n/).map((text, i) => ({ kind: "added", number: i + 1, text })),
});

export const addedLines = (file: FileDiff) => file.lines.filter((line): line is AddedLine => line.kind === "added");
