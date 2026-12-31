import { readFileSync } from "node:fs";
import type { FileDiff } from "../src/diff.ts";

export type Case = { id: string; file: FileDiff; hasBug: boolean; bugLines: number[] };

const BUG_MARK = " §";

export function loadCases(name: "cases" | "holdout" = "cases"): Case[] {
  const text = readFileSync(new URL(`${name}.txt`, import.meta.url), "utf8");
  return `\n${text}`.split("\n=== ").slice(1).map((block) => {
    const [head = "", ...code] = block.trimEnd().split("\n");
    const [id = "", path = "", kind] = head.split("|").map((part) => part.trim());
    return {
      id,
      hasBug: kind === "bug",
      bugLines: code.flatMap((line, i) => (line.endsWith(BUG_MARK) ? i + 1 : [])),
      file: {
        path,
        lines: code.map((line, i) => ({
          kind: "added",
          number: i + 1,
          text: line.endsWith(BUG_MARK) ? line.slice(0, -BUG_MARK.length) : line,
        })),
      },
    };
  });
}
