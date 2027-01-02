# Hub

A small Windows app that shares one folder with my website. Files are scrambled
(end-to-end encrypted) before they leave the PC.

- `main.js`, `lib/`, `ui/` are the app. `boot.js` picks the newest version on the PC.
- `latest.json` is what the app reads to see if there's an update.
- `lib/today.js` is the things to do today, the timer, and the one question a day. `lib/today-windows.js` shows the popup and covers blocked sites wherever you can see them.
- `lib/progress.js` keeps the time worked and the streak. `ui/slots.js` draws the slots on every screen that has them.
- `ui/plan.js` is the rules that build a workout split, `ui/workouts.js` is the Workouts page, and `lib/workouts.js` checks what gets saved.
- `addon/` is the browser add-on that swaps blocked sites for a "can wait" page. `lib/addon.js` copies it out and tells it what's blocked.
- There are no passwords or keys in here. They're kept on the PC, in Render and in Backblaze.

## Sending out an update

1. Raise `version` in `package.json`.
2. Run `node tools/release.js "What changed"`.
3. Commit and push to `main`. The app shows an Update button within 6 hours, or right away with **Settings > Check now**.
