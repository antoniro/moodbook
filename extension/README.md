# Moodbook browser extension

Saves screenshots, images and videos to Moodbook, your local library of references. Works in Chrome and Brave (Manifest V3, plain JavaScript, no build step).

## Install

1. Start the Moodbook server (it listens on `http://127.0.0.1:4610` by default).
2. Open `chrome://extensions` (Brave: `brave://extensions`), turn on **Developer mode**, click **Load unpacked** and pick this `extension/` folder.
3. The options page opens from the extension's **Details → Extension options**. Paste the token from
   `~/.config/moodbook/extension-token` (`cat ~/.config/moodbook/extension-token`) and click **Test connection**.
4. Pin the Moodbook button to the toolbar.

## What it does

| How | What gets saved | `captureType` |
|---|---|---|
| Popup → **Record area**, `Alt+Shift+M`, right-click → *Record area… (Moodbook)* | A silent WebM of a selected area, up to 15 seconds by default (3–60 s in options) | `record` |
| Popup → **Visible area**, `Alt+Shift+V`, right-click page → *Save visible area to Moodbook* | What is on screen | `visible` |
| Popup → **Select area**, `Alt+Shift+S`, right-click page → *Select area…* | A box you drag (Esc cancels) | `region` |
| Popup → **Pick element**, `Alt+Shift+E` | The element you click (↑ parent, ↓ back, Esc cancels). Taller than the screen → full-page method with a clip | `element` |
| Popup → **Full page** | The whole page, cut at 16,000 CSS px tall (the toast says so) | `fullpage` |
| Right-click an image → *Save image or GIF to Moodbook* | The original image, including animation for GIFs. For known still-image URLs the extension can also capture the image's box on screen if the download fails. | `image` |
| Right-click a video → *Save video to Moodbook* | The original MP4 or WebM file, including audio | `video` |

Downloads are limited to 60 MiB. Video saving needs a direct file URL. If the player hides the video URL, choose **Record area**. Screenshot shortcuts still capture a single frame.

Drag a rectangle over the animation and release to start. Keep the tab visible. The frame stays in place while you scroll or interact. **Enter** saves early, **Esc** cancels and the clip saves automatically at the max length (15 seconds by default; change it from 3 to 60 seconds in extension options). Switching tabs, navigating to another document or resizing cancels it. Recordings use up to 30 frames per second and 1920 pixels on the longer side. Protected video may appear black.

- The popup has a collection list (from `GET /api/stats`, Inbox by default, remembered), an optional note, and a status line with a link to the saved item.
- Shortcuts and right-click menus use the last collection you picked in the popup, with no note. Change shortcuts at `chrome://extensions/shortcuts`.
- A small toast in the page says "… saved to Moodbook" or shows the error. It is removed before the next screenshot.
- **Nothing is lost.** If Moodbook cannot be reached (or refuses the token), the capture is kept in `chrome.storage.local`, the toolbar badge shows how many are waiting, and they are sent every minute and after each successful save. The popup shows "N waiting to send" with **Retry now**. Captures the vault rejects for good (for example a broken image) stay in the list, marked as stuck, until you click **Discard**.
- Pages the browser does not let extensions capture (browser pages like settings or the new tab page, the Chrome Web Store) show a clear message. In the PDF viewer only **Visible area** works. Local `file://` pages need **Allow access to file URLs** turned on for the extension.

## Permissions and why

| Permission | Why |
|---|---|
| `activeTab` | Capture the tab you clicked the button on. |
| `tabCapture` | Get a video stream of the tab you invoked Moodbook on. No audio or other windows are requested. |
| `offscreen` | Crop frames locally and encode only the selected box while the popup is closed. The recording document closes afterwards. |
| `scripting` | Put the select-area / pick-element overlay and the toast into the page, only when you start a capture. Nothing runs on pages by itself (no content scripts in the manifest). |
| `contextMenus` | The right-click entries. |
| `storage` | Server address, token, last collection, and the retry queue. Kept in `storage.local` on this computer only (not synced). |
| `unlimitedStorage` | The retry queue can hold large full-page screenshots while Moodbook is down. |
| `alarms` | Retry waiting captures every minute (the background worker sleeps between events). |
| `debugger` | **Full page** and tall elements only: attaches to the tab for a moment to ask Chrome for a screenshot beyond the visible area, then detaches (also on errors, with a 45 s timeout). Chrome shows a "started debugging this browser" bar while it runs. |
| Host `<all_urls>` | 1) Talk to the Moodbook server at whatever address you set (127.0.0.1, localhost or a Tailscale name). 2) Download the original of a right-clicked image or video, which is often on another domain (a CDN). 3) Capture from keyboard shortcuts and menus reliably, including after the page navigated, and run the full-page capture. |

### Trade-offs

- `<all_urls>` makes Chrome say the extension can "read and change all your data on all websites". The extension only touches a page when you start a capture, and only sends captures to the Moodbook address you configured. The narrower option would be host access to the vault only plus `activeTab`: everything started from the popup, a shortcut or a menu would still work on the current tab, but right-click → *Save image* could no longer download images from other domains (known still-image URLs fall back to an on-screen capture, while GIFs and unknown formats show an error), and a server on another address would need its own permission. If you prefer that, replace `"<all_urls>"` in `manifest.json` with `"http://127.0.0.1/*", "http://localhost/*"`.
- `debugger` is a powerful permission, used only by the full-page capture. Without it, full page would need scroll-and-stitch, which breaks on sticky headers and lazy-loaded content.
- The token is stored unencrypted in the extension's local storage, like any extension setting. It only lets the holder add or change items in your local Moodbook library.

## Files

- `manifest.json`: the extension definition.
- `background.js`: service worker. Captures, crops (`createImageBitmap` + `OffscreenCanvas`, PNG), talks to Moodbook, keeps the retry queue, menus and shortcuts.
- `content/picker.js`: injected on demand. Select-area overlay, element picker, toast. Lives in a closed shadow root.
- `popup.html/js`, `options.html/js`, `ui.css`: the popup and options page.
- `lib.js`: pure logic (crop maths with devicePixelRatio, clip clamping, element plan, queue, messages), shared by the worker and the tests.
- `icons/`: near-black rounded square with a turquoise open book, generated with ImageMagick (the 16 px one is drawn pixel-aligned so it stays crisp).

## Tests

```sh
node --test 'extension/test/*.test.js'   # from the repo root
```

They cover the pure logic and check that every file the manifest and pages reference exists.

## Look

Dark: background `#0f1011`, surface `#17181a`, lines `#2a2c2f`, text `#ecebe6`, secondary `#9a9ca0`, turquoise accent `#3ce0cf` (text on it `#062a26`), accent tint `#0f2b29`, errors `#ff6b6b`. Small labels use a monospace stack. The select-area box, element outline, toast and toolbar badge use the turquoise accent.
