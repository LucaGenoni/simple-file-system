// Checks docs/explain.mjs against the compiled programs used by the page.
//   node scripts/explain-test.mjs
// At every step of many random sessions the state is asked to the program itself, as
// the page does, and then: the answer is `no` if and only if explain() gives a reason.
// Hand-written cases check the limits and the exact wording.
import { readFile } from "node:fs/promises";
import { findInput, namesIn, pathsFrom } from "../docs/complete.mjs";
import { explain } from "../docs/explain.mjs";
import { entriesFrom, readInput } from "../docs/explorer.mjs";
import { runProgram } from "../docs/run.mjs";

const SESSIONS = 200;
const STEPS = 30;
const SHOWN_FAILURES = 10;

const designs = (process.env.DESIGNS ?? "2017 2026").split(" ");
let failures = 0;

function check(ok, message) {
  if (ok) return;
  if (++failures <= SHOWN_FAILURES) console.log(`FAIL  ${message}`);
}

/* The compiled program */

async function load(design) {
  const createModule = (await import(`../docs/fs${design}.mjs`)).default;
  const wasm = await WebAssembly.compile(await readFile(new URL(`../docs/fs${design}.wasm`, import.meta.url)));
  return { design, run: (input) => runProgram(createModule, wasm, input).then((r) => r.lines) };
}

// A running session: the lines typed, how much was printed, and the state.
const newSession = (program) => ({ program, typed: [], printed: 0, entries: [] });

async function stateOf({ program, typed, printed }) {
  const names = namesIn(typed);
  if (!names.length) return [];
  const paths = pathsFrom((await program.run(findInput(typed, names))).slice(printed));
  if (!paths.length) return [];
  return entriesFrom(paths, (await program.run(readInput(typed, paths))).slice(printed));
}

// Runs one more command and returns the lines it printed.
async function type(session, command) {
  const lines = await session.program.run([...session.typed, command, "exit"].join("\n") + "\n");
  const answer = lines.slice(session.printed);
  session.typed.push(command);
  session.printed = lines.length;
  return answer;
}

// Runs a command, compares explain() with the answer, and updates the state.
async function step(session, command) {
  const reason = explain(command, session.entries);
  const answer = await type(session, command);
  const refused = answer.length === 1 && answer[0] === "no";
  const context = () => `${session.program.design}: ${JSON.stringify(session.typed.slice(-STEPS).map((c) => c.slice(0, 60)))}`;
  check(refused === (reason !== null), `answer ${refused ? "no" : "not no"}, reason ${reason}\n      ${context()}`);
  if (reason !== null) {
    check(reason.endsWith(".") && !reason.includes("!") && reason.length <= 160, `badly formed: ${reason}`);
  }
  // Only "ok" and "ok <length>" change something; "ok /..." is the answer to a find.
  if (/^ok(?! \/)/.test(answer[0])) session.entries = await stateOf(session);
  return { reason, answer };
}

/* Random sessions */

// mulberry32: a small seeded generator, so that every run types the same sessions.
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ["a", "b", "a0", "ab", "A", "z", "1", "10"];
const ODD_NAMES = ["n".repeat(255), "n".repeat(256), "a-b", "a.txt", "é", ""];
const COMMANDS = ["create", "create_dir", "create_dir", "read", "write", "delete", "delete_r", "find"];
const ODD_LINES = [
  "create", "create /", "create a", "read", "write /a", 'write /a"x"', 'write /a "x', 'write /a x"',
  'write /a "a-b"', 'write /a "x" y', 'write "x"', "find", "find a/b", "find a b", "delete /",
  "foo /a", "createdir /a", "exit now", "Create /a", "create/a", "create /a b", "create\t/a",
  "create /a\r", "create /a\x00b", "read /a//b", "  create   /a  ", "findz", "create_directory /a",
];
const PIECES = [" ", "/", '"', "a", "_", "-", ".", "é"];

const pick = (rng, list) => list[Math.floor(rng() * list.length)];
const name = (rng) => (rng() < 0.05 ? pick(rng, ODD_NAMES) : pick(rng, NAMES));

function path(rng, entries) {
  if (entries.length && rng() < 0.75) {
    const base = pick(rng, entries).path;
    return rng() < 0.6 ? base : `${base}/${name(rng)}`;
  }
  let text = "";
  for (let depth = rng() < 0.7 ? 1 : 2; depth > 0; depth--) text += "/" + name(rng);
  return text;
}

function wellFormed(rng, entries) {
  const command = pick(rng, COMMANDS);
  if (command === "find") return `find ${name(rng)}`;
  const gap = rng() < 0.1 ? "  " : " ";
  const text = command === "write" ? `${gap}"${pick(rng, ["", "x", "two words", "A".repeat(300)])}"` : "";
  return command + gap + path(rng, entries) + text;
}

// One character inserted or removed: reaches the corners of the parser.
function damaged(rng, line) {
  const at = Math.floor(rng() * (line.length + 1));
  return rng() < 0.5
    ? line.slice(0, at) + pick(rng, PIECES) + line.slice(at)
    : line.slice(0, at) + line.slice(at + 1);
}

function commandFor(rng, entries) {
  const r = rng();
  if (r < 0.07) return pick(rng, ODD_LINES);
  const line = wellFormed(rng, entries);
  return r < 0.17 ? damaged(rng, line) : line;
}

async function randomSession(programs, seed) {
  const rng = random(seed);
  const sessions = programs.map(newSession);
  let refused = 0;
  for (let i = 0; i < STEPS; i++) {
    const command = commandFor(rng, sessions[0].entries);
    // "exit" alone ends the program: there is nothing to explain.
    if (command.trim() === "exit") continue;
    const results = [];
    for (const session of sessions) results.push(await step(session, command));
    check(
      results.every((r) => r.answer.join("\n") === results[0].answer.join("\n")),
      `the versions answer differently to ${JSON.stringify(command)} (seed ${seed})`,
    );
    if (results[0].reason !== null) refused++;
  }
  return refused;
}

/* Hand-written cases: [setup, command, expected sentence or null] */

const long = "n".repeat(255);
const chain = (levels) => Array.from({ length: levels }, (_, i) => "create_dir " + "/d".repeat(i + 1));
const full = (folder, items) => Array.from({ length: items }, (_, i) => `create ${folder}/c${i}`);
const tree = ["create_dir /poems", "create_dir /poems/old", "create /notes"];

const CASES = [
  [[], "create /poems/ode", "The folder /poems does not exist."],
  [tree, "create_dir /poems", "/poems already exists."],
  [tree, "create /poems", "/poems already exists."],
  [tree, "read /poems/old", "/poems/old is a folder, not a file."],
  [tree, 'write /poems "x"', "/poems is a folder, not a file."],
  [tree, "delete /poems", "/poems is not empty: delete_r removes it with everything inside."],
  [tree, "create /notes/a", "/notes is a file, so it cannot contain anything."],
  [tree, "read /nothing", "/nothing does not exist."],
  [tree, "delete_r /nothing", "/nothing does not exist."],
  [tree, "find x", 'Nothing is called "x".'],
  [tree, "find old", null],
  [tree, "delete_r /poems", null],
  [tree, "delete /notes", null],
  [[], "foo /a", '"foo" is not a command.'],
  [[], 'write /a hello', "The text must be between double quotes."],
  [[], 'write /a "a-b"', 'The text can have only letters, digits and spaces, not "-".'],
  [[], 'write /a"x"', "A space is needed between the path and the text."],
  [[], 'write /a "x" y', "Nothing can follow the closing quote."],
  [[], "write /a", "write needs a text between double quotes after the path."],
  [[], "create", "create needs a path, such as /poems, right after it."],
  [[], "create poems", 'A path starts with /, and "poems" does not.'],
  [[], "create /", "/ alone is the root folder: a name must follow it."],
  [[], "create /a/", "The path /a/ must not end with /."],
  [[], "create //a", "The path //a has two slashes with no name between them."],
  [[], "create /a.txt", 'The name "a.txt" is not allowed: a name has only letters and digits.'],
  [[], "create /a b", 'Nothing can follow the path, so "b" is too much: names cannot contain spaces.'],
  [[], "find", "find needs a name to look for."],
  [[], "find /a", "find takes a name, not a path: the name is written without /."],
  [[], "find a b", "find takes a single name, and names cannot contain spaces."],
  [[], "exit now", "Nothing can follow exit."],
  [[], "", "The line is empty: a command is needed."],
  [[], "create\t/a", "The line has a tab or another control character: only spaces can separate words."],
  // 255 characters in a name
  [[], `create /${long}`, null],
  [[], `create /${long}n`, `The name "${"n".repeat(20)}…" has 256 characters, and the most allowed is 255.`],
  [[], `find ${long}n`, `The name "${"n".repeat(20)}…" has 256 characters, and the most allowed is 255.`],
  [[`create /${long}`], `create /${long}`, `/${"n".repeat(20)}… already exists.`],
  // 255 levels
  [chain(254), "create " + "/d".repeat(254) + "/f", null],
  [chain(255), "create " + "/d".repeat(255) + "/f", "This path has 256 levels, and the most allowed is 255."],
  // 1024 children
  [["create_dir /w", ...full("/w", 1023)], "create /w/last", null],
  [["create_dir /w", ...full("/w", 1024)], "create /w/last", "/w already holds 1024 items, the most a folder can hold."],
  [["create_dir /w", ...full("/w", 1024)], "create /w/c0", "/w/c0 already exists."],
  [full("", 1024), "create_dir /last", "The root folder already holds 1024 items, the most a folder can hold."],
];

async function handCase(program, [setup, command, expected]) {
  const session = newSession(program);
  // The setup goes in as it is: its state is asked once, at the end.
  session.typed = [...setup];
  session.printed = setup.length;
  if (setup.length) {
    const lines = await program.run([...setup, "exit"].join("\n") + "\n");
    check(lines.length === setup.length && lines.every((l) => l === "ok"), `setup of ${command.slice(0, 60)}`);
  }
  session.entries = await stateOf(session);
  const { reason } = await step(session, command);
  check(reason === expected, `${program.design}: ${command.slice(0, 60)}\n      expected ${expected}\n      got      ${reason}`);
}

const start = Date.now();
const programs = await Promise.all(designs.map(load));

for (const program of programs) {
  for (const item of CASES) await handCase(program, item);
}
console.log(`${CASES.length} hand-written cases on ${designs.join(" and ")}`);

let refused = 0;
for (let seed = 1; seed <= SESSIONS; seed++) refused += await randomSession(programs, seed);
console.log(`${SESSIONS} random sessions of ${STEPS} steps, ${refused} commands answered "no" per version`);

console.log(failures ? `${failures} checks FAILED` : "all checks passed");
console.log(`${((Date.now() - start) / 1000).toFixed(1)} s`);
process.exit(failures ? 1 : 0);
