# simple-file-system

A hierarchical file system kept only in main memory, written in C99 with the standard library alone. Individual final project of Algorithms and Principles of Computer Science (API), Politecnico di Milano, by Luca Genoni, next to a 2026 rewrite of the same specification.

**[Try it in the browser](https://lucagenoni.github.io/simple-file-system/)**: type commands to either version and see the folders and files it holds in memory. When the program answers `no`, the page says why.

## Why this repository exists

This is an exam project: a program that keeps folders and files in memory and obeys one command per line, judged by automatic tests on correctness, time and memory. It is published so that anyone can try it without installing anything.

There are two versions, both in C. `Simple_fs.c` is the exam code of 2017, with [five fixes and a tidy-up](#five-fixes-to-the-2017-code) made in 2026. `simple_fs_2026.c` solves the same problem with hash tables. Scripts test both against the same model and measure their time and memory. If a term is unfamiliar, the [glossary](#glossary) explains it.

## What it does

Both programs read one command per line from standard input and print the outcome on standard output. A path is a sequence of names, each preceded by `/`; a name is letters and digits, up to 255 characters.

| Command | Effect | Output |
|---|---|---|
| `create <path>` | creates an empty file | `ok` or `no` |
| `create_dir <path>` | creates an empty directory | `ok` or `no` |
| `read <path>` | reads a whole file | `contenuto ` followed by the content, or `no` |
| `write <path> "<content>"` | replaces the content of a file; letters, digits and spaces between double quotes | `ok` followed by the number of characters written, or `no` |
| `delete <path>` | removes a file or an empty directory | `ok` or `no` |
| `delete_r <path>` | removes a resource and everything below it | `ok` or `no` |
| `find <name>` | finds every resource with that name | `ok <path>` for each one, in byte order of the path, or `no` |
| `exit` | ends the program | nothing |

Any command on a path that does not exist answers `no`. So does creating a resource when its name is already taken in that directory (by a file or a directory), when the tree would be deeper than 255 levels, or when the directory already has 1024 children; so does a line that is not a well-formed command. The end of the input ends the program like `exit`.

## Run it

You need a C compiler. From the root of the repository, with gcc:

```sh
gcc -std=c99 -O2 -o fs Simple_fs.c          # or simple_fs_2026.c
./fs < TEST/semplice.in
```

The tests, the measurements and the WebAssembly builds run through Docker; the two `.mjs` scripts need Node.js. `DESIGNS=2017` or `DESIGNS=2026` limits the scripts, except `bench.sh`, to one version.

```sh
docker run --rm -v "$PWD:/w" -w /w gcc:latest sh scripts/test.sh
docker run --rm -v "$PWD:/w" -w /w gcc:latest sh scripts/fuzz.sh 1 5000
docker run --rm -v "$PWD:/w" -w /w gcc:latest sh scripts/bench.sh
docker run --rm -v "$PWD:/w" -w /w emscripten/emsdk:latest sh scripts/web.sh
node scripts/web-test.mjs
node scripts/explain-test.mjs
```

- `scripts/test.sh` builds both versions with `-Wall -Wextra -Wpedantic` and compares the output of every `TEST/*.in` with its `.out`. `SANITIZE=1` adds AddressSanitizer and UBSan, `VALGRIND=1` runs them under Valgrind.
- `scripts/fuzz.sh` writes random sessions with `scripts/gen.py` and checks, with the sanitizers on, that both versions answer exactly like `scripts/oracle.py`, a model of the specification written in Python without looking at the C code. The sessions hit names that are prefixes of each other, files and directories with the same name, names of 254 to 256 characters, 255 levels, 1024 children, contents around the 255-character blocks of the 2017 code, malformed lines and inputs that end without `exit`. `KEEP=1` saves them in `build/cases/`.
- `scripts/bench.sh` times both versions on the inputs of `scripts/bench.py` and checks that their output is identical. `MEMORY=1` adds the size of the structures, compiled from the real sources, and the peak heap measured by Valgrind's Massif.
- `scripts/web.sh` compiles the two C files to WebAssembly in `docs/`.
- `scripts/web-test.mjs` runs the course tests, and the sessions saved by `KEEP=1`, through those builds.
- `scripts/explain-test.mjs` checks the reasons the page gives for a `no` against the compiled programs, in both directions: every `no` has a reason, and no reason appears when the program does not answer `no`.

To try the page locally, serve `docs/` with a static server that sends `.mjs` files as JavaScript.

## Results, December 2026

Measured with gcc 16.2.0, `-std=c99 -O2`, in Docker on a Windows laptop.

- **Course tests:** 7 of 7 for both versions, also with AddressSanitizer and UBSan, and through the WebAssembly builds.
- **Random sessions:** 5,000 per version with the sanitizers on, every answer the same as the model; the WebAssembly builds give the same answers on the same sessions.
- **Valgrind:** no errors and no lost memory for either version on the course tests. The 2017 version leaves its tree to the operating system at `exit`; the 2026 version frees it.
- **Warnings:** none with `-Wall -Wextra -Wpedantic`, for either version.

### Time

Four inputs built for the worst case, fastest of 21 runs, with the peak heap of each. The output of the two versions is identical on all four.

| Input | What it stresses | 2017 | 2026 | 2017 peak heap | 2026 peak heap |
|---|---|---|---|---|---|
| `wide` | 1,024 files with 250-character names in one folder, 20,000 reads and writes | 110 ms | 14 ms | 333 KiB | 343 KiB |
| `deep` | 100 levels of 100 folders, 4,000 reads and writes at the bottom | 204 ms | 15 ms | 454 KiB | 694 KiB |
| `contents` | files of 50,000 to 200,000 characters, 60 writes and 60 reads | 53 ms | 12 ms | 2,714 KiB | 2,703 KiB |
| `search` | about 20,000 files and folders, 300 finds | 140 ms | 105 ms | 869 KiB | 1,454 KiB |

The 2026 version is 8 to 14 times faster where the 2017 lists are long, 4 times faster on large contents, and only a little faster on `search`, where both must visit every resource. Timings move by a few percent between runs.

### Space

The 2017 version was written to save memory, and it uses less. Measured on 10,000 resources with 5-character names in 10 folders, and on one file of 1,000,000 characters, minus the empty program, 64-bit:

| Bytes for each | 2017 | 2026 |
|---|---|---|
| empty file or folder | 47.5 | 69.7 |
| character of content, at the peak | 1.07 | 2.05 |

With n resources, N the total length of their names, C the total length of the contents, h the height of the tree, P the length of the longest path, k the results of a `find` and R the longest input line:

| | 2017 | 2026 |
|---|---|---|
| Tree | O(n + N): 40 bytes per folder or file, plus its name and 2 bytes | O(n + N): 56 bytes per node plus its name, plus an 8-byte pointer per bucket in its folder's table |
| Contents | O(C): blocks of 255 characters, 256 bytes plus a 16-byte link each, the last one cut to size | O(C): one block of the exact size |
| Reading a line | O(1): the content goes into the blocks character by character | O(R): the whole line is read into a buffer first, so during a write the content is in memory twice |
| `find` | O(h · (P + 255)): one path buffer per level of the recursion, freed on the way back; results printed at once | O(P + k · P): one path buffer, plus every result kept to be sorted |

## How the two versions work

| | 2017 | 2026 |
|---|---|---|
| Children of a directory | two linked lists, directories and files, sorted by name at insertion | one hash table (FNV-1a) |
| Following a path | up to 1024 string comparisons per level | one lookup per name: O(length of the path) on average |
| `find` | prints the paths in order while it walks the sorted lists | collects the k matches among d resources, then sorts them with `qsort`: O(d + k log k) comparisons |
| Input | read with `getc` and parsed one piece at a time | read in blocks of 64 KiB and split into lines |

The hash table doubles when it holds as many children as buckets, halves, down to 8 buckets, when it holds fewer than a quarter of a child per bucket, and is freed when the folder is empty. `find` visits every bucket, so its cost follows what the folder holds now and not what it once held.

## Five fixes to the 2017 code

Found by the random tester, by AddressSanitizer, by Valgrind and by reading the code. Each is marked `2026:` in a comment.

1. **255-character names.** The name length (plus one for the terminator) was stored in an `unsigned char`, so a name of 255 characters, allowed by the specification, became length 0: one byte was allocated and 256 copied into it. The field is now an `unsigned int`; the structures did not grow, because the padding was already there.
2. **`find` with 255-character names.** The buffer for the path of a child was one byte short. One byte added.
3. **Input without `exit`.** `getc` returned `EOF` into a `char` that was never compared with it, so the program looped forever at the end of the input. A small `leggi` function now ends the program there, as if it had read `exit`.
4. **`find` with an invalid name** (`find a/b`) freed a pointer that had never been assigned. It is now initialised to null.
5. **`find` with an empty name** called `realloc` with size 0, whose behaviour C99 leaves to the implementation. It is now skipped.

The tidy-up does not change the behaviour. The code reads `stdin` and writes `stdout` directly, where it kept them in global variables to swap in a file for local tests; the five unused variables and parameters are gone; the file is UTF-8 with LF line endings instead of ISO-8859-1 with CRLF. Commented-out debug prints and a few wrong comments are gone. The comments are still in Italian.

## In the browser

`docs/fs2017.wasm` and `docs/fs2026.wasm` are the two C files compiled by Emscripten. The page gives them their input and collects their output through files in Emscripten's in-memory file system, so the C code uses its usual `stdio` calls. The programs read until `exit`: for each new command the page runs a fresh copy of the chosen version on the whole session followed by `exit`, and the answer is the new lines of output.

The tree next to the terminal comes from the program too. Every resource was created by a typed command, so the page runs the session again followed by one `find` for every name typed so far, whose `ok` lines are every path that exists; then once more with one `read` per path, which answers `contenuto …` for a file and `no` for a folder. <kbd>Tab</kbd> completes commands and paths from the same list.

The programs only say `no`. `docs/explain.mjs` works out the reason from the command and from that reported state, without simulating the file system.

The page does not run the tests or the measurements: it shows the results obtained offline with the scripts above.

## Glossary

- **C99**: the 1999 version of the C language standard.
- **Standard input / output**: the text a program reads and writes when nothing else is specified; a shell can connect them to files with `<` and `>`.
- **Linked list**: a chain of items in memory, each holding a pointer to the next one.
- **Hash table**: an array of buckets; a function of the name (the hash, here FNV-1a) picks the bucket, so a name is found without comparing it with all the others.
- **O(…)**: how time or memory grows with the size of the input; O(R) grows in proportion to R.
- **Heap**: the memory a program asks for while it runs. The peak heap is the most it holds at one moment.
- **Byte order**: dictionary order on the bytes of the text; `/` comes before digits, digits before letters, capitals before lowercase.
- **Oracle**: an independent program that gives the expected answer, used to check another one. Here it is the model in `scripts/oracle.py`.
- **Fuzzing, random tester**: running a program on many generated inputs to find the cases that break it.
- **AddressSanitizer, UBSan, Valgrind**: tools that report invalid memory accesses, undefined behaviour of the C language, and memory never freed. Massif is the part of Valgrind that measures the heap.
- **WebAssembly**: a binary format that browsers run at close to native speed; C can be compiled to it.
- **Emscripten**: the compiler that turns C into WebAssembly plus the JavaScript that loads it.
- **Docker**: runs each tool in a container, so nothing else has to be installed to reproduce the results.

## Credits

Written by Luca Genoni. The seven pairs of files in `TEST/` are the public tests of the course.

## License

All rights reserved. The code is published for reference.
