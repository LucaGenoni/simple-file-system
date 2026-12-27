"""Random command logs for scripts/fuzz.sh.

    python3 scripts/gen.py SEED

The same seed always gives the same log. Names come from a small alphabet, so that
commands often hit existing resources, prefixes (a, a0, ab) and file/directory clashes.
Some logs also test the limits: 255-character names, 255 levels, 1024 children,
contents around the 255-character blocks of the C program.
"""

import random
import sys

NAMES = ["a", "b", "a0", "ab", "A", "B", "z", "1", "10", "x9"]
COMMANDS = ["create", "create_dir", "read", "write", "delete", "delete_r", "find"]
WEIGHTS = [16, 16, 10, 12, 8, 6, 10]
EDGE_LENGTHS = [0, 1, 254, 255, 256, 509, 510, 511, 1000]


def content(rng):
    if rng.random() < 0.3:
        n = rng.choice(EDGE_LENGTHS)
    else:
        n = rng.randrange(0, 40)
    chars = "abcXYZ019 "
    return "".join(rng.choice(chars) for _ in range(n))


def name(rng):
    r = rng.random()
    if r < 0.02:
        return "n" * rng.choice([254, 255, 256])
    return rng.choice(NAMES)


def path(rng, known):
    if known and rng.random() < 0.7:
        base = rng.choice(known)
        if rng.random() < 0.5:
            return base
        return base + "/" + name(rng)
    depth = rng.randint(1, 4)
    return "".join("/" + name(rng) for _ in range(depth))


def malformed(rng):
    return rng.choice([
        "", "   ", "create", "create ", "create /", "create //a", "create /a/",
        "create a", "read", "write /a", 'write /a "x', 'write /a x"', 'write /a "a-b"',
        "find", "find a/b", "find /a", "find a b", "delete /", "delete_r /",
        "foo /a", "createdir /a", "exit now", "Create /a", "create /a b",
        "create_dir /a!", "  create   /a  ", "create /a\x00b", "\x00", "create\t/a",
        "create /a\r",
    ])


def session(rng):
    lines = []
    known = []

    if rng.random() < 0.05:  # deep chain around the 255-level limit
        p = ""
        for _ in range(rng.choice([254, 255, 256, 257])):
            p += "/d"
            lines.append("create_dir " + p)
        lines.append("create " + p + "/f")
        lines.append("find f")
        lines.append("delete_r /d")
    if rng.random() < 0.05:  # around the 1024-children limit
        lines.append("create_dir /w")
        for i in range(rng.choice([1023, 1024, 1025])):
            kind = "create" if i % 2 else "create_dir"
            lines.append("%s /w/c%d" % (kind, i))
        lines.append("create /w/last")
        lines.append("delete /w/c0")
        lines.append("create /w/again")
        lines.append("find again")

    for _ in range(rng.randint(5, 300)):
        if rng.random() < 0.05:
            lines.append(malformed(rng))
            continue
        cmd = rng.choices(COMMANDS, WEIGHTS)[0]
        if cmd == "find":
            lines.append("find " + name(rng))
            continue
        p = path(rng, known)
        sep = " " * rng.choice([1, 1, 1, 2])
        if cmd == "write":
            lines.append("write%s%s%s\"%s\"" % (sep, p, sep, content(rng)))
        else:
            lines.append(cmd + sep + p)
        if cmd.startswith("create") and len(known) < 200:
            known.append(p)
    r = rng.random()
    if r < 0.05:  # no exit: the end of the input must stop the program
        return "".join(line + "\n" for line in lines)
    if r < 0.08:  # the last line is cut before its newline
        return "".join(line + "\n" for line in lines) + "create /cut"
    lines.append("exit")
    return "".join(line + "\n" for line in lines)


if __name__ == "__main__":
    sys.stdout.buffer.write(session(random.Random(int(sys.argv[1]))).encode())
