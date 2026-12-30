# Time Since

How long since you last did it? A grid of buttons, each showing the days since you last tapped it.

- **Tap** a button to reset it to today. New buttons say "Never" until then. Undo appears for 8 seconds.
- **Hold** for the menu: edit, set last done, move, duplicate, delete.
- **History**, in the hold menu, shows every day it was done on a year calendar.
- **Hold and drag** to reorder within a group. Folders reorder the same way in the Library. Buttons in a folder are grouped under its heading; the rest sit at the top.
- **Back arrow**, or a swipe from the left edge, for folders and for exporting or importing your data.

It is a plain web app with no build step and no dependencies. Data stays in the browser's local storage.

## Run

    npm start   # http://localhost:8000
    npm test

To install it on a phone, host the folder on any static HTTPS host, open it in Safari and choose Share › Add to Home Screen.
Data in Safari and in the installed app are separate; use export and import to move it across.

## Files

- `store.js`: data model, dates, import and export. No DOM.
- `app.js`: screens, gestures and menus.
- `icons.js`: button icons, grouped and searchable. Mostly from Lucide and Tabler, some drawn for this app; see `THIRD_PARTY.md`.
- `palette.js`: colours, and the icons the app itself uses.
- `sw.js`: offline support. Add new files to its list.
