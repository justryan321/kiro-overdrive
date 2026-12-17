---
inclusion: manual
---

# Refresh from a newer Incorta export

Bring a newer package into one app's `Incorta/` and clone without losing work in progress. Copy files with terminal commands. Commands that compare print nothing when there is no difference.

Work out which app first. If only one app has a package waiting in its `Exports/`, use it and say so. Otherwise ask which app.

**Ask for one yes, at step 6.** Finding, unpacking, reading and comparing need no confirmation, and neither does anything in the plan after that yes. Ask again only if a file was changed in both places (step 10) or something fails.

Below, APP is that app's folder, `Incorta-App/<app name>`, and NAME is its clone's folder. Every path in the steps is inside APP, so run the commands from there. Touch no other app.

If the project uses Git, run `git status --short -- .` in APP. If it lists uncommitted work, say so in the step 6 summary and recommend committing it first, so this refresh can be undone.

1. Find the package in `Exports/`. If there are several, ask which. If there is none, ask for its path.
2. If it is a zip, unpack it inside `Exports/`:
   - Windows: `Expand-Archive -LiteralPath "Exports\PACKAGE.zip" -DestinationPath "Exports\PACKAGE"`
   - Mac: `unzip -q "Exports/PACKAGE.zip" -d "Exports/PACKAGE"`
   ROOT is the folder that directly holds `package.json` and `src`.
3. List what changed in Incorta: `git diff --no-index --name-status "Incorta" "ROOT"`. If nearly everything differs, this is probably a package from a different app. Stop and ask.
4. List what was changed here: `git diff --no-index --name-status "Incorta" "NAME"`. Ignore `CHANGE-NOTES.md`. If there is more than one clone, do this for each.
5. Sort the files from step 3:
   - **Not changed here:** take the new version into the clone, or delete it there if Incorta deleted it.
   - **Changed here, and the export matches the clone:** that change is now live. Nothing to do.
   - **Changed here, and they differ:** changed in both places. Leave the clone as it is for now.
   - Always take Incorta's version of `src/routeTree.gen.ts`, `bun.lock` and `db/snapshot.json`.
6. Show the user one short summary: what comes in, what is deleted, and what was changed in both places. Wait for a yes before replacing or deleting anything.
7. Move `Incorta` to `Backups/Incorta DATE-TIME`. Copy ROOT to `Incorta`, then remove any `node_modules`, `dist` and `.env` files from it. Don't open a `.env` file; tell the user it was there.
8. Update the clone as agreed.
9. Check: `git diff --no-index --name-status "ROOT" "Incorta"` may list only items removed in step 7.
10. For files changed in both places, show both versions and propose a merged one that keeps both changes. Show all of them together and apply them after one yes.
11. If the clone now matches `Incorta`, remove every entry from its `CHANGE-NOTES.md` and keep the comment at the top. Otherwise remove only the entries for changes that are live.
12. Update `APP-MAP.md` and `Sample data/` if pages or tables changed. Then tell the user what went live and what is still waiting to be sent. If the project uses Git, remind them to commit and merge so teammates get the new copy. Teammates only pull. They don't run this again for the same export.
