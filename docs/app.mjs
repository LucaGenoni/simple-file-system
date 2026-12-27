import { apply, complete, findInput, namesIn, PATH_COMMANDS, pathsFrom, suggest } from "./complete.mjs";
import { buildTree, entriesFrom, readInput, render } from "./explorer.mjs";
import { explain } from "./explain.mjs";

// Glue between the page and the compiled C programs (worker.mjs, run.mjs).
// The programs read stdin until "exit", so every command replays the whole session
// on a fresh copy: same input, same output, and the new lines are the answer.

const TIMEOUT_MS = 3000;

const EXAMPLE = [
  "create_dir /poems",
  "create /poems/infinito",
  'write /poems/infinito "Sempre caro mi fu"',
  "create_dir /music",
  "create_dir /music/live",
  "create /music/live/notes",
  "create /music/notes",
  "find notes",
  "read /poems/infinito",
  "create /books/dune",
];
const MISTAKES = [
  "create_dir /a",
  "create /a/f",
  "create /b/f",
  "create_dir /a",
  "create /a/f/g",
  "read /a",
  "delete /a",
  "write /a/f hello",
  "find z",
  "copy /a/f",
];

const $ = (id) => document.getElementById(id);
const transcript = $("transcript");
const field = $("command");

let worker = null;
let nextId = 0;
let session = [];
let printed = 0;
let version = document.querySelector("input[name=version]:checked").value;
let busy = false;
let paths = [];    // existing paths, as listed by the program itself (complete.mjs)
let entries = [];  // the same paths with what each one is and holds (explorer.mjs)
let known = true;  // false when the program could not be asked what it holds
let marks = new Map(); // what the last command touched, for the tree
const closed = new Set(); // folders closed in the tree
let history = [];  // commands typed, for the arrow keys
let back = 0;      // how far back in history the box is
let draft = "";    // what was in the box before going back

function startWorker() {
  worker?.terminate();
  worker = new Worker(new URL("./worker.mjs", import.meta.url), { type: "module" });
}

// Runs the program on `input`. The time limit starts when the program is loaded, so a
// slow network only makes the first answer late.
function run(input) {
  const id = ++nextId;
  return new Promise((resolve) => {
    let timer;
    const listen = ({ data }) => {
      if (data.id !== id) return;
      if (data.ready) {
        timer = setTimeout(() => {
          startWorker();
          resolve({ timeout: true });
        }, TIMEOUT_MS);
        return;
      }
      clearTimeout(timer);
      worker.removeEventListener("message", listen);
      resolve(data);
    };
    worker.addEventListener("message", listen);
    worker.postMessage({ id, version, input });
  });
}

function setBusy(value) {
  busy = value;
  for (const control of document.querySelectorAll(".setup button, .setup input, .prompt button")) {
    control.disabled = busy;
  }
}

// A disabled control loses the focus: it gets it back when the work is over.
async function busyWhile(task) {
  const focused = document.activeElement;
  setBusy(true);
  try {
    await task();
  } finally {
    setBusy(false);
    if (document.activeElement === document.body) focused?.focus();
  }
}

/* Terminal */

function line(text, kind) {
  const div = document.createElement("div");
  div.className = kind;
  if (kind === "ans") {
    if (text === "no") div.classList.add("no");
    else if (text.startsWith("ok")) div.classList.add("ok");
  }
  div.textContent = text;
  transcript.append(div);
  transcript.scrollTop = transcript.scrollHeight;
}

function forget() {
  session = [];
  printed = 0;
  paths = [];
  entries = [];
  known = true;
  marks = new Map();
  closed.clear();
  showSuggestions();
  showTree();
}

function emptySession(message) {
  forget();
  transcript.replaceChildren();
  line(message, "info");
}

/* Completion */

// Asks the program what it holds: its paths, then what each one is. Null if it does
// not answer.
async function askState() {
  const names = namesIn(session);
  if (!names.length) return { paths: [], entries: [] };
  const found = await run(findInput(session, names));
  if (!found.lines) return null;
  const existing = pathsFrom(found.lines.slice(printed));
  if (!existing.length) return { paths: [], entries: [] };
  const read = await run(readInput(session, existing));
  return read.lines ? { paths: existing, entries: entriesFrom(existing, read.lines.slice(printed)) } : null;
}

async function refresh() {
  const state = await askState();
  known = state !== null;
  ({ paths, entries } = state ?? { paths: [], entries: [] });
  for (const path of closed) if (known && !paths.includes(path) && path !== "") closed.delete(path);
  showSuggestions();
}

function showTree() {
  if (known) render($("explorer"), buildTree(entries), { pick, closed, marks });
  else $("explorer").textContent = "The program did not say in time what it holds. The next command asks again.";
}

function pick(path, isDir) {
  field.value = isDir ? `create ${path}/` : `read ${path}`;
  field.focus();
  showSuggestions();
}

const folders = () => entries.filter((e) => e.isDir).map((e) => e.path);

// After a success, the paths that are new or hold something else; after a "no", the
// last existing step of the path, where the program stopped.
function marksFor(command, before, failed) {
  if (!failed) {
    const old = new Map(before.map((e) => [e.path, e.content]));
    return new Map(entries.filter((e) => old.get(e.path) !== e.content || !old.has(e.path)).map((e) => [e.path, "changed"]));
  }
  let path = command.match(/ (\/[^\s"]*)/)?.[1];
  if (path === undefined || !PATH_COMMANDS.has(command.trim().split(" ")[0])) return new Map();
  while (path && !paths.includes(path)) path = path.slice(0, path.lastIndexOf("/"));
  return new Map([[path, "failed"]]);
}

function showSuggestions() {
  const box = $("suggest");
  box.replaceChildren();
  if (!field.value) return;
  for (const option of suggest(field.value, paths, folders()).options) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option;
    button.addEventListener("click", () => {
      field.value = apply(field.value, option);
      field.focus();
      showSuggestions();
    });
    box.append(button);
  }
}

field.addEventListener("input", showSuggestions);

field.addEventListener("keydown", (event) => {
  if (event.key === "Tab" && !event.shiftKey && field.value) {
    const next = complete(field.value, paths, folders());
    if (next !== null && next !== field.value) {
      field.value = next;
      event.preventDefault(); // otherwise Tab moves on, as everywhere
    }
    showSuggestions();
  } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    event.preventDefault();
    const target = Math.max(0, Math.min(history.length, back + (event.key === "ArrowUp" ? 1 : -1)));
    if (target === back) return;
    if (back === 0) draft = field.value;
    back = target;
    field.value = back ? history[history.length - back] : draft;
    showSuggestions();
  }
});

// Types one command. False if the program gave no answer.
async function submit(command) {
  command = command.replace(/ +$/, "");
  if (!command.trim()) return true;
  line(command, "cmd");

  if (command.replace(/^ +/, "") === "exit") {
    forget();
    line("The program ended. A new one starts empty.", "info");
    return true;
  }

  const tried = [...session, command];
  const result = await run(tried.join("\n") + "\nexit\n");
  if (!result.lines) {
    const what = result.timeout ? "No answer in time." : `The program stopped: ${result.error}.`;
    line(`${what} The command was dropped.`, "info");
    return false;
  }
  session = tried;
  const answers = result.lines.slice(printed);
  printed = result.lines.length;
  for (const text of answers) line(text, "ans");

  const failed = answers[0] === "no";
  const reason = failed && known ? explain(command, entries) : null;
  if (reason) line(reason, "why");
  const before = entries;
  // A "no", a read and a find leave everything as it was.
  if (!known || (!failed && !/^ *(read|find) /.test(command))) await refresh();
  marks = marksFor(command, before, failed);
  showTree();
  return true;
}

async function play(commands, message) {
  emptySession(message);
  for (const command of commands) if (!(await submit(command))) return;
}

$("prompt").addEventListener("submit", (event) => {
  event.preventDefault();
  if (busy) return; // the text stays in the box until the program is free
  const command = field.value;
  field.value = "";
  if (command.trim()) history.push(command);
  back = 0;
  draft = "";
  showSuggestions();
  busyWhile(() => submit(command)).then(() => field.focus());
});

$("reset").addEventListener("click", () => {
  emptySession(`Empty file system, ${version} version.`);
  field.focus();
});

$("example").addEventListener("click", () => busyWhile(() => play(EXAMPLE, `An example, ${version} version.`)));
$("mistakes").addEventListener("click", () => busyWhile(() => play(MISTAKES, `Some mistakes, ${version} version.`)));

// The other version gets the same commands, so the two can be compared.
for (const radio of document.querySelectorAll("input[name=version]")) {
  radio.addEventListener("change", () => {
    version = radio.value;
    busyWhile(() => play(session, `The same commands, ${version} version.`));
  });
}

$("commands").addEventListener("click", (event) => {
  if (event.target.tagName !== "BUTTON") return;
  field.value = event.target.textContent;
  field.focus();
  showSuggestions();
});

startWorker();
busyWhile(() => play(EXAMPLE, `An example, ${version} version. Type your own commands below.`));
