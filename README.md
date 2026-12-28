# Hub

A small Windows app that shares one folder with my website. Files are scrambled
(end-to-end encrypted) before they leave the PC.

- `main.js`, `lib/`, `ui/` are the app. `boot.js` picks the newest version on the PC.
- `latest.json` is what the app reads to see if there's an update.
- `lib/today.js` picks each day's tasks from an Obsidian note and a calendar, and runs the timer. `lib/today-windows.js` shows the popup and covers blocked sites wherever you can see them. `lib/claude.js` asks the PC's own Claude Code for timer lengths.
- `lib/progress.js` keeps the points, levels, streaks and time worked. `ui/task.*` is the window each task opens in.
- `addon/` is the browser add-on that swaps blocked sites for a "can wait" page. `lib/addon.js` copies it out and tells it what's blocked.
- `lib/vendor/ical.cjs` is ical.js, which reads calendar files.
- There are no passwords or keys in here. They're kept on the PC, in Render and in Backblaze.

## Sending out an update

1. Raise `version` in `package.json`.
2. Run `node tools/release.js "What changed"`.
3. Commit and push to `main`. The app shows an Update button within 6 hours, or right away with **Settings > Check now**.
