// Says in words why the program answered `no`.
//
// This is NOT a model of the file system: it runs nothing and changes nothing. The
// compiled program decides; explain() only reads the typed line and the state the
// program itself reported before the command (entriesFrom in explorer.mjs), and
// names the rule that was broken. It returns null when the line and the state give
// no reason for a `no`. scripts/explain-test.mjs checks both directions.

import { PATH_COMMANDS } from "./complete.mjs";

const MAX_NAME = 255;
const MAX_DEPTH = 255;
const MAX_CHILDREN = 1024;

/* Long names and paths are cut, so that a sentence stays short. */

function short(word) {
  return word.length > 30 ? word.slice(0, 20) + "…" : word;
}

function shortPath(path) {
  const text = path.split("/").map(short).join("/");
  return text.length > 60 ? text.slice(0, 28) + "…" + text.slice(-28) : text;
}

/* The written line */

function nameProblem(name) {
  if (!/^[A-Za-z0-9]+$/.test(name)) {
    return `The name "${short(name)}" is not allowed: a name has only letters and digits.`;
  }
  if (name.length > MAX_NAME) {
    return `The name "${short(name)}" has ${name.length} characters, and the most allowed is ${MAX_NAME}.`;
  }
  return null;
}

function pathProblem(path) {
  if (!path.startsWith("/")) return `A path starts with /, and "${short(path)}" does not.`;
  if (path === "/") return "/ alone is the root folder: a name must follow it.";
  if (path.endsWith("/")) return `The path ${shortPath(path)} must not end with /.`;
  const names = path.slice(1).split("/");
  if (names.includes("")) return `The path ${shortPath(path)} has two slashes with no name between them.`;
  for (const name of names) {
    const problem = nameProblem(name);
    if (problem) return problem;
  }
  if (names.length > MAX_DEPTH) {
    return `This path has ${names.length} levels, and the most allowed is ${MAX_DEPTH}.`;
  }
  return null;
}

// What follows the path of a write: at least one space and a quoted text.
function textProblem(after) {
  if (after === "") return "write needs a text between double quotes after the path.";
  if (!after.startsWith(" ")) return "A space is needed between the path and the text.";
  const quoted = /^ +"([^"]*)"(.*)$/.exec(after);
  if (!quoted) return "The text must be between double quotes.";
  const [, text, rest] = quoted;
  if (rest) return "Nothing can follow the closing quote.";
  const wrong = /[^A-Za-z0-9 ]/u.exec(text);
  if (wrong) return `The text can have only letters, digits and spaces, not "${wrong[0]}".`;
  return null;
}

/* The state before the command */

// Every folder above the last name must exist.
function parentProblem(path, byPath) {
  const names = path.split("/");
  for (let end = 2; end < names.length; end++) {
    const prefix = names.slice(0, end).join("/");
    const entry = byPath.get(prefix);
    if (!entry) return `The folder ${shortPath(prefix)} does not exist.`;
    if (!entry.isDir) return `${shortPath(prefix)} is a file, so it cannot contain anything.`;
  }
  return null;
}

const parentOf = (path) => path.slice(0, path.lastIndexOf("/")); // "" is the root

const childCount = (folder, entries) => entries.filter((e) => parentOf(e.path) === folder).length;

function createProblem(path, entries, byPath) {
  if (byPath.has(path)) return `${shortPath(path)} already exists.`;
  const folder = parentOf(path);
  if (childCount(folder, entries) >= MAX_CHILDREN) {
    const which = folder ? shortPath(folder) : "The root folder";
    return `${which} already holds ${MAX_CHILDREN} items, the most a folder can hold.`;
  }
  return null;
}

// read, write, delete and delete_r need something that is already there.
function existingProblem(command, path, entries, byPath) {
  const entry = byPath.get(path);
  if (!entry) return `${shortPath(path)} does not exist.`;
  if ((command === "read" || command === "write") && entry.isDir) {
    return `${shortPath(path)} is a folder, not a file.`;
  }
  if (command === "delete" && childCount(path, entries) > 0) {
    return `${shortPath(path)} is not empty: delete_r removes it with everything inside.`;
  }
  return null;
}

function stateProblem(command, path, entries) {
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const above = parentProblem(path, byPath);
  if (above) return above;
  if (command.startsWith("create")) return createProblem(path, entries, byPath);
  return existingProblem(command, path, entries, byPath);
}

/* One command of each kind */

function explainPath(command, args, entries) {
  const isWrite = command === "write";
  // In a write the path also ends where the quote begins.
  const [, path, after] = (isWrite ? /^([^ "]*)(.*)$/ : /^([^ ]*)(.*)$/).exec(args);
  if (!path) return `${command} needs a path, such as /poems, right after it.`;
  const problem = pathProblem(path);
  if (problem) return problem;
  if (isWrite) return textProblem(after) ?? stateProblem(command, path, entries);
  if (after) {
    return `Nothing can follow the path, so "${short(after.trim())}" is too much: names cannot contain spaces.`;
  }
  return stateProblem(command, path, entries);
}

function explainFind(name, entries) {
  if (!name) return "find needs a name to look for.";
  if (name.includes("/")) return "find takes a name, not a path: the name is written without /.";
  if (name.includes(" ")) return "find takes a single name, and names cannot contain spaces.";
  const problem = nameProblem(name);
  if (problem) return problem;
  const found = entries.some((e) => e.path.slice(e.path.lastIndexOf("/") + 1) === name);
  return found ? null : `Nothing is called "${short(name)}".`;
}

// `command` is the typed line, `entries` the state before it:
// [{ path: "/a/b", isDir, content }]. Returns a sentence, or null.
export function explain(command, entries) {
  if (/[\x00-\x1f\x7f]/.test(command)) {
    return "The line has a tab or another control character: only spaces can separate words.";
  }
  const line = command.replace(/^ +| +$/g, "");
  if (!line) return "The line is empty: a command is needed.";
  const [, word, args] = /^([^ ]*) *(.*)$/.exec(line);
  if (word === "exit") return args ? "Nothing can follow exit." : null;
  if (word === "find") return explainFind(args, entries);
  if (PATH_COMMANDS.has(word)) return explainPath(word, args, entries);
  return `"${short(word)}" is not a command.`;
}
