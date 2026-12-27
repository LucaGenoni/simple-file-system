// Runs the course tests, and the random sessions saved by `KEEP=1 sh scripts/fuzz.sh`
// if any, through the WebAssembly builds used by the page.
//   node scripts/web-test.mjs
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { runProgram } from "../docs/run.mjs";

const designs = (process.env.DESIGNS ?? "2017 2026").split(" ");
let failed = 0;

async function cases(dir) {
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((f) => f.endsWith(".in")).sort();
  return files.map((f) => [new URL(f, dir), new URL(f.slice(0, -3) + ".out", dir)]);
}

const tests = await cases(new URL("../TEST/", import.meta.url));
const random = await cases(new URL("../build/cases/", import.meta.url));

for (const design of designs) {
  const createModule = (await import(`../docs/fs${design}.mjs`)).default;
  const wasm = await WebAssembly.compile(await readFile(new URL(`../docs/fs${design}.wasm`, import.meta.url)));
  for (const [label, list] of [["course test", tests], ["random session", random]]) {
    let same = 0;
    for (const [input, output] of list) {
      const { lines } = await runProgram(createModule, wasm, await readFile(input, "latin1"));
      if (lines.map((l) => l + "\n").join("") === (await readFile(output, "latin1"))) same++;
      else {
        failed = 1;
        console.log(`FAIL  ${design}  ${input.pathname}`);
      }
    }
    console.log(`${design}: ${same} of ${list.length} ${label}s give the expected output`);
  }
}
process.exit(failed);
