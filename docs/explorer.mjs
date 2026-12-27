// The explorer panel. Like completion, it never models the file system: the program
// lists the paths (find, see complete.mjs) and then tells files from folders, because
// `read` answers "contenuto ..." for a file and "no" for a folder.

const PREVIEW = 60;

// The session, then one read per path.
export function readInput(session, paths) {
  return [...session, ...paths.map((p) => "read " + p), "exit"].join("\n") + "\n";
}

// One entry per path: is it a folder, and what does a file contain.
export function entriesFrom(paths, readLines) {
  return paths.map((path, i) => {
    const answer = readLines[i] ?? "no";
    const isFile = answer.startsWith("contenuto ");
    return { path, isDir: !isFile, content: isFile ? answer.slice("contenuto ".length) : null };
  });
}

// Nested nodes from the flat entries; folders first, then files, by name.
export function buildTree(entries) {
  const root = { name: "/", path: "", isDir: true, children: [] };
  const byPath = new Map([["", root]]);
  for (const entry of [...entries].sort((a, b) => a.path.split("/").length - b.path.split("/").length)) {
    const cut = entry.path.lastIndexOf("/");
    const parent = byPath.get(entry.path.slice(0, cut));
    if (!parent) continue;
    const node = { ...entry, name: entry.path.slice(cut + 1), children: [] };
    parent.children.push(node);
    byPath.set(entry.path, node);
  }
  const order = (a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name < b.name ? -1 : 1);
  for (const node of byPath.values()) node.children.sort(order);
  return root;
}

function count(node) {
  return node.children.reduce((n, c) => n + 1 + count(c), 0);
}

const SVG = "http://www.w3.org/2000/svg";
const SHAPES = {
  folder: "M1 3h5l1.5 2H15v8.5H1z",
  file: "M3 1.5h6.5L13 5v9.5H3z M9.5 1.5V5H13",
};

function icon(kind) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", `icon ${kind}`);
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", SHAPES[kind]);
  svg.append(path);
  return svg;
}

function element(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

// Draws the tree in `box`. `view.pick(path, isDir)` runs when a name is chosen;
// `view.closed` remembers the closed folders between redraws; `view.marks` maps a path
// to "changed" or "failed", for what the last command did.
export function render(box, root, view) {
  const list = element("ul", "tree");
  list.append(item(root, view));
  const total = count(root);
  const summary = total === 0 ? "Empty" : `${total} ${total === 1 ? "item" : "items"}`;
  box.replaceChildren(list, element("p", "tree-count", summary));
}

function item(node, view) {
  const li = element("li");
  const row = element("div", `tree-row ${view.marks.get(node.path) ?? ""}`);
  const open = !view.closed.has(node.path);
  row.append(node.isDir && node.children.length ? toggle(node, view, open, li) : element("span", "tree-toggle"));

  const name = element("button", "tree-name");
  name.type = "button";
  name.append(icon(node.isDir ? "folder" : "file"), node.name);
  name.title = node.path || "/";
  name.addEventListener("click", () => view.pick(node.path, node.isDir));
  row.append(name);
  if (!node.isDir) row.append(preview(node.content));
  li.append(row);

  if (open && node.children.length) {
    const sub = element("ul");
    for (const child of node.children) sub.append(item(child, view));
    li.append(sub);
  }
  return li;
}

function toggle(node, view, open, li) {
  const button = element("button", "tree-toggle", open ? "−" : "+");
  button.type = "button";
  button.setAttribute("aria-label", `${open ? "Close" : "Open"} ${node.path || "/"}`);
  button.setAttribute("aria-expanded", String(open));
  button.addEventListener("click", () => {
    if (open) view.closed.add(node.path);
    else view.closed.delete(node.path);
    const fresh = item(node, view);
    li.replaceWith(fresh);
    fresh.querySelector(".tree-toggle").focus();
  });
  return button;
}

function preview(text) {
  const shown = text.length > PREVIEW ? text.slice(0, PREVIEW) + "…" : text;
  const span = element("span", "tree-content", text === "" ? "empty" : `"${shown}"`);
  if (text.length > PREVIEW) span.title = `${text.length.toLocaleString("en")} characters`;
  return span;
}
