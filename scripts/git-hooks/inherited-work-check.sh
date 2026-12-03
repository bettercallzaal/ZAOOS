#!/bin/sh
# inherited-work-check.sh - does HEAD carry commits that belong to another lane?
#
# WHY THIS EXISTS. In a checkout that several lanes share, `git checkout -b <new>`
# with no start-point branches off whatever the last lane left HEAD on. Measured
# 2026-09-20 in ~/Documents/ZAO OS V1: this happened TWICE in one day, to two
# different lanes, five hours apart, neither aware of the other. One inherited
# another lane's in-flight research doc and its index row and opened a PR with
# them; the other produced PRs that came out mergeable=false. Both were caught
# late - by a CI collision guard and by a red mergeable flag - and git itself
# said nothing at any point.
#
# WHAT IT CANNOT DO. Git has no pre-checkout hook (checked against git 2.50.1:
# the hook set has no way to intervene before a checkout). So a bare
# `git checkout -b` CANNOT be refused. This runs after the fact in post-checkout,
# where it can only tell you, and before a push in pre-push, where it can refuse.
#
# THE TEST. Commits between origin/main and HEAD that are ALSO reachable from
# some other remote branch are, by construction, somebody else's work riding on
# your branch. Your own new commits are reachable from no remote branch at all.
set -u
BASE="${INHERIT_BASE:-origin/main}"

git rev-parse --verify --quiet "$BASE" >/dev/null 2>&1 || exit 0   # nothing to compare against
head_ref=$(git symbolic-ref --quiet --short HEAD 2>/dev/null) || exit 0
[ "$head_ref" = "main" ] && exit 0
[ "$head_ref" = "master" ] && exit 0

# STACKS (ORD-971, 2026-12-03). ZAOOS #4346 was stacked on #4345, so its branch
# carries #4345's commits by design, and a one-line review fix to #4346 was
# refused here as INHERITED WORK. With --stack (pre-push passes it; post-checkout
# does not, so a checkout never waits on the network), ONE more remote branch is
# not another lane: the stack base. It counts only when gh, asked about THIS
# repo (origin's slug, never GH_REPO), says it is the head of exactly one open
# same-repo PR, and origin has it. The candidate is the base of this branch's
# own open same-repo PR; with no PR yet, the one zao-pr-open names in
# INHERIT_STACK_BASE for its first push. The scan itself is unchanged: every
# commit since the base is still checked, so a commit the stack base shares
# with a third lane is still refused. Anything gh cannot answer: no stack.
STACK=""
origin_slug() {
  u=$(git config --get remote.origin.url 2>/dev/null) || return 1
  u=${u%/}
  u=${u%.git}
  # the HOST must be github.com (not notgithub.com, not a path segment elsewhere)
  s=$(printf '%s\n' "$u" \
    | sed -n -E 's#^((https?|ssh)://)?([^@/:]+@)?github\.com[:/]([^/:]+/[^/:]+)$#\4#p')
  [ -n "$s" ] || return 1
  printf '%s\n' "$s"
}
# prs <slug> <head>: "rows <n>" (every open PR with that head, forks included),
# then "pr <isCrossRepository> <head> <base> <headRefOid>" for each one NOT
# provably a fork's. Fails when gh fails, the count is missing, or the page is
# full (uniqueness would be unprovable).
prs() {
  out=$(gh pr list -R "$1" --head "$2" --state open --limit 100 \
    --json headRefName,baseRefName,isCrossRepository,headRefOid \
    --jq '"rows \(length)", (.[] | select(.isCrossRepository != true)
      | "pr \(.isCrossRepository) \(.headRefName) \(.baseRefName) \(.headRefOid)")' \
    2>/dev/null) || return 1
  out=$(printf '%s\n' "$out" | sed '/^$/d')
  n=$(printf '%s\n' "$out" | sed -n 's/^rows \([0-9][0-9]*\)$/\1/p')
  [ "$(printf '%s\n' "$n" | sed '/^$/d' | wc -l | tr -d ' ')" = "1" ] || return 1
  [ "$n" -lt 100 ] || return 1
  printf '%s\n' "$out" | grep '^pr ' || true
}
if [ "${1:-}" = "--stack" ] && command -v gh >/dev/null 2>&1 && slug=$(origin_slug); then
  cand=""
  if own=$(prs "$slug" "$head_ref"); then
    case "$(printf '%s\n' "$own" | sed '/^$/d' | wc -l | tr -d ' ')" in
      # no PR yet (proved, not assumed): zao-pr-open's first push may name the base
      0) cand="${INHERIT_STACK_BASE:-}" ;;
      # one own PR: its base, and only if the row is well-formed for this branch
      1) case "$own" in "pr false $head_ref "*)
           cand=${own#"pr false $head_ref "}
           cand=${cand%% *} ;;
         esac ;;
    esac
  fi
  case "$cand" in "" | main | master | "$head_ref" | *" "*) cand="" ;; esac
  # the base must be the head of exactly one open same-repo PR, well-formed, and
  # the local origin/<base> must sit EXACTLY at that PR's head: a stale or
  # locally moved tracking ref could otherwise carry another lane's commit past
  # this check (evaluator on ORD-971). No match: no stack.
  if [ -n "$cand" ] && heads=$(prs "$slug" "$cand") \
    && [ "$(printf '%s\n' "$heads" | sed '/^$/d' | wc -l | tr -d ' ')" = "1" ]; then
    case "$heads" in
      "pr false $cand "*)
        oid=${heads##* }
        local_oid=$(git rev-parse --verify --quiet "refs/remotes/origin/$cand" 2>/dev/null || true)
        if printf '%s\n' "$oid" | grep -qx '[0-9a-f]\{40\}' && [ "$local_oid" = "$oid" ]; then
          STACK="origin/$cand"
        fi
        ;;
    esac
  fi
fi

mine=$(git rev-list "$BASE".."HEAD" 2>/dev/null) || exit 0
[ -z "$mine" ] && exit 0

# A branch that has been PUSHED has its own commits reachable from its own
# remote counterpart, and from its configured upstream. Those are not another
# lane's work, they are yours coming back at you. Dry-run 2026-09-20 over 25
# live worktrees flagged 7; SIX of the seven were exactly this, the branch
# seeing its own remote. A near-universal result from a new instrument is the
# instrument, so the exclusions are part of the check, not a nicety.
upstream=$(git rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' 2>/dev/null || true)
self_remote=""
for r in $(git remote 2>/dev/null); do
  self_remote="$self_remote
$r/$head_ref"
done

# ONLY A CONFIGURED REMOTE COUNTS. `git branch -r` lists everything under
# refs/remotes/, and a ref can sit there with no remote behind it. Measured
# 2026-10-07 in the shared clone: refs/remotes/pr/3653 and refs/remotes/pr/3781
# were review pins made by hand (`git fetch origin pull/N/head:refs/remotes/pr/N`),
# and "pr" is in no `git remote -v`. A pin of a PR's head contains that PR's own
# commits, so the author's first push read as inherited and needed the skip.
# A pin is not another lane's branch; drop anything not under a real remote.
remote_re=$(git remote 2>/dev/null | sed 's/[][\.*^$]/\\&/g' | paste -sd'|' -)
[ -z "$remote_re" ] && exit 0   # no remote at all: nothing to inherit from

found=""
for c in $mine; do
  # every remote branch containing this commit, except the base, this branch's
  # own remote counterpart on any remote, and its configured upstream
  others=$(git branch -r --contains "$c" 2>/dev/null \
    | sed 's/^[* ]*//' | grep -v '\->' \
    | grep -E "^($remote_re)/" \
    | grep -v -x -F "${BASE#refs/remotes/}" \
    | { [ -n "$STACK" ] && grep -v -x -F "$STACK" || cat; } \
    | { [ -n "$upstream" ] && grep -v -x -F "$upstream" || cat; } \
    | grep -v -x -F "$(printf '%s' "$self_remote" | sed '/^$/d')" \
    | head -3)
  if [ -n "$others" ]; then
    found="$found$c $(echo "$others" | tr '\n' ' ')
"
  fi
done

[ -z "$found" ] && exit 0

printf '%s\n' "INHERITED WORK: this branch carries commits that belong to another branch." >&2
printf '%s\n' "  Branch: $head_ref" >&2
printf '%s\n' "  These commits are reachable from a remote branch that is not $BASE:" >&2
printf '%s' "$found" | while IFS= read -r line; do
  [ -n "$line" ] && printf '    %s\n' "$line" >&2
done
printf '%s\n' "" >&2
printf '%s\n' "  In a shared checkout, 'git checkout -b <name>' with no start-point" >&2
printf '%s\n' "  branches off whatever the last lane left HEAD on. Rebuild off the base:" >&2
printf '%s\n' "    git checkout -b <name> $BASE" >&2
printf '%s\n' "    git cherry-pick <your own commits>" >&2
printf '%s\n' "  Do not force-push the branch you inherited from. It is someone else's." >&2
exit 1
