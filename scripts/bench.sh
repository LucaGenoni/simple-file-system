#!/bin/sh
# Times both versions on the inputs of scripts/bench.py (fastest of RUNS runs, -O2),
# checks that their output is identical; MEMORY=1 adds the size of the structures
# and the heap of each version.
# Run inside the gcc image, from the repository root:
#   docker run --rm -v "$PWD:/w" -w /w gcc:latest sh scripts/bench.sh
set -eu
. scripts/designs.sh

tmp=$(mktemp -d)
for design in 2017 2026; do
  gcc -std=c99 -O2 -o "$tmp/fs$design" "$(source_of "$design")"
done
gcc --version | head -n 1
python3 scripts/bench.py "$tmp/fs2017" "$tmp/fs2026" "${RUNS:-21}"

[ "${MEMORY:-0}" = 1 ] || exit 0

# sizeof of the structures, from the real sources: each file is compiled with its
# main renamed, next to a main that prints the sizes.
sizes() { # source, printf arguments
  src=$1; shift
  {
    printf '%s\n' '#define main program_main' "#include \"$PWD/$src\"" '#undef main'
    printf '%s\n' "int main(void) { printf($*); return 0; }"
  } > "$tmp/sizes.c"
  gcc -std=c99 -w -o "$tmp/sizes" "$tmp/sizes.c" && "$tmp/sizes"
}
echo "sizeof, 64-bit"
sizes Simple_fs.c '"2017  folder %zu  file %zu  content block %zu + %d\n", sizeof(t_cartella), sizeof(t_file), sizeof(t_blocco), BLOCCO + 1'
sizes simple_fs_2026.c '"2026  node %zu + name, a table of %zu-byte pointers per folder\n", sizeof(Node), sizeof(Node *)'

command -v valgrind > /dev/null || { apt-get -qq update && apt-get -qq install -y valgrind; } > /dev/null 2>&1
python3 scripts/bench.py --memory "$tmp/fs2017" "$tmp/fs2026"
