// /approve: merge only the version the owner was shown, and only when its checks
// passed (ORD-2541). "/approve <pr>" shows the head and merges nothing.
// "/approve <pr> <head>" merges exactly that head, or refuses and says why.

// Each must be there and have succeeded. Branch protection on main asks for
// "Lint & Typecheck", "Test" and "Bot Tests"; the other two are tests and the build.
export const REQUIRED_CHECKS = ["Lint & Typecheck", "Test", "Bus Tests", "Bot Tests", "Build"];
// gh returns no more checks than this; a full list may be cut short.
const CHECKS_MAX = 100;
const SHORT = 12;
// An /approve older than this is not acted on: a bot that was down picks up old messages.
const MAX_AGE_SECONDS = 600;
// No title: it is text anyone can write, and it would sit beside the command to send.
const FIELDS = "number,state,isDraft,baseRefName,headRefOid,labels,statusCheckRollup";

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
  if (pr.number !== n || !/^[0-9a-f]{40}$/.test(pr.headRefOid) || !Array.isArray(pr.labels) || !Array.isArray(pr.statusCheckRollup)) {
    throw new Error("answer is missing fields");
  }
  return pr;
}

const reason = (e) => String(e?.stderr || e?.message || e).trim().slice(0, 300);

/**
 * gh takes an argument list and returns stdout; it throws when gh fails.
 * Returns { merged, unsure, text }, the text being the reply to send.
 */
export function approve({ number, head, repo, gh }) {
  const n = Number(number);
  const no = (why) => ({ merged: false, text: "[NOT MERGED] #" + number + ": " + why });
  const short = (sha) => sha.slice(0, SHORT);
  if (!Number.isSafeInteger(n) || n <= 0) return no("bad PR number");
  if (head !== undefined && !/^[0-9a-f]{40}$/i.test(head)) return no("send the full head, 40 hex characters");

  let pr;
  let found;
  try {
    pr = read(gh, n, repo);
    found = problems(pr);
  } catch (e) {
    return no("could not read the PR, so nothing was done. " + reason(e));
  }

  if (head === undefined) {
    const lines = ["#" + n, "head " + pr.headRefOid];
    lines.push(
      found.length
        ? "Cannot be merged now: " + found.join("; ")
        : "Checks passed. To merge exactly this version:\n/approve " + n + " " + pr.headRefOid,
    );
    return { merged: false, text: lines.join("\n") };
  }
  if (pr.headRefOid !== head.toLowerCase()) {
    return no("the head changed. You sent " + head + ", it is now " + pr.headRefOid + ". Send /approve " + n + " to look again.");
  }
  if (found.length) return no(found.join("; "));

  try {
    // GitHub refuses the merge if the head moved after the read above.
    gh(["pr", "merge", String(n), "--repo", repo, "--squash", "--delete-branch", "--match-head-commit", pr.headRefOid]);
  } catch (e) {
    // A timeout, or a failed branch delete, can come after the merge: look again.
    let state = "";
    try {
      state = read(gh, n, repo).state;
    } catch {
      // Left unknown; the reply says so.
    }
    if (state === "MERGED") {
      const text = "[MERGED] #" + n + " at " + short(pr.headRefOid) + ", but gh reported an error: " + reason(e);
      return { merged: true, text };
    }
    const seen = state ? "the PR read " + state + " just after" : "the PR could not be read after";
    const text = "[UNKNOWN] #" + n + ": gh reported an error and " + seen + ". Check it before trying again. " + reason(e);
    return { merged: false, unsure: true, text };
  }
  return { merged: true, text: "[MERGED] #" + n + " at " + short(pr.headRefOid) + " squashed, branch deleted." };
}

/**
 * One chat message. null when it is not an /approve command. sentAt is the
 * message's time and now the clock, both in seconds. The caller checks the owner.
 */
export function approveCommand({ text, sentAt, now, repo, gh }) {
  if (!/^\/approve(?![\w-])/i.test(text)) return null;
  const m = text.match(/^\/approve\s+(\d+)(?:\s+(\S+))?\s*$/i);
  if (!m) return { merged: false, text: "[NOT MERGED] send /approve <pr> to look, then /approve <pr> <head> to merge." };
  const [, number, head] = m;
  if (!(now - sentAt <= MAX_AGE_SECONDS)) {
    const text = "[NOT MERGED] #" + number + ": that message is more than 10 minutes old. Send it again.";
    return { merged: false, number, head, text };
  }
  return { ...approve({ number, head, repo, gh }), number, head };
}
