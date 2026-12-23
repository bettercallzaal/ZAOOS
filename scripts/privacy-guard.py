#!/usr/bin/env python3
"""privacy-guard.py - stop a pull request that would publish someone's private words.

ORD-2540 (Zaal, 2026-12-23): call transcripts and private messages had reached
public repos. scripts/git-pii-scan.py runs only in a local commit hook, so a bot
or a machine without the hook was never checked, and it looks for contact
details, not transcripts. This runs on GitHub, for every PR.

    privacy-guard.py --base <sha> --head <sha> [--event-file <GitHub event>]

WHAT STOPS A PR, on the lines and files it adds (base...head, three dots):
  transcript      a caption file, a text file named as a transcript, or a file
                  whose lines read as people taking turns to speak
  recording       an audio or video file, or a link to a call recording
  private-email   the header block of an email, or an "On ... wrote:" reply
  private-quote   a quotation the same line says came from a call, email or DM
  email, phone, address   from git-pii-scan.py, with its allowlists
  unreadable      a document, archive or database this cannot read
The PR title, body, commit messages and file names are checked the same way.

A WRITTEN YES is a line in .github/privacy-yes.tsv, tab separated:
    <exact path>  <kind>  <https link to the yes>  <YYYY-MM-DD>
It is read from the BASE commit, so a PR cannot approve itself: the yes is
merged first. Being told that a call is recorded is not a yes to publishing.
Shows that were live to the public get a line too, linking to the show.

IT NEVER PRINTS WHAT IT FOUND. Its log is public. It prints path, line, kind, and
hides the path when the file name itself is private. The title and body are read
from the event file, because Actions prints a step's env values in that log.

EXIT 0 nothing found, 1 found something, 2 could not check. 2 fails the PR too.
Not covered: words inside images, text reworded so it no longer reads as a
quote, issues and comments, and anything already published. It catches the common shapes
of a copied conversation, not every one, so it does not replace reading a file.
"""
from __future__ import annotations

import argparse
import html
import importlib.util
import json
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

YES_FILE = ".github/privacy-yes.tsv"
KINDS = {
    "transcript", "recording", "private-email", "private-quote",
    "email", "phone", "address", "unreadable",
}

_spec = importlib.util.spec_from_file_location(
    "git_pii_scan", Path(__file__).with_name("git-pii-scan.py")
)
pii = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pii)

# Everything that is not code is read as prose, so an unusual ending does not skip a check.
CODE = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".py", ".sh", ".bash", ".zsh", ".ps1", ".sql",
        ".css", ".scss", ".less", ".go", ".rs", ".java", ".kt", ".swift", ".c", ".h", ".cc", ".cpp", ".hpp", ".cs",
        ".sol", ".rb", ".php", ".lua", ".vue", ".svelte", ".toml", ".ini", ".plist"}
KEYED = {".json", ".jsonl", ".yaml", ".yml"}
CAPTIONS = {".vtt", ".srt", ".sbv"}
MEDIA = {".mp3", ".m4a", ".wav", ".ogg", ".oga", ".opus", ".flac", ".aac", ".mp4", ".mov", ".webm", ".mkv", ".m4v"}
OPAQUE = {".pdf", ".doc", ".docx", ".odt", ".rtf", ".pages", ".xls", ".xlsx", ".ods", ".ppt", ".pptx",
          ".key", ".zip", ".gz", ".tgz", ".tar", ".7z", ".rar", ".db", ".sqlite", ".sqlite3",
          ".mbox", ".eml", ".msg", ".pst"}
# Binary types that are pictures, fonts or build output. Everything else binary is unreadable.
HARMLESS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".ico", ".svg", ".bmp", ".heic",
            ".woff", ".woff2", ".ttf", ".otf", ".eot", ".wasm", ".glb"}
LOCKFILES = {"package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "Cargo.lock", "poetry.lock", "uv.lock"}
NOREPLY = "@users.noreply.github.com"

# Ten digits in a row are usually a comment or run id: 11 of the last 200 commit messages on main
# had one and none was a phone number. They count only next to a word that says phone.
PHONE_WORD = re.compile(r"\b(?:phone|mobile|cell|tel|text|call|whatsapp|signal|sms)\b", re.I)
TRAILER = re.compile(r"^[A-Z][A-Za-z]+(?:-[A-Za-z]+)+: ")
RECORDING_LINK = re.compile(
    r"https?://(?:[\w-]+\.)*(?:fathom\.video/(?:share|calls)|otter\.ai/(?:u|s)/|fireflies\.ai/view|"
    r"read\.ai/analytics|granola\.ai/|zoom\.us/rec/)", re.I)
CLOCK = r"\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?(?:\s?[AaPp]\.?[Mm]\b\.?)?"
MONTH = r"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]{0,6}\.?"
DAY = (rf"(?:\d{{1,4}}[./-]\d{{1,2}}[./-]\d{{1,4}}|[Tt]oday|[Yy]esterday|{MONTH} \d{{1,2}}(?:st|nd|rd|th)?(?:,? \d{{4}})?|"
       rf"\d{{1,2}} {MONTH}(?:,? \d{{4}})?)(?:,? at)?")
NAME = r"[^\W\d_][\w.'-]*(?: [\w.'-]+){0,2}"
TIMED = re.compile(r"^\W{0,4}(\d{1,2}(?::\d{2}){1,2})(?:[.,]\d+)?\b\W{0,4}\s*(?=\S)")
CAPTION_TIME = re.compile(r"^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{3}\s*-->\s*(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{3}")
# "Name: words", with a time before it or a time or a role after it. named() then checks the capitals, in any alphabet.
TURN = re.compile(rf"^\W{{0,4}}(?:{CLOCK}\W{{1,5}})?({NAME})(?:\W{{0,3}}[(\[][^()\[\]]{{1,40}}[)\]])?"
                  r"\W{0,3}(?:\(?\[?\d{1,2}:\d{2}(?::\d{2})?\)?\]?)?\W{0,3}:\W{0,3}\s+\S.{14,}")
# A name alone on a line, as a heading, in bold or with a colon. It counts only with words, not a list or table, below it.
NAME_ALONE = re.compile(rf"^\s*(?:#{{1,6}}\s+\W{{0,3}}|(?:\*\*|__)|(?=[^:]{{1,60}}:\s*$))({NAME})\W{{0,4}}$")
NOT_SPEECH = re.compile(r"^\s*(?:[-*+|#<`]\s|\||#|```|\d+[.)]\s|---|!?\[)")
PARTICLES = {"de", "da", "di", "del", "della", "la", "le", "van", "von", "der", "den", "bin", "al", "el"}
LINE_END = re.compile(r"<br\s*/?>|</(?:p|div|li|tr|h[1-6])>", re.I)
TAG = re.compile(r"</?[a-zA-Z][^<>]{0,200}>")
# "robin: words". Lower case is also how settings are written, so it needs four words or more.
LOW_TURN = re.compile(r"^(?:\*\*)?([a-z][\w.'-]*(?: [a-z][\w.'-]*)?)(?:\*\*)?:(?:\*\*)?\s+(?:\S+\s+){3,}\S")
# A chat export: day, time, name, words on one line.
CHAT = re.compile(rf"^\W{{0,4}}{DAY},?\s+{CLOCK}\W{{1,5}}({NAME}):\s+\S")
# A name and a time alone on a line, with the words below it.
NAME_THEN_TIME = re.compile(rf"^\W{{0,4}}({NAME})[\s,*|\u2013\u2014-]{{1,6}}[\[(]?(?:{DAY},?\s+)?{CLOCK}[\])]?\W{{0,3}}$")
TIME_THEN_NAME = re.compile(rf"^\W{{0,4}}(?:{DAY},?\s+)?{CLOCK}[\])]?\W{{1,5}}({NAME})\W{{0,3}}$")
# "[Speaker 1] words" or "Speaker 2: words", what a transcriber writes before anyone adds names.
SPEAKER_TAG = re.compile(r"^\W{0,4}(?:speaker|participant|unknown speaker)[ _-]?[\dA-Z]{0,2}\b\W{1,5}\S", re.I)
# Speech with no names at all still has filler words. Measured on ZAOOS main, 23 Dec 2026: every file
# with 8 or more in 1,000 words was a transcript, and the highest other note had 7.7.
FILLER = re.compile(r"\b(?:yeah|yep|um+|uh+|uh-huh|mm-?hmm|mhm|you know|i mean|gonna|wanna|kinda|gotta)\b", re.I)
# Labels that take turns in ordinary notes. They are not people.
LABELS = {"question", "answer", "q", "a", "before", "after", "problem", "fix", "claim", "evidence", "source", "status",
          "input", "output", "expected", "actual", "good", "bad", "do", "don't", "pro", "con", "pros", "cons", "why",
          "added", "changed", "fixed", "removed", "deprecated", "security", "summary", "context", "decision", "next steps",
          "how", "what", "who", "when", "where", "title", "name", "description", "note", "result", "check"}
NUMBERED = re.compile(r"(?:phase|week|day|step|gap|part|option|tier|section|version) \d+$", re.I)
JSON_SPEAKER = re.compile(r"""["'](?:speaker|speaker_?name|speaker_?label|display_?name|author|sender|from)["']\s*:\s*(?:\{[^{}]{0,80}?)?["']([^"']{1,60})["']""", re.I)
JSON_WORDS = re.compile(r"""["'](?:text|words|content|message|transcript|sentence)["']\s*:\s*["'][^"']{8,}""", re.I)
REPLY = re.compile(r"^\W*On .{6,120} wrote:\s*$")
HEADER = re.compile(r"^\W{0,4}(From|To|Cc|Subject|Sent|Date)\W{0,3}:\W{0,3}\s*\S", re.I)
SAID_PRIVATELY = re.compile(
    r"\b(?:by e-?mail|(?:in|via) (?:an? |his |her |their )?(?:e-?mail|DM|text message)|e-?mailed|e-?mail(?:s)? (?:from|says|said)|"
    r"DM(?:'?e?d|s)? (?:from|me|us|says|said)|on (?:the|our|a) (?:phone |private )?call|private(?:ly)? (?:call|message|chat|said|told)|"
    r"voice (?:memo|note) from)\b", re.I)
QUOTATION = re.compile(r"[\"\u201c]([^\"\u201c\u201d]{25,})[\"\u201d]")


# The web address, id or hash goes first, then the rest of the line is read for numbers.
NOT_A_NUMBER = re.compile(rf"https?://\S+|www\.\S+|{pii.UUID_RE.pattern}|{pii.HEX_RE.pattern}", re.I)
PHONE_LINK = re.compile(r"(?:wa\.me/|whatsapp\.com/send/?\?(?:\S*&)?phone=)\+?\d{7,}", re.I)
UK_PHONE = re.compile(r"\+\d{1,3}\s?\(0\)\s?(?:\d[\s-]?){8,10}(?!\d)|"
                      r"(?<![\d.+-])\(?0(?:20|1\d{2,3}|7\d{3}|[38]\d{2})\)?[\s-]\d{3,4}[\s-]?\d{3,4}(?![\d-])")
UK_BARE = re.compile(r"(?<!\d)0[1-37]\d{8,9}(?!\d)")
# Addresses that no person reads. Dependabot signs its commits with the GitHub one.
NOBODY = re.compile(r"(?:no-?reply|do-?not-?reply)@[a-z0-9.-]+|support@github\.com", re.I)


class CannotCheck(RuntimeError):
    """Something could not be read, so nothing may be called clean."""


def git(*args: str) -> bytes:
    out = subprocess.run(["git", *args], capture_output=True, check=False)
    if out.returncode != 0:
        # git's own message can carry a path but never file content.
        raise CannotCheck(f"git {args[0]} failed with exit {out.returncode}")
    return out.stdout


def text_of(raw: bytes) -> str:
    return raw.decode("utf-8", "replace")


def added_files(base: str, head: str) -> dict[str, bool]:
    """{path: is_binary} for each file with added content."""
    files: dict[str, bool] = {}
    raw = git("diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", f"{base}...{head}")
    for item in raw.split(b"\0"):
        if not item:
            continue
        parts = item.split(b"\t", 2)
        if len(parts) != 3:
            raise CannotCheck("the list of changed files is not in the expected form")
        added, _, path = parts
        if added != b"0":
            files[text_of(path)] = added == b"-"
    return files


def added_lines(base: str, head: str, path: str) -> list[tuple[int, str]]:
    # A .gitattributes in the PR cannot hide a file: git then calls it binary, and that is stopped.
    raw = git("diff", "--unified=0", "--no-color", "--no-renames", "--no-ext-diff",
              "--no-textconv", f"{base}...{head}", "--", f":(literal,top){path}")
    rows, number, inside = [], 0, False
    for line in text_of(raw).split("\n"):
        hunk = re.match(r"@@ -\S+ \+(\d+)", line)
        if hunk:
            number, inside = int(hunk.group(1)), True
        elif inside and line.startswith("+"):
            rows.append((number, line[1:].rstrip("\r")))
            number += 1
    return rows


def timed_like_a_recording(times: list[str]) -> bool:
    """A schedule runs on round clock times. A recording starts at zero or lands on any second."""
    if len(times) < 20:
        return False
    round_ones = sum(time.count(":") == 1 and int(time[-2:]) % 5 == 0 for time in times)
    return round_ones < len(times) * 0.8 or not times[0].replace(":", "").strip("0")


def named(match: re.Match | None) -> re.Match | None:
    """The match, if its name is written like a name: each word starts with a letter that is not lower case."""
    if match and all(not word[0].islower() or word in PARTICLES for word in match.group(1).split()):
        return match
    return None


def without_tags(rows: list[tuple[int, str]]) -> list[tuple[int, str]]:
    """The words a reader sees when the line is a web page."""
    return [(n, html.unescape(TAG.sub("", part)) if "<" in line or "&" in line else part)
            for n, line in rows for part in (LINE_END.split(line) if "<" in line else [line])]


def conversation_line(rows: list[tuple[int, str]], keyed: bool = False, code: bool = False) -> int | None:
    """First line of a conversation, or None."""
    if not code:
        rows = without_tags(rows)
    captions = [n for n, line in rows if CAPTION_TIME.match(line)]
    if len(captions) >= 2:
        return captions[0]
    spoken = [(n, name.lower()) for n, line in rows for name in JSON_SPEAKER.findall(line)]
    if len(spoken) >= 6 and sum(len(JSON_WORDS.findall(line)) for _, line in rows) >= 6:
        if len({name for _, name in spoken}) <= len(spoken) / 2:
            return spoken[0][0]
    tagged = [n for n, line in rows if SPEAKER_TAG.match(line)]
    if len(tagged) >= 4 and not code:
        return tagged[0]
    fillers = [n for n, line in rows for _ in FILLER.findall(line)]
    if len(fillers) >= 12 and not code:
        if len(fillers) * 1000 >= 8 * sum(len(re.findall(r"\w+", line)) for _, line in rows):
            return fillers[0]
    turns = []
    filled = [(n, line) for n, line in rows if line.strip()]
    for i, (n, line) in enumerate(filled):
        if TRAILER.match(line):
            continue
        m = CHAT.match(line) or named(TURN.match(line))
        if not m and not (keyed or code):
            m = LOW_TURN.match(line)
        if not m and i + 1 < len(filled):
            m = NAME_THEN_TIME.match(line) or TIME_THEN_NAME.match(line)
            below = filled[i + 1][1]
            if not m and not (keyed or code) and len(below.strip()) >= 15 and not NOT_SPEECH.match(below):
                m = named(NAME_ALONE.match(line))
        if m and m.group(1).lower() not in LABELS and not NUMBERED.match(m.group(1)):
            turns.append((n, m.group(1).lower()))
    names = Counter(name for _, name in turns)
    regular = {name for name, count in names.items() if count >= 3}
    if len(regular) >= 2:
        # Labels such as "Source:" repeat too. In talk, the speaker changes back and forth.
        order = [name for _, name in turns if name in regular]
        changes = sum(a != b for a, b in zip(order, order[1:]))
        gaps = [b - a for (a, _), (b, _) in zip(turns, turns[1:])]
        close = sum(gap <= 4 for gap in gaps)
        if len(order) >= 8 and changes >= 5 and close >= len(gaps) * 0.6:
            return turns[0][0]
    timed = [(n, m.group(1)) for n, line in rows if (m := TIMED.match(line))]
    if not code and timed_like_a_recording([time for _, time in timed]):
        return timed[0][0]
    return None


def is_phone(kind: str, match: str, line: str) -> bool:
    digits = re.sub(r"\D", "", match)
    if kind == "us_phone":
        return bool(re.search(r"\D", match.strip()) or PHONE_WORD.search(line))
    # A plus sign and a round million is a count. A number that can be called has 8 to 15 digits, 11 when it starts with 1.
    return 8 <= len(digits) <= 15 and len(set(digits)) >= 3 and (digits[0] != "1" or len(digits) == 11)


def contact_details(line: str) -> set[str]:
    kinds = {"email" for a in pii.email_hits(line) if not a.lower().endswith(NOREPLY) and not NOBODY.fullmatch(a)}
    rest = NOT_A_NUMBER.sub(" ", line)
    for kind, _, match, _ in pii.scan([("", rest)]):
        if kind in ("us_phone", "intl_phone") and is_phone(kind, match, rest):
            kinds.add("phone")
        elif kind == "street_address":
            kinds.add("address")
    if PHONE_LINK.search(line) or UK_PHONE.search(rest) or (UK_BARE.search(rest) and PHONE_WORD.search(rest)):
        kinds.add("phone")
    return kinds


def check_name(path: str) -> set[str]:
    """Contact details in a file name. A known ending goes first, so an image called logo at 2x is not an address."""
    suffix = Path(path).suffix
    known = CODE | KEYED | CAPTIONS | MEDIA | OPAQUE | HARMLESS | {".md", ".mdx", ".txt", ".csv", ".tsv", ".html", ".log", ".patch"}
    name = path[: -len(suffix)] if suffix.lower() in known else path
    return {kind for part in name.split("/") for kind in contact_details(part)} & {"email", "phone"}


def check_lines(rows: list[tuple[int, str]], prose: bool, keyed: bool = False) -> list[tuple[int, str]]:
    found: list[tuple[int, str]] = []
    headers: list[tuple[int, str]] = []
    for n, line in rows:
        found += [(n, kind) for kind in contact_details(line)]
        if RECORDING_LINK.search(line):
            found.append((n, "recording"))
        if not prose:
            continue
        if REPLY.match(line):
            found.append((n, "private-email"))
        if (m := HEADER.match(line)):
            headers = [h for h in headers if n - h[0] <= 6] + [(n, m.group(1).lower())]
            seen = {h[1] for h in headers}
            if "from" in seen and "subject" in seen:
                found.append((headers[0][0], "private-email"))
                headers = []
        if SAID_PRIVATELY.search(line) and QUOTATION.search(line, SAID_PRIVATELY.search(line).start()):
            found.append((n, "private-quote"))
    if (start := conversation_line(rows, keyed, code=not prose)) is not None:
        found.append((start, "transcript"))
    return found


def check_file(path: str, binary: bool, rows: list[tuple[int, str]]) -> list[tuple[int, str]]:
    p = Path(path)
    suffix = p.suffix.lower()
    if suffix in MEDIA:
        return [(0, "recording")]
    if suffix in OPAQUE:
        return [(0, "unreadable")]
    if binary:
        return [] if suffix in HARMLESS else [(0, "unreadable")]
    if p.name in LOCKFILES:
        return []
    prose = suffix not in CODE
    found = check_lines(rows, prose, keyed=suffix in KEYED)
    named = prose and re.search(r"transcript(?!ion)|(?:^|[/_-])captions?(?:[/_.-]|$)", path, re.I)
    if suffix in CAPTIONS or named:
        found.append((0, "transcript"))
    return found


def written_yes(base: str) -> set[tuple[str, str]]:
    if not git("ls-tree", "--name-only", base, "--", YES_FILE).strip():
        return set()
    allowed = set()
    for number, line in enumerate(text_of(git("show", f"{base}:{YES_FILE}")).splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        cells = [c.strip() for c in line.split("\t")]
        if (len(cells) != 4 or not cells[0] or cells[1] not in KINDS
                or not re.match(r"https://\S+\.\S+$", cells[2])
                or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cells[3])):
            raise CannotCheck(f"{YES_FILE} line {number} is not: path, kind, https link, date")
        allowed.add((cells[0], cells[1]))
    return allowed


def run(base: str, head: str, event_file: str | None) -> list[tuple[str, int, str]]:
    allowed = written_yes(base)
    found: list[tuple[str, int, str]] = []
    files = added_files(base, head)
    for path, binary in files.items():
        rows = [] if binary else added_lines(base, head, path)
        if not binary and not rows:
            raise CannotCheck("a changed file gave no lines to read")
        in_name = check_name(path)
        shown = "(a file whose name is private)" if in_name else path
        kinds = [(0, kind) for kind in sorted(in_name)] + check_file(path, binary, rows)
        found += [(shown, n, kind) for n, kind in kinds if (path, kind) not in allowed]
    texts = {"(commit messages)": text_of(git("log", "--format=%B", f"{base}..{head}"))}
    if event_file:
        try:
            pr = json.loads(Path(event_file).read_text(encoding="utf-8"))["pull_request"]
            texts["(PR title and description)"] = f"{pr['title']}\n\n{pr['body'] or ''}"
        except (OSError, ValueError, KeyError, TypeError) as err:
            raise CannotCheck("the PR title and description could not be read") from err
    for name, text in texts.items():
        found += [(name, n, kind) for n, kind in check_lines(list(enumerate(text.splitlines(), 1)), prose=True)]
    print(f"privacy-guard: read {len(files)} changed files, the commit messages"
          f"{' and the PR text' if event_file else ''}")
    return sorted(set(found))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("--head", required=True)
    parser.add_argument("--event-file")
    args = parser.parse_args(argv)
    try:
        found = run(args.base, args.head, args.event_file)
    except CannotCheck as err:
        print(f"privacy-guard: COULD NOT CHECK, so this fails: {err}")
        return 2
    except Exception as err:  # the message could hold private text, so only its type is shown
        print(f"privacy-guard: COULD NOT CHECK, so this fails: {type(err).__name__}")
        return 2
    if not found:
        print("privacy-guard: nothing private found")
        return 0
    print("privacy-guard: STOPPED. These would publish private material (the text is not shown here):")
    for path, number, kind in found:
        print(f"  {path!r}{f' line {number}' if number else ''}: {kind}")
    print("Move it to a private repo. If the person said yes in writing, or the show was live to the\n"
          f"public, merge a line in {YES_FILE} first: path, kind, link to the yes, date (tabs between).")
    return 1


if __name__ == "__main__":
    sys.exit(main())
