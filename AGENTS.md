# Moodbook

Setup, settings and the HTTP API are in `README.md` and `docs/API.md`.

- Tests: `npm test`.
- Anything you run by hand that saves or deletes (the server, `moodbook add`, a script) must set `MOODBOOK_DIR` to a temp folder: the default `~/Moodbook` is the user's real library, and with a remote it commits and pushes on its own.
- `skill/moodbook/` is the source of the agent skill that gets installed for agents, so edit the skill here.
