# Activity

A personal activity tracker with an Apple-like interface. Log anything you want to keep — water, pages, minutes, workouts — and see how it adds up by day, week, month, and year.

The app is a static site. There is no build step and no server. Open `index.html` in a browser, or host this folder on GitHub Pages.

**Live site (after GitHub Pages is enabled on `main`):** https://ljjbill.github.io/activity-tracker/

## What you can do

- **Create an activity** with a name, an optional unit (glasses, minutes, pages…), an icon, and a color. Rename it, archive it, or delete it. Deleting asks you to confirm, because that also removes its entries.
- **Log quickly.** Each activity has an Add 1 button. **Log** lets you set a custom amount, date, time (defaulting to now), and an optional note. Past entries can be edited or deleted. A deleted entry can be undone for a few seconds.
- **Trends.** Open an activity and switch **Day / Week / Month / Year**.
  - Day: the last 7 days
  - Week: the last 12 weeks (weeks follow your device’s locale, Sunday or Monday)
  - Month: the last 12 months
  - Year: the last 5 years
  - The chart shows the total in each bucket. Summary numbers cover the total, daily average, current streak, and change versus the previous period of the same length. Use the arrows to move back through older periods, or **Today** to jump back.
- **Home.** Activity cards show today’s total and a 7-day sparkline. Archived activities sit in their own list.
- **Appearance.** The app follows the system light or dark setting. Settings can pin Light or Dark.
- **Backup.** Data lives in this browser only (`localStorage`). Use Settings to share or download JSON, copy JSON, download CSV, or import a JSON backup (merge or replace). Export before clearing website data or moving phones.

## Add to your iPhone home screen

1. Open https://ljjbill.github.io/activity-tracker/ in Safari.
2. Tap the Share button, then **Add to Home Screen**.
3. The icon is the activity rings mark, and the name under it is **Activity**.
4. Launching it from the home screen opens the app standalone, without Safari’s toolbar. The layout uses the full screen and pads for the notch and the home indicator.

Assets use relative paths, so the same files work at the `/activity-tracker/` subpath, at the root of a host, and when you open `index.html` from disk.

## Your data stays on the device

Nothing is uploaded. Entries are stored in the browser that created them (the site’s origin, or the file you opened). Refreshing does not clear them. They are not shared across phones, browsers, or private-browsing sessions. A backup file is the way to keep a copy or move them.

After the site has loaded once over the network, a service worker stores the app shell so it can open again offline. Opening the files directly from disk also works offline; a service worker is not used for `file://`.

## GitHub Pages

The site is meant to be published from the repository root (no build).

1. On GitHub, open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Set the branch to **main** and the folder to **/ (root)**.
4. Save. After the deployment finishes, the app is at:

   https://ljjbill.github.io/activity-tracker/

`index.html` is the entry point. `.nojekyll` tells GitHub Pages to serve the files as-is instead of running Jekyll.

## Files

| File | Role |
| --- | --- |
| `index.html` | Page, home-screen meta tags, theme bootstrap |
| `styles.css` | Layout, light and dark themes, safe areas |
| `app.js` | Activities, charts, storage, import and export |
| `manifest.json` | Web app manifest (`display: standalone`) |
| `sw.js` | Offline cache for http(s) |
| `apple-touch-icon.png` | Home screen icon |
| `icons/` | Manifest icons, including a maskable icon |
