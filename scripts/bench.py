"""Inputs for the 2017 / 2026 comparison, and their timing.

    python3 scripts/bench.py                       writes the inputs to build/bench/
    python3 scripts/bench.py PROGRAM_2017 PROGRAM_2026 [RUNS]
                                                   also times the two programs
    python3 scripts/bench.py --memory PROGRAM_2017 PROGRAM_2026
                                                   peak heap with Valgrind's Massif

The same seed always gives the same files. Times are the fastest of RUNS runs: on a
busy machine noise only adds time, so the minimum is the most stable figure. Memory is
the peak of the bytes the program asked malloc for, as Massif reports it: on the four
inputs, and on inputs made of one kind of resource, to get the cost of each one.
"""

import os
import random
import subprocess
import sys
import time

OUT = "build/bench"
rng = random.Random(2026)


def long_name(i, length=250):
    """Names that share a long prefix and differ only at the end."""
    return "n" * (length - 6) + "%06d" % i


def wide():
    """1024 files in one directory, then reads and writes spread over all of them."""
    lines = ["create_dir /d"]
    names = [long_name(i) for i in range(1024)]
    lines += ["create /d/" + n for n in names]
    for _ in range(20000):
        n = rng.choice(names)
        if rng.random() < 0.5:
            lines.append("read /d/" + n)
        else:
            lines.append('write /d/%s "%s"' % (n, "x" * rng.randrange(1, 40)))
    return lines


def deep():
    """A chain 100 levels deep with 100 siblings at every level, then reads and writes
    at the bottom. The chain goes through the last sibling of each level."""
    lines = []
    path = ""
    for _ in range(100):
        for i in range(100):
            lines.append("create_dir %s/s%03d" % (path, i))
        path += "/s099"
    lines.append("create %s/f" % path)
    for i in range(2000):
        lines.append('write %s/f "%d"' % (path, i))
        lines.append("read %s/f" % path)
    return lines


def contents():
    """Large contents written and read back."""
    lines = ["create /f%d" % i for i in range(20)]
    for _ in range(60):
        size = rng.choice([50000, 100000, 200000])
        lines.append('write /f%d "%s"' % (rng.randrange(20), "ab c" * (size // 4)))
        lines.append("read /f%d" % rng.randrange(20))
    return lines


def search():
    """A tree of about 20 000 resources and many finds."""
    lines = []
    dirs = [""]
    for _ in range(20000):
        parent = rng.choice(dirs)
        name = "r%d" % rng.randrange(300)
        if rng.random() < 0.3 and parent.count("/") < 12:
            lines.append("create_dir %s/%s" % (parent, name))
            dirs.append(parent + "/" + name)
        else:
            lines.append("create %s/%s" % (parent, name))
    for _ in range(300):
        lines.append("find r%d" % rng.randrange(300))
    return lines


INPUTS = [("wide", wide), ("deep", deep), ("contents", contents), ("search", search)]

# One kind of resource each, all names 5 characters long: the cost of one resource is
# (peak - peak of the empty program) / count.
SPACE_COUNT = 10000
SPACE = [
    ("empty", lambda: []),
    ("files", lambda: ["create_dir /d%d" % k for k in range(10)]
     + ["create /d%d/f%04d" % (i % 10, i) for i in range(SPACE_COUNT)]),
    ("folders", lambda: ["create_dir /d%d" % k for k in range(10)]
     + ["create_dir /d%d/f%04d" % (i % 10, i) for i in range(SPACE_COUNT)]),
    ("content", lambda: ["create /f", 'write /f "%s"' % ("a" * (SPACE_COUNT * 100))]),
]


def write_inputs(quiet=False):
    os.makedirs(os.path.join(OUT, "space"), exist_ok=True)
    for folder, inputs in [("", INPUTS), ("space", SPACE)]:
        for name, make in inputs:
            text = "".join(line + "\n" for line in make()) + "exit\n"
            path = os.path.join(OUT, folder, name + ".txt")
            with open(path, "w", encoding="ascii", newline="\n") as f:
                f.write(text)
            if not folder and not quiet:
                print("%-9s %6d lines %9d bytes" % (name, text.count("\n"), len(text)))


def run_once(program, data):
    """Wall time in ms and output of one run."""
    start = time.perf_counter()
    out = subprocess.run([program], input=data, capture_output=True, check=True).stdout
    return (time.perf_counter() - start) * 1000, out


def time_programs(programs, runs):
    different = False
    print("%-9s %10s %10s  %s" % ("input", "2017", "2026", "output"))
    for name, _ in INPUTS:
        with open(os.path.join(OUT, name + ".txt"), "rb") as f:
            data = f.read()
        cells, outputs = [], []
        for program in programs:
            best = min(run_once(program, data)[0] for _ in range(runs))
            outputs.append(run_once(program, data)[1])
            cells.append("%7.1f ms" % best)
        same = "same" if outputs[0] == outputs[1] else "DIFFERENT"
        print("%-9s %10s %10s  %s" % (name, cells[0], cells[1], same))
        different = different or same != "same"
    if different:
        sys.exit("the two versions gave different output")


def peak_heap(program, path):
    """Peak of the bytes requested from malloc during one run, from Massif."""
    out = os.path.join(OUT, "massif.out")
    with open(path, "rb") as f:
        subprocess.run(["valgrind", "-q", "--tool=massif", "--massif-out-file=" + out, program],
                       stdin=f, stdout=subprocess.DEVNULL, check=True)
    with open(out) as f:
        return max(int(line.split("=")[1]) for line in f if line.startswith("mem_heap_B="))


def memory(programs):
    print("%-9s %12s %12s" % ("peak heap", "2017", "2026"))
    for name, _ in INPUTS:
        path = os.path.join(OUT, name + ".txt")
        print("%-9s %8d KiB %8d KiB" % (name, *(peak_heap(p, path) // 1024 for p in programs)))
    peaks = {name: [peak_heap(p, os.path.join(OUT, "space", name + ".txt")) for p in programs]
             for name, _ in SPACE}
    print("%-26s %8s %8s" % ("bytes per", "2017", "2026"))
    for name, label, count in [("files", "empty file, 5-char name", SPACE_COUNT),
                               ("folders", "empty folder, 5-char name", SPACE_COUNT),
                               ("content", "character of content", SPACE_COUNT * 100)]:
        per = [(peaks[name][i] - peaks["empty"][i]) / count for i in range(2)]
        print("%-26s %8.2f %8.2f" % (label, *per))


if __name__ == "__main__":
    if len(sys.argv) >= 4 and sys.argv[1] == "--memory":
        write_inputs(quiet=True)
        memory(sys.argv[2:4])
        sys.exit(0)
    write_inputs()
    if len(sys.argv) >= 3:
        time_programs(sys.argv[1:3], int(sys.argv[3]) if len(sys.argv) > 3 else 21)
