#!/bin/sh
# Builds each version with gcc and runs every TEST/*.in, comparing the output with TEST/*.out.
# Run inside the gcc image, from the repository root:
#   docker run --rm -v "$PWD:/w" -w /w gcc:latest sh scripts/test.sh
# SANITIZE=1 adds AddressSanitizer and UBSan; VALGRIND=1 runs every test under Valgrind.
set -eu
. scripts/designs.sh

flags="-std=c99 -Wall -Wextra -Wpedantic -O2"
if [ "${SANITIZE:-0}" = 1 ]; then
  flags="-std=c99 -Wall -Wextra -g -O1 -fsanitize=address,undefined -fno-omit-frame-pointer"
fi

run=
if [ "${VALGRIND:-0}" = 1 ]; then
  command -v valgrind > /dev/null || { apt-get -qq update && apt-get -qq install -y valgrind; } > /dev/null 2>&1
  run="valgrind -q --leak-check=full --error-exitcode=9"
fi

out=$(mktemp -d)
gcc --version | head -n 1
failed=0
for design in $DESIGNS; do
  gcc $flags -o "$out/fs$design" "$(source_of "$design")"
  for input in TEST/*.in; do
    name=$(basename "$input" .in)
    if $run "$out/fs$design" < "$input" > "$out/$name.out" && cmp -s "$out/$name.out" "TEST/$name.out"; then
      echo "pass  $design  $name"
    else
      echo "FAIL  $design  $name"
      failed=1
    fi
  done
done
exit $failed
