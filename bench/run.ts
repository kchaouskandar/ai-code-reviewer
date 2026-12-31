import { createModel, reviewWithAi } from "../src/ai-reviewer.ts";
import { loadLlmConfig } from "../src/config.ts";
import { loadCases } from "./cases.ts";

// Measures how many known bugs the reviewer finds and how often it is wrong.
// "npm run bench -- 6" runs 6 cases, with bugs and clean files mixed.
const config = loadLlmConfig();
const ask = createModel(config);
const all = loadCases();
const limit = Number(process.argv[2] ?? all.length);
const cases = limit < all.length ? Array.from({ length: limit }, (_, i) => all[Math.floor((i * all.length) / limit)]!) : all;

let bugs = 0, found = 0, clean = 0, cleanFlagged = 0, comments = 0, wrong = 0, errors = 0;
for (const { id, file, hasBug, bugLines } of cases) {
  try {
    const { findings } = await reviewWithAi(ask, [file]);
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
