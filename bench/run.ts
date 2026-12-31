import { setTimeout as sleep } from "node:timers/promises";
import { createModel, reviewWithAi } from "../src/ai-reviewer.ts";
import { loadLlmConfig } from "../src/config.ts";
import { loadCases } from "./cases.ts";

// Measures how many known bugs the reviewer finds and how often it is wrong.
// "npm run bench -- 6" runs 6 cases, with bugs and clean files mixed.
// "npm run bench -- holdout" runs the cases that were never used to improve the instructions.
const config = loadLlmConfig();
const ask = createModel(config);
const option = process.argv[2];
const all = loadCases(option === "holdout" ? "holdout" : "cases");
const limit = Number(option) || all.length;
const cases = limit < all.length ? Array.from({ length: limit }, (_, i) => all[Math.floor((i * all.length) / limit)]!) : all;

let bugs = 0, found = 0, clean = 0, cleanFlagged = 0, comments = 0, wrong = 0, errors = 0;
// Cases run side by side, but start 6.5 seconds apart: each can need two requests,
// and OpenRouter allows 20 free ones a minute.
const START_EVERY_MS = 6500;
const reviews = cases.map(async ({ file }, i) => {
  await sleep(i * START_EVERY_MS);
  return reviewWithAi(ask, [file]);
});
const results = await Promise.allSettled(reviews);

for (const [i, { id, hasBug, bugLines }] of cases.entries()) {
  try {
    const result = results[i]!;
    if (result.status === "rejected") throw result.reason;
    const { findings } = result.value;
    const hits = findings.filter((f) => bugLines.some((line) => Math.abs(line - f.line) <= 1)).length;
    comments += findings.length;
    wrong += findings.length - hits;
    if (hasBug) {
      bugs++;
      if (hits > 0) found++;
    } else {
      clean++;
      if (findings.length > 0) cleanFlagged++;
    }
    console.log((hasBug ? hits > 0 : findings.length === 0) ? "ok    " : "WRONG ", id);
    for (const f of findings) console.log(`         line ${f.line}: ${f.title}`);
  } catch (error) {
    errors++;
    console.log("ERROR ", id, error instanceof Error ? error.message : error);
  }
}

const percent = (part: number, total: number) =>
  total === 0 ? "n/a" : `${part}/${total} (${Math.round((100 * part) / total)}%)`;
console.log(`
Model:                  ${config.LLM_MODEL}
Bugs found:             ${percent(found, bugs)}
Clean files flagged:    ${percent(cleanFlagged, clean)}
Comments on wrong line: ${percent(wrong, comments)}
Cases with an error:    ${errors} (not counted above)`);
process.exitCode = errors === 0 ? 0 : 2;
