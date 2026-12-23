# Restream MCP server tool reference (raw capture)

Method: `curl -sL https://restream.io/mcp/llms-full.txt` on 2026-12-15; the "Tool reference" section copied, with em dashes changed to hyphens. Server: https://mcp.restream.io/mcp (remote, OAuth). The same file's FAQ is quoted in the doc README.

Tool reference

72 tools across eight areas. Every tool is tagged read for no side effects, or write for actions that change account state. Clients should confirm before running a write tool.

### Account & channels (3 tools)
- get_current_user [read] - Returns the authenticated user's profile and workspace context.
- list_channels [read] - Lists channels connected to the account.
- check_channel_api_access [read] - Checks every connected channel for platform API access issues and returns remediation steps.

### Events (9 tools)
- list_user_events [read] - Finds events across their lifecycle states.
- get_event [read] - Returns one event, including its active destinations.
- create_event [write] - Creates a Restream event from the user's chosen source, such as Studio, encoder, uploaded video, or saved recording.
- edit_event [write] - Updates event details such as title and description.
- reschedule_event [write] - Schedules a draft event or moves a scheduled one.
- unschedule_event [write] - Removes the start time, turning the event back into a draft. External platform deletion stays disabled.
- remove_event [write] - Removes the event from the Restream account. Only affects Restream state; never deletes or modifies broadcasts or posts on external platforms.
- set_event_loop_count [write] - Sets how many times a file- or recording-backed event repeats playback.
- enable_event_external_scheduled_broadcasts [write] - Enables creation and sync of scheduled broadcasts on supported external platforms for an already-scheduled event. Cannot be disabled through MCP.

### Destinations (5 tools)
- list_event_destinations [read] - Lists active destinations on an event.
- check_event_channels_activation [read] - Validates that the user's plan allows the selected channels to be active simultaneously and explains any plan limits.
- toggle_event_channel_on [write] - Connects a channel as an event destination.
- toggle_event_channel_off [write] - Disconnects a destination from an event. Affects Restream only; nothing is changed on the platform.
- edit_event_destination [write] - Updates platform-specific settings on an existing destination.

### Studio (40 tools)
- get_studio_setup [read] - Returns the Studio setup of an event: settings, brand, selected scene, and every scene with its overlays and media.
- init_studio_event [write] - Sets up Studio for a Studio event that has never been opened in Studio, creating its default scenes. An event that already has scenes is left unchanged.
- update_studio_event_settings [write] - Changes an event's Studio settings: theme, brand color, font, fallback logo, orientation, participant name tags, ticker speed, and starting scene. While the host has Studio open, only the starting scene applies, which switches the scene on air.
- list_studio_brands [read] - Lists the user's Studio brands. Captions, tickers, and QR codes belong to a brand.
- list_studio_fonts [read] - Lists the fonts available in Studio, including default and brand fonts.
- create_studio_event_scene [write] - Adds a scene to a Studio event, optionally with its layout, caption, ticker, QR code, logo, widgets, background, and overlay. Can also create a countdown ("starting soon") scene.
- update_studio_event_scene [write] - Changes a scene of a Studio event: name, layout, caption, ticker, QR code, logo, widgets, background, overlay, or countdown. Most changes apply live while the host has Studio open.
- delete_studio_event_scene [write] - Permanently deletes a scene from a Studio event. The last remaining scene cannot be deleted; captions, tickers, QR codes, and widgets it used are kept.
- reorder_studio_event_scenes [write] - Sets the order of the scenes in a Studio event.
- add_studio_event_scene_placeholder [write] - Adds an empty slot to a scene of a Studio event: a camera slot for a host or guest, or a media slot for a screen share, video, image, or presentation.
- remove_studio_event_scene_placeholder [write] - Removes an empty camera or media slot from a scene of a Studio event. Cameras and media already on the scene are left alone.
- get_studio_scene_notes [read] - Returns the private host notes of a Studio event, such as talking points or interview questions. Notes are shown only to hosts, never on stream.
- set_studio_scene_notes [write] - Replaces the private host notes of one scene of a Studio event. An empty value clears them.
- list_studio_captions [read] - Lists Studio captions (lower-third name and title bars), optionally filtered by brand.
- create_studio_caption [write] - Creates a caption with a name and an optional title line, such as a guest name and job title. Appears on screen once placed on a scene.
- update_studio_caption [write] - Updates a caption's name or title line.
- delete_studio_caption [write] - Deletes a Studio caption.
- list_studio_tickers [read] - Lists Studio tickers (scrolling text banners), optionally filtered by brand.
- create_studio_ticker [write] - Creates a ticker: a strip of text scrolling across the bottom of the screen. Appears on screen once placed on a scene.
- update_studio_ticker [write] - Updates a ticker's text.
- delete_studio_ticker [write] - Deletes a Studio ticker.
- reorder_studio_tickers [write] - Sets the order of Studio tickers.
- list_studio_qr_codes [read] - Lists on-screen QR codes and the links they point to, optionally filtered by brand.
- create_studio_qr_code [write] - Creates an on-screen QR code that links to a URL, such as a sign-up form or product page. Appears on screen once placed on a scene.
- update_studio_qr_code [write] - Updates a QR code's title, link, or title visibility.
- delete_studio_qr_code [write] - Deletes a Studio QR code.
- reorder_studio_qr_codes [write] - Sets the order of Studio QR codes.
- list_studio_widgets [read] - Lists Studio widgets: built-in ones such as polls and viewer counts, and custom web pages.
- create_studio_widget [write] - Adds a widget to the Studio library: a built-in one (poll, live viewer count, reactions, or X alerts) or a custom web page.
- update_studio_widget [write] - Renames a Studio widget or changes what it shows.
- delete_studio_widget [write] - Permanently deletes a widget from the Studio library and from every scene that shows it.
- list_studio_images [read] - Lists the images available in Studio (logos, overlays, and backgrounds), from the Restream catalog or the user's uploads. Uploads that are still processing or have failed are listed with their status.
- list_studio_video_backgrounds [read] - Lists the animated (video) scene backgrounds in the Restream catalog.
- list_studio_music [read] - Lists music tracks for countdown scenes, from the Restream catalog or the user's uploads.
- import_studio_image [write] - Adds a logo, overlay, or background to the Studio library from a public link to an image or video file (such as png, jpg, gif, webp, svg, mp4, webm or mov), or from a file in the chat, attached by the user or created by the assistant.
- import_studio_music [write] - Adds a music track to the Studio library from a public link to an audio file, or from an audio file in the chat, attached by the user or created by the assistant.
- start_studio_upload [write] - Starts the upload of a file from the user's computer to the Studio library: a logo, overlay, background, or music track. Returns an upload address valid for 30 minutes. Works only in assistants that can read the file and make web requests themselves. Other assistants import from a link or the chat.
- finish_studio_upload [write] - Confirms that the file of a started upload has been sent, so Studio can process it.
- delete_studio_image [write] - Permanently deletes a logo, overlay, or background the user uploaded. Scenes that use it lose it.
- delete_studio_music [write] - Permanently deletes a music track the user uploaded. Countdown scenes that use it lose their music.

### Recordings & storage (3 tools)
- list_user_recordings [read] - Lists recordings grouped by recording, with file names.
- get_recording_download_url [read] - Returns a temporary download link for one recording file.
- list_user_storage_files [read] - Lists video storage files.

### Webinars (2 tools)
- list_event_webinar_registrants [read] - Lists the people who registered for a webinar, with their live attendance. Attendance is final only after the webinar has finished. A blank value means no attendance record, not a no-show.
- get_event_webinar_registrants_download_url [read] - Returns a temporary link to a CSV of webinar registrants: name, title, email, registration time, and attendance. Anyone with the link can download the file until it expires.

### Clips (4 tools)
- list_user_clips_projects [read] - Lists clip projects for the authenticated account, with pagination and sort options.
- get_user_clips_project_details [read] - Returns clips and posted clip information for one clip project.
- create_user_clips_project [write] - Creates a clip project from a storage file, an event recording, a public video URL or a YouTube link, optionally from a set time range or as a single clip.
- create_user_clip_download [write] - Creates a temporary download URL for one clip.

### Analytics (6 tools)
- get_event_analytics_viewers [read] - Returns viewer analytics for an event, with totals and per-channel values.
- get_event_analytics_messages [read] - Returns chat-message analytics for an event, with totals and per-channel values.
- list_event_chat_messages [read] - Retrieves chat messages for an event, paging through the full history in order.
- get_event_chat_history_download_url [read] - Generates a downloadable chat-history export and returns the link.
- get_event_transcript [read] - Returns the stream transcript for an event, or a requested portion of it.
- list_event_transcriptions [write] - Lists an event's transcriptions, with a download link for each completed one. Starts transcription if none exists yet.
