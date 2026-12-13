---
name: moodbook
description: Moodbook, the owner's personal library (their "taste vault" or mood board) of screenshots, GIFs and videos of designs they like, with their notes and preferences. Use whenever you design or restyle a web page, landing page, UI or component for them, when they ask for "my taste", "my references", "my vault", "Moodbook", "my style", a mood board, or inspiration, or when they ask to save something to Moodbook or their vault.
---

# Moodbook

A local library of design references the owner chose: one screenshot, GIF or video per reference, plus their own title, tags, note ("what caught my eye") and collection, and an AI-written description. Use it so designs follow **their** taste instead of generic defaults.

The `moodbook` command reads it (it works without the server running). Images are ordinary WebP files you can open with your image/file reading tool.

## Before designing anything

Ground the design in their references, not in generic defaults. Start from their preferences in their own words (`moodbook prefs`) and how the library is organised (`moodbook collections`), then find references that fit the task:

- `moodbook search pricing` · `moodbook search "dark mode"` · `moodbook search --collection "Dither Mono"` · `moodbook search --tag serif`. Every word must match, so search narrowly and try a few.
- `moodbook search` with no words lists everything (newest first); add `--limit 20`. `--json` gives full details, including the absolute `image` path. Motion references also have an `original` path. Search for `motion` to find them. Review the full original sequence, including its timing and transitions, before describing or using the movement. The WebP image shows only the opening frame. If you cannot inspect the sequence, say so.
- **When the owner pastes specific Moodbook references or IDs** (such as `20261212-194253-35f4` or a "Moodbook references" block from the web app): run `moodbook show <id1> <id2> ...` to fetch all of them in one call, open their actual `image` (and `original` motion) files, treat them as the primary references for this task, and still read `moodbook prefs`. If any ID is missing locally, tell the owner and suggest `moodbook sync` before proceeding.

Open the best few matches and look at them: the text descriptions are only an index, the picture is the reference. Their own note and tags outweigh the AI description; if a note says what they liked, take that part, not the whole page.

Before writing code, tell them which references you draw from and what you take from each (e.g. "the type scale and spacing of #20261116-114027-2d97"), and what you avoid, so they can redirect you early. If nothing fits, say so and ask whether to go with their preferences only, or have them add references first.

## Saving to Moodbook

- A file: `moodbook add <file> --title "…" --url "…" --collection "…" --tags "a,b" --note "…"` (new collections are created automatically; no collection = Inbox).
- The web app is at http://127.0.0.1:4610 (also for pasting or dragging images, GIFs, MP4 and WebM). Browser screenshots come from the Moodbook Chrome extension.

## Notes

- The library folder is `moodbook path` (default `~/Moodbook`); it syncs between the owner's machines through git. Do not edit files in it by hand: use `moodbook` or the web app.
- Do not delete references unless the owner asks.
