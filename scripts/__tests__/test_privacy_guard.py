"""Tests for privacy-guard.py. Run: python3 scripts/__tests__/test_privacy_guard.py

Every case builds a small git repo and runs the real command, because the exit
code is what stops a PR. All names, numbers and addresses here are made up, and
the ones a scanner would stop are put together while the test runs.
"""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

GUARD = Path(__file__).resolve().parents[1] / "privacy-guard.py"
MAIL = "sam.rivers" + "@" + "mailbox-place.net"
PHONE = "(415) 555" + "-0142"
TALK = "\n".join(
    f"{who}: {words}"
    for who, words in [
        ("Robin", "So how did the first week of rehearsal go for you"),
        ("Casey", "It was long, but the second set came together well"),
    ] * 5
)
YES = ".github/privacy-yes.tsv"


class Repo:
    def __init__(self, root):
        self.root = Path(root)
        self.git("init", "-q", "-b", "main")
        self.base = self.commit({"README.md": "hello\n"})

    def git(self, *args):
        ids = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.hooksPath=/dev/null",
               "-c", "commit.gpgsign=false"]
        return subprocess.run(["git", *ids, *args], cwd=self.root, capture_output=True, text=True, check=True).stdout.strip()

    def commit(self, files, message="change"):
        for name, content in files.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content if isinstance(content, bytes) else content.encode())
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", message)
        return self.git("rev-parse", "HEAD")

    def guard(self, base=None, head="HEAD", text=None):
        cmd = [sys.executable, str(GUARD), "--base", base or self.base, "--head", head]
        if text is not None:
            file = self.root.parent / "pr-text"
            file.write_text(text)
            cmd += ["--text-file", str(file)]
        out = subprocess.run(cmd, cwd=self.root, capture_output=True, text=True)
        return out.returncode, out.stdout + out.stderr


class GuardTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name) / "repo"
        root.mkdir()
        self.repo = Repo(root)

    def stops(self, files, kind):
        self.repo.commit(files)
        code, out = self.repo.guard()
        self.assertEqual(code, 1, out)
        self.assertIn(f": {kind}", out)
        return out

    def passes(self, files):
        self.repo.commit(files)
        code, out = self.repo.guard()
        self.assertEqual(code, 0, out)

    def test_ordinary_work_passes(self):
        self.passes({
            "docs/plan.md": "# Plan\n\nStatus: open and waiting on the venue\nOwner: the web lane has this one\n"
                            "Doors 7:30 PM, show at 8:00.\nCo-Authored-By: Bot <noreply@anthropic.com>\n",
            "src/a.ts": "export const id = 1786325436;\n",
            "logo.png": b"\x89PNG\x00\x01",
        })

    def test_conversation_is_stopped_whatever_the_file_is_called(self):
        self.stops({"research/notes.md": TALK}, "transcript")

    def test_bold_names_and_times_are_a_conversation(self):
        talk = "\n".join(f"**{line.split(':')[0]}** (00:0{i % 10}):{line.split(':')[1]}" for i, line in enumerate(TALK.split("\n")))
        self.stops({"research/notes.md": talk}, "transcript")

    def test_lines_that_start_with_a_time_are_a_transcript(self):
        self.stops({"a.md": "\n".join(f"[00:{i:02d}] and then we went on" for i in range(25))}, "transcript")

    def test_named_and_caption_files_are_stopped(self):
        self.stops({"x/call-transcript.md": "short\n"}, "transcript")
        self.stops({"x/talk.vtt": "WEBVTT\n"}, "transcript")

    def test_recordings_documents_and_unknown_binaries_are_stopped(self):
        out = self.stops({"a.m4a": b"\x00\x01", "b.pdf": b"%PDF\x00", "c.bin": b"\x00\x01"}, "recording")
        self.assertEqual(out.count(": unreadable"), 2, out)

    def test_recording_link_is_stopped(self):
        self.stops({"a.md": "Recording: https://fathom.video" + "/share/madeup\n"}, "recording")

    def test_email_header_and_reply_are_stopped(self):
        self.stops({"a.md": "From: Sam\nSubject: the invoice\n"}, "private-email")
        self.stops({"b.md": "On Tue, 3 Mar 2026 at 09:14 Sam Rivers wrote:\n"}, "private-email")

    def test_quote_from_a_private_message_is_stopped(self):
        self.stops({"a.md": 'Sam said by email "we cannot pay for the second night this year"\n'}, "private-quote")

    def test_contact_details_are_stopped_and_never_printed(self):
        out = self.stops({"a.md": f"Reach Sam at {MAIL} or {PHONE}\n"}, "email")
        self.assertIn(": phone", out)
        self.assertNotIn(MAIL, out)
        self.assertNotIn(PHONE[-4:], out)
        self.assertNotIn("Sam", out)

    def test_ids_are_not_phones_but_a_named_phone_is(self):
        self.passes({"a.md": "Review fix (comment 6785" + "838037), run 7084" + "439115\n"})
        self.stops({"b.md": "Cell 415555" + "0142\n"}, "phone")

    def test_pr_text_and_commit_messages_are_checked(self):
        self.repo.commit({"a.md": "fine\n"})
        self.assertEqual(self.repo.guard(text="A title\n\nAll good")[0], 0)
        code, out = self.repo.guard(text=f"A title\n\nAsk {MAIL}")
        self.assertEqual(code, 1, out)
        self.assertNotIn(MAIL, out)
        self.repo.commit({"b.md": "fine\n"}, message=f"ask {MAIL}")
        self.assertEqual(self.repo.guard()[0], 1)

    def test_only_added_lines_count(self):
        base = self.repo.commit({"a.md": f"{MAIL}\n"})
        self.repo.commit({"a.md": f"{MAIL}\nmore\n"})
        self.assertEqual(self.repo.guard(base=base)[0], 0)
        self.repo.commit({"a.md": "gone\n"})
        self.assertEqual(self.repo.guard(base=base)[0], 0)

    def test_gitattributes_cannot_hide_a_file(self):
        self.stops({".gitattributes": "*.md binary -diff\n", "a.md": f"{MAIL}\n"}, "unreadable")

    def test_a_yes_on_the_base_allows_that_file_and_kind_only(self):
        base = self.repo.commit({YES: "show/transcript.md\ttranscript\thttps://example.com/show\t2026-12-23\n"})
        self.repo.commit({"show/transcript.md": TALK})
        self.assertEqual(self.repo.guard(base=base)[0], 0)
        self.repo.commit({"show/transcript.md": TALK + f"\n{MAIL}\n"})
        self.assertEqual(self.repo.guard(base=base)[0], 1)
        self.repo.commit({"show/transcript.md": TALK, "show/other-transcript.md": TALK})
        self.assertEqual(self.repo.guard(base=base)[0], 1)

    def test_a_pr_cannot_approve_itself(self):
        self.stops({
            YES: "show/transcript.md\ttranscript\thttps://example.com/show\t2026-12-23\n",
            "show/transcript.md": TALK,
        }, "transcript")

    def test_what_cannot_be_checked_fails(self):
        self.repo.commit({"a.md": "fine\n"})
        self.assertEqual(self.repo.guard(base="0" * 40)[0], 2)
        self.assertEqual(self.repo.guard(head="nothing")[0], 2)
        base = self.repo.commit({YES: "show/transcript.md transcript\n"})
        self.repo.commit({"b.md": "fine\n"})
        self.assertEqual(self.repo.guard(base=base)[0], 2)


if __name__ == "__main__":
    unittest.main()
