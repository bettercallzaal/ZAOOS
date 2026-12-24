// /approve: merge only the version the owner was shown, and only when its checks
// passed (ORD-2541). "/approve <pr>" shows the head and merges nothing.
// "/approve <pr> <head>" merges exactly that head, or refuses and says why.

// The checks main's branch protection asks for. Each must be there and green.
export const REQUIRED_CHECKS = ["Lint & Typecheck", "Test", "Bot Tests"];
// gh returns no more checks than this; a full list may be cut short.
const CHECKS_MAX = 100;
const SHOWN = 12;
const FIELDS = "number,title,state,isDraft,baseRefName,headRefOid,labels,statusCheckRollup";

const passed = (c) =>
  c.status === undefined
    ? c.state === "SUCCESS"
    : c.status === "COMPLETED" && ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(c.conclusion);

// A required check must really have run: a skipped one does not count.
const succeeded = (c) => (c.status === undefined ? c.state : c.conclusion) === "SUCCESS";

/** Every reason this PR must not be merged now. Empty means it may be. */
export function problems(pr) {
  const out = [];
  if (pr.state !== "OPEN") out.push("it is not open (" + pr.state + ")");
  if (pr.isDraft !== false) out.push("it is a draft");
  if (pr.baseRefName !== "main") out.push("it does not merge into main");
  const holds = pr.labels.map((l) => l.name).filter((n) => /^hold(:|$)/i.test(n));
  if (holds.length) out.push("it carries a hold: " + holds.join(", "));
  const checks = pr.statusCheckRollup;
  if (checks.length >= CHECKS_MAX) out.push("too many checks to read them all");
  const bad = checks.filter((c) => !passed(c)).map((c) => c.name || c.context);
  if (bad.length) out.push("checks failed or pending: " + bad.join(", "));
  const missing = REQUIRED_CHECKS.filter((name) => {
    const found = checks.filter((c) => (c.name || c.context) === name);
    return !found.length || !found.every(succeeded);
  });
  if (missing.length) out.push("required checks not green: " + missing.join(", "));
  return out;
}

function read(gh, n, repo) {
  const pr = JSON.parse(gh(["pr", "view", String(n), "--repo", repo, "--json", FIELDS]));
  if (!/^[0-9a-f]{40}$/.test(pr.headRefOid) || !Array.isArray(pr.labels) || !Array.isArray(pr.statusCheckRollup)) {
    throw new Error("answer is missing fields");
  }
  return pr;
}

const short = (e) => String(e?.stderr || e?.message || e).trim().slice(0, 300);

/**
 * gh takes an argument list and returns stdout; it throws when gh fails.
 * Returns { merged, text }, the text being the reply to send.
 */
export function approve({ number, head, repo, gh }) {
  const n = Number(number);
  const no = (why) => ({ merged: false, text: "[NOT MERGED] #" + number + ": " + why });
  if (!Number.isSafeInteger(n) || n <= 0) return no("bad PR number");
  if (head !== undefined && !/^[0-9a-f]{12,40}$/i.test(head)) return no("the head must be 12 to 40 hex characters");

  let pr;
  try {
    pr = read(gh, n, repo);
  } catch (e) {
    return no("could not read the PR, so nothing was done. " + short(e));
  }
  const found = problems(pr);

  if (head === undefined) {
    const lines = ["#" + n + " " + String(pr.title).slice(0, 120), "head " + pr.headRefOid];
    lines.push(
      found.length
        ? "Cannot be merged now: " + found.join("; ")
        : "Checks passed. To merge exactly this version:\n/approve " + n + " " + pr.headRefOid.slice(0, SHOWN),
    );
    return { merged: false, text: lines.join("\n") };
  }
  if (!pr.headRefOid.startsWith(head.toLowerCase())) {
    return no("the head changed. You sent " + head + ", it is now " + pr.headRefOid + ". Send /approve " + n + " to look again.");
  }
  if (found.length) return no(found.join("; "));

  try {
    // GitHub refuses the merge if the head moved after the read above.
    gh(["pr", "merge", String(n), "--repo", repo, "--squash", "--delete-branch", "--match-head-commit", pr.headRefOid]);
  } catch (e) {
    return no("gh reported an error. Check the PR before trying again. " + short(e));
  }
  return { merged: true, text: "[MERGED] #" + n + " at " + pr.headRefOid.slice(0, SHOWN) + " squashed, branch deleted." };
}
