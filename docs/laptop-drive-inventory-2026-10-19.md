# Laptop and ZAO Drive Inventory

Measured: 2026-10-19

This is a path-and-metadata inventory, not a claim that every document's
contents were read. No files were deleted. The only organization action in
this pass was the previously approved move of 14 loose ZAO Drive items into
existing project-oriented folders.

## Scope

| Population | Result | Handling boundary |
|---|---:|---|
| Laptop user-visible files | 931,511 files | Excludes macOS Library data, caches, Git internals, `node_modules`, and Trash |
| Mounted ZAO Google Drive | 4,716 files | The mounted ZAO Google Drive File Provider path; excludes Drive `.Trash` and `.tmp` from review |
| Exact-hash review set | 635 files / 4,663,478,186 bytes | Desktop, Downloads, Music, Pictures, archive, and Drive `My Drive` |

The local `~/Google Drive` folder is empty; the active File Provider mount is
under `~/Library/CloudStorage/`. Google-native files such as `.gdoc` and `.gsheet`
may show as zero-byte local stubs; that is not evidence that their remote
content is empty.

## Current organization

- Desktop already has `INBOX`, `PROJECTS`, `MEDIA-TO-SORT`, `ARCHIVE`, and
  `TODAY`; no broad laptop move was made.
- `Documents` is primarily active code and repositories, approximately 31 GB;
  repositories and worktrees remain in place.
- `Music` is approximately 2.5 GB and contains both user audio and Apple Music
  library/generated metadata.
- `archive` is approximately 603 MB and contains durable history plus explicit
  `documents to mine and review` and `codefiles to mine and review` backlogs.
- ZAO Drive is approximately 3.9 GB. `ZAO Files` contains approximately 4,587
  files after organization.
- `Personal - not shared`, secrets, caches, Trash, generated dependencies, and
  repository internals were not changed.

## ZAO Drive structure after the approved organization pass

The former loose root items now live under:

- `ZAO Files/ZAOstock/Forms`
- `ZAO Files/ZAOstock/Operations`
- `ZAO Files/Iman`
- `ZAO Files/ZABAL GAMEZ`
- `ZAO Files/Operations/CRM`
- `ZAO Files/Operations/Scripts`
- `ZAO Files/ZAO Media/Spaces`
- `ZAO Files/ZAO Media/Social`

Remaining root items are `Personal - not shared`, `Untitled form.gform`, and
metadata. The untitled form needs identification before moving.

## Exact duplicate review

SHA-256 was computed for the 635-file review set. There were 53 exact duplicate
groups. Most are expected application/library duplicates: Apple Music library
copies, Serato backup/runtime pairs, localization files, and metadata. They
are not deletion recommendations.

User-content duplicate groups needing a later decision:

| Area | Exact duplicate | Recommendation |
|---|---|---|
| Music | `ZAO MiDiPunkz ZAO VERSION MIX2.mp3` and `ZAO MiDiPunkz ZAO VERSION MIX2 copy.mp3` | Preserve one verified copy only after listening/metadata check |
| Music | `WWtest4.mp3` and `WWtest2 1.mp3` | Hash-identical despite different names; identify the canonical name before any move |
| Music | `WWtest2.mp3` and `WWtest3.mp3` | Hash-identical despite different names; identify the canonical name before any move |
| Music | Six audio files duplicated inside `Music/Media.localized/Music/` | Likely Apple Music library copies; leave in place |
| Pictures | `zaostcok.jpeg` and `zaostock.jpg` | Hash-identical; inspect naming/usage before consolidating |

No exact duplicate group was found that required moving or deleting a ZAO Drive
file. Same-name or similar-name files were not classified as duplicates without
matching hashes.

## Do not touch without a separate decision

- Code repositories, worktrees, `.git`, `node_modules`, and active agent roots.
- `Personal - not shared` and private financial/contact exports.
- Google Drive native documents whose local files are only stubs.
- Apple Music and Serato library structures.
- Trash, caches, and temporary directories.

## Next safe queue

1. Verify Google Drive sync completion online.
2. Identify the remaining `Untitled form.gform`.
3. Decide canonical names for the five user-content duplicate groups above.
4. Only then prepare a checksum-backed, reversible cleanup manifest.
