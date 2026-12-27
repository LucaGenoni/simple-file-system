// Completion for the terminal. It never models the file system: the list of existing
// paths comes from the compiled program itself. Every resource was created by a typed
// command, so asking the program to `find` every name typed so far lists them all.

export const COMMANDS = ["create", "create_dir", "read", "write", "delete", "delete_r", "find", "exit"];
export const PATH_COMMANDS = new Set(["create", "create_dir", "read", "write", "delete", "delete_r"]);
const MAX_OPTIONS = 8;

// Every name that appears in a path of the session.
export function namesIn(session) {
  const names = new Set();
  for (const command of session) {
    for (const match of command.matchAll(/\/([A-Za-z0-9]+)/g)) names.add(match[1]);
  }
  return [...names];
}

// The session, then one find per name: the program answers with every existing path.
export function findInput(session, names) {
  return [...session, ...names.map((name) => "find " + name), "exit"].join("\n") + "\n";
}

export function pathsFrom(findLines) {
  return findLines.filter((l) => l.startsWith("ok /")).map((l) => l.slice(3)).sort();
}

function commonPrefix(words) {
  let prefix = words[0];
  for (const w of words) while (!w.startsWith(prefix)) prefix = prefix.slice(0, -1);
  return prefix;
}

// Every path, plus "dir/" for each folder (explorer.mjs asks the program which they are).
function withDirectories(paths, dirs) {
  return [...paths, ...dirs.map((d) => d + "/")].sort();
}

// What to offer for the text in the box: the token being typed, where it starts, and
// the options that continue it.
export function suggest(value, paths, dirs) {
  const start = value.lastIndexOf(" ") + 1;
  const token = value.slice(start);
  const before = value.slice(0, start).trim();
  const done = before ? before.split(/ +/) : []; // the words already typed
  let pool = [];

  if (done.length === 0) {
    pool = COMMANDS;
  } else if (done.length === 1 && done[0] === "find") {
    pool = [...new Set(paths.map((p) => p.slice(p.lastIndexOf("/") + 1)))].sort();
  } else if (done.length === 1 && PATH_COMMANDS.has(done[0])) {
    pool = withDirectories(paths, dirs);
  }

  // A "dir/" entry only leads inside the directory: once typed, it is no longer a choice.
  const matches = pool.filter((o) => o.startsWith(token) && !(o === token && o.endsWith("/")));
  const options = matches.filter((o) => o !== token).slice(0, MAX_OPTIONS);
  return { start, token, matches, options };
}

// The text after Tab: the only match, or the part all matches share.
export function complete(value, paths, dirs) {
  const { start, token, matches } = suggest(value, paths, dirs);
  if (matches.length === 0) return null;
  if (matches.length === 1) return apply(value, matches[0]);
  const next = commonPrefix(matches);
  return next.length > token.length ? value.slice(0, start) + next : null;
}

export function apply(value, option) {
  const start = value.lastIndexOf(" ") + 1;
  const space = COMMANDS.includes(option) && option !== "exit" ? " " : "";
  return value.slice(0, start) + option + space;
}
