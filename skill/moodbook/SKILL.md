---
name: moodbook
description: Moodbook, the owner's personal library (their "taste vault" or mood board) of screenshots of web designs they like, with their notes and preferences. Use whenever you design or restyle a web page, landing page, UI or component for them, when they ask for "my taste", "my references", "my vault", "Moodbook", "my style", a mood board, or inspiration, or when they ask to save something to Moodbook or their vault.
---

# Moodbook

A local library of design references the owner chose: one screenshot per reference, plus their own title, tags, note ("what caught my eye") and collection, and an AI-written description. Use it so designs follow **their** taste instead of generic defaults.

The `moodbook` command reads it (it works without the server running). Images are ordinary WebP files you can open with your image/file reading tool.

## Before designing anything

1. Read their preferences, in their own words: `moodbook prefs`
2. See how the library is organised: `moodbook collections`
3. Search for references that fit the task. Every word must match, so search narrowly and try a few searches:
   - `moodbook search pricing` · `moodbook search "dark mode"` · `moodbook search --collection "Dither Mono"` · `moodbook search --tag serif`
   - `moodbook search` with no words lists everything (newest first); add `--limit 20`.
   - `--json` gives full details, including the absolute `image` path.
4. **Open 3 to 6 of the best matches and look at them.** The text descriptions are only an index; the picture is the reference.
5. Before writing code, tell the owner which references you will draw from and exactly what you take from each (e.g. "the type scale and spacing of #20261116-114027-2d97, the halftone imagery from …"), and what you will avoid.
6. Give the owner's own note and tags more weight than the AI description. If a note says what they liked, take that part, not the whole page.

If nothing fits, say so and ask whether to go with their preferences only, or have them add references first.

## Saving to Moodbook

- A file: `moodbook add <image> --title "…" --url "…" --collection "…" --tags "a,b" --note "…"` (new collections are created automatically; no collection = Inbox).
- The web app is at http://127.0.0.1:4610 (also for pasting or dragging images). Browser screenshots come from the Moodbook Chrome extension.

## Notes

- The library folder is `moodbook path` (default `~/Moodbook`); it syncs between the owner's machines through git. Do not edit files in it by hand: use `moodbook` or the web app.
- Do not delete references unless the owner asks.
