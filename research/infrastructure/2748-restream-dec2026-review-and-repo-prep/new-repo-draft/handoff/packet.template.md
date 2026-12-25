# Post-show packet (template)

One row for `bettercallzaal/zao-media`. Fill the blanks after the show. Do not put keys, tokens, stream keys, or a temporary Restream download URL in this file. Do not include a scene change or a destination toggle. Those stay off.

Dispatch shape, verified 2026-12-15 against `zao-media` `docs/api.md` and `.github/workflows/media-api.yml`:

- `POST /repos/bettercallzaal/zao-media/dispatches`
- `event_type`: `add-media`
- Required: `title`, `date` (`YYYY-MM-DD`)
- `publish`: `false` (opens a pull request). Do not set `true`.
- The workflow sets `hasTranscript` to `false` itself. Leaving it out of this packet does not change that.
- `content/*.json` is what generates `media-log.md`. Do not hand-edit the log.
- The branch is `media/<slug>`. Unless the payload sets `slug`, the slug is the date followed by the title (title part cut at 60 characters). A retry force-pushes that branch. If another show on the same date used the same title, set a different `slug` that still starts with the date, or the open pull request is replaced.

Transcription and clips are not part of this packet. Those stay in `bettercallzaal/ZAOVideoEditor`, from the YouTube VOD.

```yaml
title: ""                  # required
date: ""                   # required, YYYY-MM-DD
class: live
publish: false
show: ""                   # WaveWarZ | ZM | ZABAL Games | ZAOstock
youtubeUrl: ""             # only a real YouTube link; leave empty if the event did not return one
restreamEventId: ""        # put this in the summary; zao-media has no field for it
summary: ""                # one paragraph; include the Restream event id
```

Empty `youtubeUrl` means omit the field when you send the dispatch. Do not invent one.

UNCHECKED: whether a Restream event payload includes the YouTube id, and whether zao-media dedupes anything other than that date-and-title slug.
