#!/bin/sh
# Compares each version with the reference model (scripts/oracle.py) on random sessions
# (scripts/gen.py), with AddressSanitizer and UBSan on. Run inside the gcc image:
#   docker run --rm -v "$PWD:/w" -w /w gcc:latest sh scripts/fuzz.sh [FIRST_SEED] [COUNT]
# A session that differs is saved in build/fuzz/<design>-<seed>.in with both outputs.
# KEEP=1 also saves every session with its expected output in build/cases/,
# which scripts/web-test.mjs then runs through the WebAssembly builds.
set -eu
. scripts/designs.sh

first=${1:-1}
count=${2:-500}
tmp=$(mktemp -d)
for design in $DESIGNS; do
  gcc -std=c99 -g -O1 -fsanitize=address,undefined -fno-omit-frame-pointer \
    -o "$tmp/fs$design" "$(source_of "$design")"
done
export ASAN_OPTIONS=detect_leaks=1 UBSAN_OPTIONS=print_stacktrace=1:halt_on_error=1

failed=0
seed=$first
last=$((first + count - 1))
while [ "$seed" -le "$last" ]; do
  python3 scripts/gen.py "$seed" > "$tmp/in"
  python3 scripts/oracle.py < "$tmp/in" > "$tmp/want"
  if [ "${KEEP:-0}" = 1 ]; then
    mkdir -p build/cases
    cp "$tmp/in" "build/cases/$seed.in"
    cp "$tmp/want" "build/cases/$seed.out"
  fi
  for design in $DESIGNS; do
    status=0
    timeout 20 "$tmp/fs$design" < "$tmp/in" > "$tmp/got" 2> "$tmp/err" || status=$?
    if [ "$status" -ne 0 ] || [ -s "$tmp/err" ] || ! cmp -s "$tmp/got" "$tmp/want"; then
      mkdir -p build/fuzz
      for f in in want got err; do cp "$tmp/$f" "build/fuzz/$design-$seed.$f"; done
      echo "$design seed $seed: exit $status, $(grep -m1 -oE 'ERROR: AddressSanitizer: [a-z-]+|runtime error: .*|SUMMARY: .*' "$tmp/err" || echo 'output differs')"
      failed=$((failed + 1))
    fi
  done
  seed=$((seed + 1))
done
echo "$count sessions from seed $first on $DESIGNS, $failed different"
[ "$failed" -eq 0 ]
