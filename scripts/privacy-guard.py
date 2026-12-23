#!/usr/bin/env python3
"""privacy-guard.py - stop a pull request that would publish someone's private words.

ORD-2540 (Zaal, 2026-12-23): call transcripts and private messages had reached
public repos. scripts/git-pii-scan.py runs only in a local commit hook, so a bot
or a machine without the hook was never checked, and it looks for contact
details, not transcripts. This runs on GitHub, for every PR.

    privacy-guard.py --base <sha> --head <sha> [--text-file <title and body>]

WHAT STOPS A PR, on the lines and files it adds (base...head, three dots):
  transcript      a caption file, a text file named as a transcript, or a file
                  whose lines read as people taking turns to speak
  recording       an audio or video file, or a link to a call recording
  private-email   the header block of an email, or an "On ... wrote:" reply
  private-quote   a quotation the same line says came from a call, email or DM
  email, phone, address   from git-pii-scan.py, with its allowlists
  unreadable      a document, archive or database this cannot read
The PR title, body and commit messages are checked the same way.

A WRITTEN YES is a line in .github/privacy-yes.tsv, tab separated:
    <exact path>  <kind>  <https link to the yes>  <YYYY-MM-DD>
It is read from the BASE commit, so a PR cannot approve itself: the yes is
merged first. Being told that a call is recorded is not a yes to publishing.
Shows that were live to the public get a line too, linking to the show.

IT NEVER PRINTS WHAT IT FOUND. Its log is public. It prints path, line, kind.

EXIT 0 nothing found, 1 found something, 2 could not check. 2 fails the PR too.
Not covered: words inside images, text reworded so it no longer reads as a
quote, issues and comments, and anything already published.
"""
from __future__ import annotations

import argparse
import importlib.util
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

PROSE = {".md", ".mdx", ".txt", ".json", ".jsonl", ".csv", ".tsv", ".html", ".yaml", ".yml", ""}
CAPTIONS = {".vtt", ".srt", ".sbv"}
MEDIA = {".mp3", ".m4a", ".wav", ".ogg", ".oga", ".opus", ".flac", ".aac", ".mp4", ".mov", ".webm", ".mkv", ".m4v"}
OPAQUE = {".pdf", ".doc", ".docx", ".odt", ".rtf", ".pages", ".xls", ".xlsx", ".ods", ".ppt", ".pptx",
          ".key", ".zip", ".gz", ".tgz", ".tar", ".7z", ".rar", ".db", ".sqlite", ".sqlite3",
          ".mbox", ".eml", ".msg", ".pst"}
# Binary types that are pictures, fonts or build output. Everything else binary is unreadable.
HARMLESS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".ico", ".svg", ".bmp", ".heic",
            ".woff", ".woff2", ".ttf", ".otf", ".eot", ".wasm", ".glb"}
LOCKFILES = {"package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "Cargo.lock", "poetry.lock", "uv.lock"}
NOT_PEOPLE = {"git@github.com"}
NOREPLY = "@users.noreply.github.com"

# Ten digits in a row are usually a comment or run id: 11 of the last 200 commit messages on main
# had one and none was a phone number. They count only next to a word that says phone.
PHONE_WORD = re.compile(r"\b(?:phone|mobile|cell|tel|text|call|whatsapp|signal|sms)\b", re.I)
TRAILER = re.compile(r"^[A-Z][A-Za-z]+(?:-[A-Za-z]+)+: ")
RECORDING_LINK = re.compile(
    r"https?://(?:[\w-]+\.)*(?:fathom\.video/(?:share|calls)|otter\.ai/(?:u|s)/|fireflies\.ai/view|"
    r"read\.ai/analytics|granola\.ai/|zoom\.us/rec/)", re.I)
TIMED = re.compile(r"^\W{0,4}\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?\b\W{0,4}\s*(?=\S)")
TURN = re.compile(r"^\W{0,4}([A-Z][\w.'-]*(?: [A-Z0-9][\w.'-]*){0,2})\W{0,3}(?:\(?\[?\d{1,2}:\d{2}(?::\d{2})?\)?\]?)?\W{0,3}:\W{0,3}\s+\S.{14,}")
REPLY = re.compile(r"^\W*On .{6,120} wrote:\s*$")
HEADER = re.compile(r"^\W{0,4}(From|To|Cc|Subject|Sent|Date)\W{0,3}:\W{0,3}\s*\S", re.I)
SAID_PRIVATELY = re.compile(
    r"\b(?:by e-?mail|(?:in|via) (?:an? |his |her |their )?(?:e-?mail|DM|text message)|e-?mailed|e-?mail(?:s)? (?:from|says|said)|"
    r"DM(?:'?e?d|s)? (?:from|me|us|says|said)|on (?:the|our|a) (?:phone |private )?call|private(?:ly)? (?:call|message|chat|said|told)|"
    r"voice (?:memo|note) from)\b", re.I)
QUOTATION = re.compile(r"[\"\u201c]([^\"\u201c\u201d]{25,})[\"\u201d]")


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
    # --text: a .gitattributes in the PR must not be able to hide a file.
    raw = git("diff", "--text", "--unified=0", "--no-color", "--no-renames", "--no-ext-diff",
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


def conversation_line(rows: list[tuple[int, str]]) -> int | None:
    """First line of a conversation, or None."""
    timed = [n for n, line in rows if TIMED.match(line)]
    turns = [(n, m.group(1)) for n, line in rows if not TRAILER.match(line) and (m := TURN.match(line))]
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
    if len(timed) >= 20:
        return timed[0]
    return None


def check_lines(rows: list[tuple[int, str]], prose: bool) -> list[tuple[int, str]]:
    found: list[tuple[int, str]] = []
    headers: list[tuple[int, str]] = []
    for n, line in rows:
        for kind, _, match, _ in pii.scan([("", line)]):
            low = match.lower()
            if kind == "email" and not (low in NOT_PEOPLE or low.endswith(NOREPLY)):
                found.append((n, "email"))
            elif kind == "intl_phone" or (kind == "us_phone" and (re.search(r"\D", match.strip()) or PHONE_WORD.search(line))):
                found.append((n, "phone"))
            elif kind == "street_address":
                found.append((n, "address"))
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
    if prose and (start := conversation_line(rows)) is not None:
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
    found = check_lines(rows, prose=suffix in PROSE or suffix in CAPTIONS)
    named = suffix in PROSE and re.search(r"transcript(?!ion)|(?:^|[/_-])captions?(?:[/_.-]|$)", path, re.I)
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


def run(base: str, head: str, text_file: str | None) -> list[tuple[str, int, str]]:
    allowed = written_yes(base)
    found: list[tuple[str, int, str]] = []
    files = added_files(base, head)
    for path, binary in files.items():
        rows = [] if binary else added_lines(base, head, path)
        if not binary and not rows:
            raise CannotCheck("a changed file gave no lines to read")
        found += [(path, n, kind) for n, kind in check_file(path, binary, rows) if (path, kind) not in allowed]
    texts = {"(commit messages)": text_of(git("log", "--format=%B", f"{base}..{head}"))}
    if text_file:
        try:
            texts["(PR title and description)"] = Path(text_file).read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as err:
            raise CannotCheck("the PR title and description could not be read") from err
    for name, text in texts.items():
        found += [(name, n, kind) for n, kind in check_lines(list(enumerate(text.splitlines(), 1)), prose=True)]
    print(f"privacy-guard: read {len(files)} changed files, the commit messages"
          f"{' and the PR text' if text_file else ''}")
    return sorted(set(found))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("--head", required=True)
    parser.add_argument("--text-file")
    args = parser.parse_args(argv)
    try:
        found = run(args.base, args.head, args.text_file)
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
