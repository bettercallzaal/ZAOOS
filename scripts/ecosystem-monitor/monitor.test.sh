#!/usr/bin/env bash
# Test: monitor.sh says why an account could not be read, instead of showing it
# as an empty one. gh and ssh are stubbed on PATH, so nothing leaves the machine.
# Fixtures go in a fresh mktemp dir (or $TEST_DIR) and are NOT removed
# afterwards (no-rm-rf.md).
set -u
SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/monitor.sh"
T="${TEST_DIR:-$(mktemp -d)}"
fails=0
fail() { echo "FAIL: $*" >&2; fails=$((fails + 1)); }
pass() { echo "ok   $*"; }

# Stub gh: the account name picks the outcome. Like the real one, a failed call
# prints the JSON error body on stdout and the message on stderr.
mkdir -p "$T/bin"
cat > "$T/bin/gh" <<'STUB'
#!/usr/bin/env bash
case "$2" in
  users/missing/*) echo '{"message":"Not Found"}'; echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
  users/limited/*) echo '{"message":"API rate limit exceeded"}'; echo "gh: API rate limit exceeded (HTTP 403)" >&2; exit 1 ;;
  *) printf 'somerepo\t2020-01-01T00:00:00Z\t2\tfalse\tShell\n' ;;
esac
STUB
printf '#!/usr/bin/env bash\nexit 1\n' > "$T/bin/ssh"
chmod +x "$T/bin/gh" "$T/bin/ssh"

PATH="$T/bin:$PATH" ECOSYSTEM_ACCOUNTS="good limited missing after" \
  ECOSYSTEM_REPORT="$T/REPORT.md" bash "$SCRIPT" >/dev/null
rc=$?
[ "$rc" -eq 0 ] && pass "exits 0" || fail "exit $rc"

# section <account>: the lines under that account's heading
section() { awk -v h="## $1" '$0 == h {p=1; next} /^## /{p=0} p' "$T/REPORT.md"; }
has() { section "$1" | grep -qF -- "$2" && pass "$1: $2" || fail "$1: no '$2'"; }
lacks() { section "$1" | grep -qF -- "$2" && fail "$1: has '$2'" || pass "$1: no '$2'"; }

has good "| somerepo |"
has limited "read failed: gh: API rate limit exceeded (HTTP 403)"
lacks limited "| repo |"
has missing "account not found"
lacks missing "read failed"
has after "| somerepo |"
grep -qF -- "- Repos: **2**" "$T/REPORT.md" && pass "counts only repos that were read" || fail "repo count"

echo "fixtures: $T"
[ "$fails" -eq 0 ] && echo "PASS" || { echo "$fails failed" >&2; exit 1; }
