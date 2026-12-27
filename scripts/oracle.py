"""Reference model of the specification, written independently of Simple_fs.c.

Reads a command log on stdin and prints the expected answers, like the C program.
Used by scripts/fuzz.sh to compare the two on random sessions.

Choices where the specification is silent, checked against the course tests:
- a name is unique inside a directory, whether it belongs to a file or a directory;
- `find` prints the paths in byte order;
- a line that is not a well-formed command is answered with `no`;
- the end of the input works as `exit`, and an unfinished last line gets no answer.
"""

import re
import sys

MAX_NAME = 255
MAX_DEPTH = 255
MAX_CHILDREN = 1024

NAME = r"[A-Za-z0-9]{1,%d}" % MAX_NAME
PATH = r"(?:/%s)+" % NAME
CONTENT = r'"[A-Za-z0-9 ]*"'
COMMAND = re.compile(
    r" *(?:(create|create_dir|read|delete|delete_r) +(%s)"
    r"|(write) +(%s) +(%s)"
    r"|(find) +(%s)"
    r"|(exit)) *" % (PATH, PATH, CONTENT, NAME)
)


class Dir:
    def __init__(self):
        self.children = {}


class File:
    def __init__(self):
        self.content = ""


def split(path):
    return path.split("/")[1:]


def lookup(root, names):
    node = root
    for name in names:
        if not isinstance(node, Dir) or name not in node.children:
            return None
        node = node.children[name]
    return node


def create(root, path, kind):
    names = split(path)
    parent = lookup(root, names[:-1])
    if (
        not isinstance(parent, Dir)
        or names[-1] in parent.children
        or len(names) > MAX_DEPTH
        or len(parent.children) >= MAX_CHILDREN
    ):
        return "no"
    parent.children[names[-1]] = kind()
    return "ok"


def remove(root, path, recursive):
    names = split(path)
    parent = lookup(root, names[:-1])
    if not isinstance(parent, Dir) or names[-1] not in parent.children:
        return "no"
    node = parent.children[names[-1]]
    if isinstance(node, Dir) and node.children and not recursive:
        return "no"
    del parent.children[names[-1]]
    return "ok"


def find(root, name):
    found = []

    def walk(node, prefix):
        for child_name, child in node.children.items():
            path = prefix + "/" + child_name
            if child_name == name:
                found.append(path)
            if isinstance(child, Dir):
                walk(child, path)

    walk(root, "")
    if not found:
        return ["no"]
    return ["ok " + p for p in sorted(found, key=lambda p: p.encode())]


def run(lines, out):
    root = Dir()
    for line in lines:
        line = line.rstrip("\n")
        m = COMMAND.fullmatch(line)
        if not m:
            out.append("no")
            continue
        simple, path, write, wpath, content, findc, name, exitc = m.groups()
        if exitc:
            return
        if simple == "create":
            out.append(create(root, path, File))
        elif simple == "create_dir":
            out.append(create(root, path, Dir))
        elif simple == "read":
            node = lookup(root, split(path))
            out.append("contenuto " + node.content if isinstance(node, File) else "no")
        elif simple in ("delete", "delete_r"):
            out.append(remove(root, path, simple == "delete_r"))
        elif write:
            node = lookup(root, split(wpath))
            if isinstance(node, File):
                node.content = content[1:-1]
                out.append("ok %d" % len(node.content))
            else:
                out.append("no")
        elif findc:
            out.extend(find(root, name))


def main():
    out = []
    lines = sys.stdin.buffer.read().decode("latin-1").split("\n")
    run(lines[:-1], out)  # the last piece has no newline: unfinished or empty
    sys.stdout.buffer.write("".join(line + "\n" for line in out).encode())


if __name__ == "__main__":
    main()
