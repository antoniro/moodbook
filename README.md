# Moodbook

**Taste, collected.** A library of web designs you like, kept on your own computer. Save screenshots, GIFs and videos while you browse, sort them into collections, write down what caught your eye, and let coding agents (Claude Code, Codex) use them as a mood board when they design for you.

![Moodbook showing eight saved designs sorted into collections](docs/screenshot.png)

The idea comes from the "taste vault" in Chase AI's video [The NEW Fable 5.2 Design Workflow](https://www.youtube.com/watch?v=lAE78Iorby0). Moodbook is an independent take on it, with a browser extension so saving a design takes one click.

## What you get

| Part | What it does |
|---|---|
| **Web app** (http://127.0.0.1:4610) | Browse, search and sort your references into collections. Add notes and tags, compare up to three side by side, and paste or drop in images, GIFs and videos. |
| **Browser extension** (Chrome, Brave, other Chromium browsers) | Record motion in a selected area or save the visible area, a selected area, one element, the full page, or a right-clicked image or video. The page's address is kept with it. |
| **`moodbook` command** | `moodbook search dark pricing`, `moodbook add shot.png`, `moodbook prefs`… for you and for agents. |
| **Agent skill** | Tells Claude Code and Codex to read your preferences and look at matching references before they design anything. |
| **AI descriptions** (optional) | If [Claude Code](https://claude.com/claude-code) or [Codex](https://github.com/openai/codex) is installed, each new reference gets a short description of its layout, type, colours and mood, so you can search by words. |

Everything is plain files in `~/Moodbook`: one folder per reference with a WebP preview, a small JSON file and, for motion references, the original file. The library keeps its own git history and can sync between your computers.

## Requirements

- **Linux.** The setup script uses systemd and a desktop launcher entry. The app itself is plain Node.js and may run elsewhere with `npm start`, but only Linux has been tested so far.
- **Node.js 22 or newer**, **ImageMagick 7** (the `magick` command) and **git**.
- **FFmpeg** (the `ffmpeg` command) for video imports, AI descriptions of motion and the motion tests.
- Optional: **Claude Code** (`claude`) or **Codex** (`codex`) for AI descriptions. Without either, Moodbook works the same, minus the descriptions.

No npm packages to install: Moodbook has no dependencies.

## Set up

```bash
git clone https://github.com/antoniro/moodbook.git
cd moodbook
bash scripts/install.sh
```

The script:
- adds the `moodbook` command;
- starts the web app now and at every login;
- adds a "Moodbook" entry to your app launcher;
- installs the agent skill for Claude Code and Codex.

Run it again any time; it's safe to repeat. With `--hotkey`, it also adds a Meta+Shift+V shortcut that screenshots part of your screen into Moodbook (KDE Plasma).

Then add the browser extension:

1. Open `chrome://extensions` (Brave: `brave://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `extension/` folder.
3. In the extension's options, paste the key printed by `cat ~/.config/moodbook/extension-token` and click **Test connection**.

## Using it

- **While browsing:** click the Moodbook button, or press **Alt+Shift+S** to select an area, **Alt+Shift+V** for the visible area, or **Alt+Shift+E** to pick one element. You can also right-click any image or GIF and choose **Save image or GIF to Moodbook**.
- **In the web app:** sort new captures from the Inbox into collections, star favourites, select references to compare or click **Copy for agent** to paste them straight into a coding agent, and write what you like in **My preferences**. Agents read that page first.
- **With agents:** ask Claude Code or Codex to design something "in my style" or "using my references". The skill makes them run `moodbook prefs` and `moodbook search`, and look at the matching images before they start.

### Motion references

Drop a GIF, MP4 or WebM into the web app, choose **Add reference**, or run `moodbook add clip.mp4`. Each file can be up to 60 MiB. In the extension, right-click a GIF and choose **Save image or GIF to Moodbook** or right-click a direct video and choose **Save video to Moodbook**. Reload the unpacked extension after updating. For streaming players and live page animations, use **Record area**. A screenshot or a clipboard that supplies only a still image cannot retain movement.

To record a video on Instagram or a page interaction, press **Alt+Shift+M** or choose **Record area** in the Moodbook popup. Drag a box around the motion and release to start. Keep that tab visible. The box stays fixed while you interact with the page. **Enter** saves early and **Esc** discards. After 15 seconds by default (configurable from 3 to 60 seconds in extension options) Moodbook saves a silent WebM automatically. Switching tabs, resizing or loading another page cancels the recording. Protected video may appear black.

Visible thumbnails animate silently unless you prefer reduced motion. Open a video to seek, pause or turn on sound. Playback depends on your browser’s codec support. Search for `motion`, `video`, `gif`, `mp4` or `webm`. GIFs saved as still images by older versions need to be added again.

With AI descriptions enabled, Moodbook uses FFmpeg to arrange every frame in order on temporary sheets, with frame start times supplied separately. The agent reviews up to 512 frames per call and carries its notes into the next batch. A 30-second clip at 30 fps takes two calls. Long clips can use substantially more AI credits than screenshots. Audio stays out of the description. If extraction fails, the description shows an error and the original stays available.

## Privacy

- The web app only listens on your own computer (`127.0.0.1`).
- The extension only sends captures and media files to that local address, and only when you start a capture. Changes from the extension need the secret key from setup.
- Nothing leaves your computer, with two exceptions you control. AI descriptions send each image or the reduced-size frame sheets and timing data to Anthropic (Claude Code) or OpenAI (Codex), through your own account. And if you add a git remote, the library syncs to it.

The extension asks for broad permissions ("read and change all your data on all websites" and debugger access), because it needs to screenshot any page and stitch full-page captures. [extension/README.md](extension/README.md) explains each permission.

## Choosing the AI

Pick who writes descriptions at the bottom of **My preferences** in the web app, or with `moodbook ai`:

```bash
moodbook ai                    # show the current choice and what is installed
moodbook ai codex              # auto | claude | codex | off
moodbook ai claude --model claude-sonnet-5-5
moodbook ai --effort medium    # low | medium | high | xhigh | max
moodbook ai --model "" --effort ""   # back to the defaults
```

**Automatic** (the default) uses Claude Code if it is installed, otherwise Codex.

Describing a screenshot is a small job, so Moodbook does not use the model your agent is set to (which may be its most expensive one). By default it uses a low-cost model that reads images well, at low effort:

| Agent | Default model | Default effort |
|---|---|---|
| Claude Code | `claude-haiku-5-5` | low |
| Codex | `gpt-6.1-terra` | low |

In a side-by-side test, Haiku's descriptions and tags were close to Sonnet's at about a tenth of the cost and the same speed (about 12 seconds); Sonnet noticed a few more small details. Each computer keeps its own choice, in `~/.config/moodbook/settings.json`.

If you turn descriptions on later, run `moodbook describe --all-missing` to describe the references you already have.

## Settings

Set these as environment variables, for example in the systemd service:

| Variable | Default | What it does |
|---|---|---|
| `MOODBOOK_DIR` | `~/Moodbook` | Where the library lives |
| `MOODBOOK_PORT` | `4610` | Web app port |
| `MOODBOOK_DESCRIBE` | (your choice above) | `auto`, `claude`, `codex` or `off`; overrides the choice made in the app |
| `MOODBOOK_DESCRIBE_MODEL` | (your choice above) | Model used for descriptions; overrides the app |
| `MOODBOOK_DESCRIBE_EFFORT` | (your choice above) | Effort used for descriptions; overrides the app |

## Sync between computers

The library folder is a git repository that commits by itself. To sync two computers, give it a **private** remote once:

```bash
git -C ~/Moodbook remote add origin git@github.com:you/my-moodbook.git
```

Moodbook then pulls and pushes every 10 minutes.

## Development

`npm test` runs the tests (server helpers, web app helpers, extension logic and manifest). The HTTP API is described in [docs/API.md](docs/API.md).

## Licence

[MIT](LICENSE)
