# Moodbook local API

Server: `node bin/moodbook.mjs serve` → `http://127.0.0.1:4610` (env `MOODBOOK_PORT`, `MOODBOOK_DIR`; `MOODBOOK_DESCRIBE=auto|claude|codex|off` overrides the AI choice).
The web app is the static files in `public/` (served at `/`; unknown non-API paths fall back to `public/index.html`). No build step, no npm dependencies.

## Item (a "reference")

```json
{
  "id": "20261116-114027-2d97",
  "title": "Linear - pricing page",
  "sourceUrl": "https://linear.app/pricing",      // "" for desktop screenshots
  "pageTitle": "Pricing – Linear",
  "captureType": "region",                         // visible | region | element | fullpage | image | video | record | desktop | upload
  "capturedAt": "2026-11-16T16:40:27.000Z",
  "updatedAt": "…",
  "collection": "dither-mono",                     // collection slug, or null = Inbox (not sorted yet)
  "tags": ["mono", "serif"],                       // the owner's own tags
  "note": "love the halftone imagery",            // the owner's own words
  "starred": false,
  "width": 1648, "height": 913,                    // stored image size
  "machine": "laptop",
  "ai": {                                          // written in the background after capture
    "status": "pending|running|done|error|off",       // off: no AI was set up when it was saved
    "engine": "claude|codex", "model": "claude-sonnet-5-5 or default",
    "title": "…", "description": "2-3 sentences", "pageType": "hero",
    "palette": "…", "typography": "…", "layout": "…", "mood": "…",
    "tags": ["…"], "suggestedCollection": "slug or ''", "error": "only when status=error"
  },
  "imageUrl": "/images/<id>/full?v=…",             // added by the API
  "thumbUrl": "/images/<id>/thumb?v=…",            // ≤800px wide, top 1100px of tall pages
  "path": "/home/…/Moodbook/items/<id>/image.webp"
}
```

For GIF, MP4 and WebM references, `motionFormat` is `gif`, `mp4` or `webm`, `motionUrl` points to `/images/<id>/original`, and `path` points to the original file. The WebP URLs and dimensions describe the still preview. The CLI returns `original` alongside the preview path `image`.

## Endpoints (JSON)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | `{ok, vault, host, sync, describe}`; `describe` is the agent writing descriptions now (`claude`, `codex` or `null`) |
| GET | `/api/stats` | `{total, inbox, starred, collections:[{slug,name,description,count,createdAt}], tags:[{name,count}]}` |
| GET | `/api/items?q=&collection=&tag=&sort=` | `{items:[…]}`. `collection` = slug, `inbox` or `starred`. `sort` = newest (default) \| oldest \| title \| relevance. `q`: every word must match; "quoted phrases" allowed. |
| POST | `/api/items` | Body `{image: "data:image/png;base64,…", title?, sourceUrl?, pageTitle?, captureType?, collection? (slug or name; created if new), tags? (array or "a,b"), note?}` → 201 `{item}`. The same field accepts GIF, MP4 and WebM data URLs, including `data:video/mp4;base64,…`. Max 60 MiB decoded, 81 MiB request. |
| GET | `/api/items/:id` | `{item}` |
| PATCH | `/api/items/:id` | Any of `{title, collection (slug/name/null), tags, note, starred, sourceUrl}` → `{item}` |
| DELETE | `/api/items/:id` | `{ok}` |
| POST | `/api/items/:id/describe` | Re-run the AI description (202) |
| GET/POST | `/api/collections` | POST `{name, description?}` → 201 `{collection}` |
| PATCH/DELETE | `/api/collections/:slug` | PATCH `{name?, description?}`. DELETE moves its references back to the Inbox. |
| GET/PUT | `/api/settings` | AI choice for this machine. PUT `{describe?: auto|claude|codex|off, describeModel?, describeEffort?: ''|low|medium|high|xhigh|max}` (empty means the default). Both return `{describe, describeModel, describeEffort, efforts, engines: {claude, codex: {label, installed, defaultModel, defaultEffort}}, active: {engine, model, effort, reason, fromEnv}}` |
| GET/PUT | `/api/preferences` | `{text}`: markdown, "My preferences" in the owner's words |
| GET/POST | `/api/sync` | status / sync now: `{enabled, remote, lastSync, lastError}` |
| GET | `/api/events` | Server-Sent Events: `item` `{id, action: added|updated|deleted}`, `collections`, `preferences`, `reload` (refetch everything) |
| POST | `/api/extension/check` | Returns `{ok:true}` if the extension's token is right |
| GET | `/images/:id/full`, `/images/:id/thumb` | WebP |
| GET/HEAD | `/images/:id/original` | Original GIF, MP4 or WebM. Accepts a single byte range for seeking. |

Errors: `{error: "plain-language message"}` with a 4xx/5xx status.

## Who may change things

- Requests whose `Host` is not `127.0.0.1`, `localhost` or a `*.ts.net` name are refused.
- Changes (POST/PATCH/PUT/DELETE) are accepted from the vault's own page (same origin), from the CLI (no `Origin` header), or from the browser extension (`Origin: chrome-extension://…`) **with header `X-Vault-Token: <token>`**. The token lives in `~/.config/moodbook/extension-token`; the user pastes it once into the extension's options. CORS headers are only returned to `chrome-extension://` origins.
