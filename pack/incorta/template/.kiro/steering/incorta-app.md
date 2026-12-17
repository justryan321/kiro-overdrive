---
inclusion: always
---

# Incorta apps: working rules

These rules apply only to `Incorta-App/`. Each folder in it is one app that runs inside Incorta:

- `Incorta/` is the copy of what is live.
- The clone is the folder beside it that also has a `package.json`. Its name is in that app's `APP-MAP.md`. All changes are made there.
- The user tries changes in `Incorta-App/Run Clone.html`, then sends them to Incorta's own AI builder as a prompt of exact edits.

If the session starts with a list of files in `Exports/` folders beyond `README.md`, a newer package is waiting. Name the app and offer once to run `/refresh-incorta-app`. Don't start it without a yes.

## When to ask

- Go ahead without asking when you read, search or compare files, edit the clone, or update its notes, map and sample data. The user's request is the yes.
- Ask first only for something big or hard to undo: deleting a page or feature the user didn't mention, replacing files during a refresh, the platform files and packages named under Rules, or a commit, push or merge.
- Ask once for the whole job, not once per file or command.

## One app at a time

- Work out which app the user means from what they said or the file they have open. If more than one could fit, ask before editing. Say which app you're changing.
- Read and edit only that app's folder. Tables, components and rules in one app say nothing about another.
- If the user wants the same change in several apps, make it in each clone separately and say that each needs its own prompt.

## Working with teammates

- Teammates share this folder through Git. Before the first edit for a new change, check the branch. If it's the main branch, suggest pulling the latest and starting a branch for this one change.
- The prompt holds everything in a clone that isn't live yet. So a branch is merged only after its change is live in Incorta and `/refresh-incorta-app` has run. If the user asks to merge sooner, say that the next person's prompt will include it.
- If a clone already differs from `Incorta/` on a new branch, say what is waiting before adding to it.
- Commit, push and merge only when the user asks.

## Rules

- Read the app's `APP-MAP.md` before changing code, and update it when pages, tables or key rules change.
- Never edit anything in an `Incorta/` folder. Only `/refresh-incorta-app` replaces it. Every prompt is worked out by comparing it with the clone.
- Do not install packages, start a dev server or run build tools. The user tests by opening `Run Clone.html` in a browser, which reads the files directly.
- Editor errors such as "Cannot find module" are expected, because packages are not installed. Don't try to fix them.
- Keep edits minimal. Don't reformat or tidy lines you are not changing, because every changed line goes into the prompt.
- Nothing checks types here, but Incorta's build does. Write strictly typed TypeScript, and match how the same component or function is already used in the app.
- Use only packages already in the app's `package.json`. Anything else has to be added in Incorta, so ask first.
- Don't edit `src/server/auth.ts` (platform-owned) or remove the login gate in `src/server.ts`. Avoid `src/server/incorta.ts`, `vite.config.ts`, `run.sh` and `bunfig.toml`. If one really must change, ask first.
- Don't edit `src/routeTree.gen.ts`, `db/snapshot.json` or `bun.lock`. They are generated. To add a page, add its file in `src/routes/`.
- Files in `src/components/` and `src/routes/` must not import from `src/server/`. Go through a server function in `src/lib/api/`.
- After every change, add an entry at the top of the list in the clone's `CHANGE-NOTES.md`: a heading with today's date and a short title, one sentence, then one short bullet per change. No file names and no paragraphs. If you adjust a change that is already listed, update its entry and date instead of adding another.
- Never put passwords, tokens or keys in any file.

## Incorta data

- All SQL goes through `sqlQuery()` in `src/server/incorta.ts`, with values passed as `$1`, `$2`.
- Quote schema and table names exactly as Incorta shows them. Cast `SUM` and `COUNT` to `::float8`, or they arrive as text.
- When you add a query on a new table, or use a new column, update that app's `Sample data/` too. Its `README.md` says how.
- Values in a `.made-up.csv` file are invented. Never draw business conclusions from them.
