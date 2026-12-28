# Hub

A small Windows app that shares one folder with my website. Files are scrambled
(end-to-end encrypted) before they leave the PC.

- `main.js`, `lib/`, `ui/` are the app. `boot.js` picks the newest version on the PC.
- `latest.json` is what the app reads to see if there's an update.
- There are no passwords or keys in here. They're kept on the PC, in Render and in Backblaze.

## Sending out an update

1. Raise `version` in `package.json`.
2. Run `node tools/release.js "What changed"`.
3. Commit and push to `main`. The app shows an Update button within 6 hours, or right away with **Settings > Check now**.
