"""Tests for privacy-guard.py. Run: python3 scripts/__tests__/test_privacy_guard.py

Every case builds a small git repo and runs the real command, because the exit
code is what stops a PR. All names, numbers and addresses here are made up, and
the ones a scanner would stop are put together while the test runs.
"""
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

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
WORDS = [line.split(": ")[1] for line in TALK.split("\n")]
WHO = [line.split(":")[0] for line in TALK.split("\n")]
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
            title, _, body = text.partition("\n\n")
            file.write_text(json.dumps({"pull_request": {"title": title, "body": body or None}}))
            cmd += ["--event-file", str(file)]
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

    def test_name_and_time_above_the_words_is_a_conversation(self):
        for i, style in enumerate(["{w} Vale  00:{i:02d}", "**{w}** 10:{i:02d} AM", "{w} \u2014 Today at 3:{i:02d} PM",
                                   "{w} Vale, [23.12.2026 14:{i:02d}]", "00:{i:02d} {w} Vale"]):
            talk = "\n".join(f"{style.format(w=w, i=n)}\n{words}\n" for n, (w, words) in enumerate(zip(WHO, WORDS)))
            with self.subTest(style=style):
                self.stops({f"notes{i}.md": talk}, "transcript")
                self.repo.base = self.repo.git("rev-parse", "HEAD")

    def test_other_ways_to_write_who_is_speaking_are_a_conversation(self):
        above = ["**{w}**", "### {w}", "{w}:", "**{w}:**", "{w}, [Dec 23, 2026 at 2:03:{i:02d} PM]:", "{w} 23 December 2026 14:{i:02d}"]
        before = ["{w} (Harbor Arts): ", "[00:{i:02d}] {w}: ", "[00:{i:02d}] **{w}** (host): ", "<b>{w}:</b> ", "<p><strong>{w}</strong>: "]
        for i, style in enumerate(above + before):
            join = "\n" if style in above else ""
            talk = "\n".join(style.format(w=w, i=n) + join + words for n, (w, words) in enumerate(zip(WHO, WORDS)))
            with self.subTest(style=style):
                self.stops({f"way{i}.md": talk}, "transcript")
                self.repo.base = self.repo.git("rev-parse", "HEAD")
        self.stops({"page.html": "<br>".join(f"<b>{w}:</b> {words}" for w, words in zip(WHO, WORDS))}, "transcript")

    def test_names_in_any_alphabet_are_a_conversation(self):
        for i, (one, two) in enumerate([("\u00c9lodie", "Casey"), ("\u00d8yvind", "\u0141ucja"), ("\u0410\u043d\u043d\u0430", "\u738b\u82b3"), ("Ana de Souza", "Casey")]):
            with self.subTest(one=one):
                self.stops({f"name{i}.md": TALK.replace("Robin", one).replace("Casey", two)}, "transcript")
                self.repo.base = self.repo.git("rev-parse", "HEAD")

    def test_repeated_headings_over_lists_are_not_a_conversation(self):
        self.passes({
            "CHANGELOG.md": "\n".join("### Added\nThe list page now loads faster\n### Fixed\nThe menu closes when it should" for _ in range(6)),
            "plan.md": "\n".join("### Week 1\nThe crew sets up the stage\n### Week 2\nThe crew runs the first show" for _ in range(6)),
            "team.md": "\n".join("### Robin\n- sets up the stage before noon\n### Casey\n- runs the sound desk all night" for _ in range(6)),
        })

    def test_chat_exports_are_a_conversation(self):
        for i, style in enumerate(["[23/12/2026, 14:{i:02d}:11] {w}: ok", "23/12/2026, 14:{i:02d} - {w} Vale: ok"]):
            with self.subTest(style=style):
                self.stops({f"chat{i}.txt": "\n".join(style.format(w=w, i=n) for n, w in enumerate(WHO))}, "transcript")
                self.repo.base = self.repo.git("rev-parse", "HEAD")

    def test_speaker_entries_in_one_line_of_json_are_a_conversation(self):
        for i, key in enumerate(["speaker", "display_name"]):
            row = [{key: w, "text": words} if i == 0 else {"speaker": {key: w}, "text": words} for w, words in zip(WHO, WORDS)]
            with self.subTest(key=key):
                self.stops({f"call{i}.json": json.dumps(row)}, "transcript")
                self.repo.base = self.repo.git("rev-parse", "HEAD")

    def test_lower_case_names_and_other_endings_are_a_conversation(self):
        self.stops({"notes.md": TALK.lower()}, "transcript")
        for ending in ("log", "rst", "org", "transcript", "ts"):
            self.repo.base = self.repo.git("rev-parse", "HEAD")
            with self.subTest(ending=ending):
                self.stops({f"src/talk.{ending}": TALK}, "transcript")

    def test_short_captions_in_a_text_file_are_a_transcript(self):
        self.stops({"a.txt": "1\n00:00:01,000 --> 00:00:03,000\nhello there\n\n2\n00:00:03,000 --> 00:00:05,000\nhi\n"}, "transcript")

    def test_speaker_tags_are_a_transcript(self):
        for i, style in enumerate(["[Speaker {n}] {w}", "SPEAKER_0{n}: {w}"]):
            with self.subTest(style=style):
                self.stops({f"tags{i}.md": "\n".join(style.format(n=n % 2 + 1, w=w) for n, w in enumerate(WORDS))}, "transcript")
                self.repo.base = self.repo.git("rev-parse", "HEAD")

    def test_speech_without_names_is_a_transcript(self):
        self.stops({"raw.md": "\n".join(["yeah so we went and", "you know the van was late", "and um the drums came"] * 8)}, "transcript")
        self.repo.base = self.repo.git("rev-parse", "HEAD")
        self.passes({"note.md": "Yeah, the van was late, you know.\n" + "The crew set the stage and tested each line twice.\n" * 40})

    def test_schedules_labels_and_settings_are_not_a_conversation(self):
        labels = "\n".join("Question: what does this page show today\nAnswer: it shows the list of open rows" for _ in range(6))
        self.passes({
            "schedule.md": "\n".join(f"{9 + i // 4}:{i % 4 * 15:02d} set {i} on the main stage" for i in range(30)),
            "faq.md": labels,
            "events.yaml": "\n".join("- title: a night of music and talk\n  place: the hall by the green river" for _ in range(8)),
            "src/data.ts": "\n".join('  { title: "a night of music", place: "the hall by the river" },' for _ in range(12)),
        })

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

    def test_phone_formats_are_stopped(self):
        hash_ = "0x" + "ab" * 20
        for i, line in enumerate([
            f"See https://example.com/a then ring {PHONE}", f"{hash_} and {PHONE}",
            "+44 (0)20 7946" + " 0958", "020 7946" + " 0958", "07700" + " 900123", "mobile 07700" + "900123",
            "https://wa.me/" + "447700900123", "+44 7700" + " 900123",
        ]):
            with self.subTest(line=i):
                self.stops({f"p{i}.md": line + "\n"}, "phone")
                self.repo.base = self.repo.git("rev-parse", "HEAD")

    def test_counts_and_addresses_nobody_reads_pass(self):
        at = "@"
        self.passes({"a.md": "\n".join([
            "Minted +" + "1000000 today", f"0x{'1234567890' * 4}", "run 0123" + "4567890",
            f"noreply{at}github.com", f"noreply{at}openai.com", f"no-reply{at}vercel.com",
            f"Signed-off-by: dependabot[bot] <support{at}github.com>", "https://example.com/i/4155550142",
        ]) + "\n"})

    def test_a_private_file_name_is_stopped_and_not_printed(self):
        for name in (f"notes/{MAIL}.md", f"notes/{MAIL}", "notes/415-555" + "-0142.md"):
            with self.subTest():
                out = self.stops({name: f"{PHONE}\n"}, "phone")
                self.assertNotIn("notes/", out)
                self.assertNotIn(MAIL, out)
                self.repo.base = self.repo.git("rev-parse", "HEAD")
        self.passes({"img/logo" + "@2x.png": b"\x89PNG\x00", "patches/tool" + "@1.2.3.patch": "x\n"})

    def test_a_file_with_no_lines_to_read_fails(self):
        spec = importlib.util.spec_from_file_location("guard", GUARD)
        guard = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(guard)
        with mock.patch.object(guard, "written_yes", return_value=set()), \
                mock.patch.object(guard, "added_files", return_value={"a.md": False}), \
                mock.patch.object(guard, "added_lines", return_value=[]):
            with self.assertRaises(guard.CannotCheck):
                guard.run("a", "b", None)

    def test_the_workflow_keeps_pr_text_out_of_the_log(self):
        workflow = (GUARD.parents[1] / ".github/workflows/privacy-guard.yml").read_text()
        for field in ("title", "body", "head.ref"):
            self.assertNotIn(f"pull_request.{field}", workflow)
        self.assertIn('--event-file "$GITHUB_EVENT_PATH"', workflow)

    def test_pr_text_and_commit_messages_are_checked(self):
        self.repo.commit({"a.md": "fine\n"})
        self.assertEqual(self.repo.guard(text="A title\n\nAll good")[0], 0)
        code, out = self.repo.guard(text=f"A title\n\nAsk {MAIL}")
        self.assertEqual(code, 1, out)
        self.assertNotIn(MAIL, out)
        self.assertEqual(self.repo.guard(text="A title")[0], 0)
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
        bad = self.repo.root.parent / "event"
        bad.write_text("{}")
        out = subprocess.run([sys.executable, str(GUARD), "--base", self.repo.base, "--head", "HEAD", "--event-file", str(bad)],
                             cwd=self.repo.root, capture_output=True)
        self.assertEqual(out.returncode, 2)
        base = self.repo.commit({YES: "show/transcript.md transcript\n"})
        self.repo.commit({"b.md": "fine\n"})
        self.assertEqual(self.repo.guard(base=base)[0], 2)


    def test_the_workflow_uses_a_trigger_github_runs(self):
        # GitHub refuses pull_request_target on public repos by default: the run fails at
        # startup, no check appears on the PR, and nothing is read.
        text = (GUARD.parents[1] / ".github/workflows/privacy-guard.yml").read_text(encoding="utf-8")
        live = [line.strip() for line in text.splitlines() if not line.lstrip().startswith("#")]
        self.assertIn("pull_request:", live)
        self.assertNotIn("pull_request_target:", live)

if __name__ == "__main__":
    unittest.main()
