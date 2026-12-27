# The two versions of the program. Sourced by the other scripts.
# DESIGNS="2017" or DESIGNS="2026" runs one only.
DESIGNS=${DESIGNS:-"2017 2026"}

source_of() {
  case "$1" in
    2017) echo Simple_fs.c ;;
    2026) echo simple_fs_2026.c ;;
    *) echo "unknown design $1" >&2; exit 2 ;;
  esac
}
