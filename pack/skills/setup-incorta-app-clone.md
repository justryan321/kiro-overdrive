---
inclusion: manual
name: setup-incorta-app-clone
description: "/setup-incorta-app-clone: turns a code package exported from Incorta into a shared folder with an untouched copy and a working clone my team can edit in Kiro, try in my browser, and send back to Incorta's AI as a prompt."
---

# /setup-incorta-app-clone

Run this when I type `/setup-incorta-app-clone` or `#setup-incorta-app-clone`. Interview me first, then add one Incorta app to my project. A project can hold several apps, so run it once for each:

```
<project>/
  .kiro/               rules and the /refresh-incorta-app command
  Incorta-App/
    Run Clone.html     runs any of the clones in a browser
    <app name>/
      Incorta/         exact copy of the package, never edited
      <clone name>/    working copy, where changes are made
      Sample data/     stands in for live Incorta tables
      Exports/         newer packages from Incorta go here
      APP-MAP.md       where things are in this app
```

All of it is meant to be committed, so teammates can pull the project and edit the same apps.

## Ground rules
- **One yes covers the build.** Create, download and copy nothing until I've confirmed the plan in step 5. After that, do everything in the plan without asking again.
- **Don't ask to look.** Reading, listing, unpacking into the temporary folder, comparing and checking never need a confirmation.
- **Ask again only for something big:** replacing or deleting anything that was in my project before, or a commit or push.
- **Keep it quiet.** Say in a line what you're doing at each stage. Put a stage's copy commands in one terminal call where you can, joined with `&&` on Mac and `;` on Windows, so Kiro's own prompt appears less often. Then run that stage's check.
- **Copy with commands.** Never copy code by reading it and writing it out again.
- **Never change another app.** Apps already in `Incorta-App` stay exactly as they are.
- **Nothing gets installed.** No Bun, npm, dev server or build tools.
- **Don't send my code anywhere.** The one exception is a Git commit or push I ask for in step 12. Never open a `.env` file or show its contents.
- **Stop on any failure.** Show the error, explain it in one line, and offer a fix or a stop. If something is blocked, don't look for another way around it.

# Update an existing project
If I type `/setup-incorta-app-clone update`, skip the interview. This brings the shared files in the open project up to date and changes no app code. If there's no `Incorta-App` folder in it, ask for the project's path.

1. Do step 6, and download both files even if `Run Clone.html` exists.
2. Compare these with the project's copies: the three files in `.kiro`, the files in `Incorta-App`, and `Run Clone.html`.
3. Tell me in one short list which will be replaced, and whether I've edited any of them. Wait for one yes.
4. Replace them. In each clone's `CHANGE-NOTES.md`, replace only the comment at the top with the one in `.incorta-mirror/template/New app/CHANGE-NOTES.md`, and keep every entry.
5. Delete `.incorta-mirror/` and tell me to reload `Run Clone.html` in the browser. Offer to commit the update.

# Interview
One question per message, and wait for my answer. If I've already told you something, don't ask it again. Never pick an answer for me.

## 1. Which package?
Ask: "What's the full path of the code package you downloaded from Incorta? The .zip or an unzipped folder is fine, for example `C:\Users\you\Downloads\application-abc.zip`."

Check that it exists.

## 2. Which project?
Ask: "Which project folder should it live in? Give me the full path of the folder your team opens in Kiro, for example `C:\Users\you\Documents\incorta-apps`. I'll put the app in an `Incorta-App` folder inside it." If the open project looks right, offer its path.

- Remove surrounding quotes and any trailing slash. Expand `~`. If it isn't a full path, ask again.
- If the folder doesn't exist, ask whether to create it or use another path.
- If the path already ends in `Incorta-App`, use the folder above it and say so.
- If `Incorta-App` already exists there, list the apps in it. This one will be added beside them.
- If `Incorta-App` directly holds a folder called `Incorta`, it has an older layout for a single app. Stop and tell me.

## 3. What is the app called?
Ask: "What is this app called in Incorta? I'll use it for the app's folder and at the top of every prompt, so a change doesn't go to the wrong app."

If that app is already in `Incorta-App`, ask which it is:

- **A newer export of the same app:** stop. Tell me to put the package in that app's `Exports` folder and type `/refresh-incorta-app`.
- **A different app:** ask for a name that tells them apart.

## 4. What should the clone be called?
Ask: "What should the clone be called? It's the folder your team will edit. It doesn't change the app's name in Incorta."

It can't be `Incorta`, `Sample data`, `Exports` or `Backups`.

For both names: letters, digits, spaces, hyphens and underscores only. If I use anything else, suggest a cleaned-up version and ask.

## 5. Confirm
Show the package, `<project>/Incorta-App/<app name>/Incorta` and `<project>/Incorta-App/<app name>/<clone name>` with the real values filled in, and any apps already there that won't be touched. If `.kiro` or `Incorta-App` already holds older copies of the shared files in step 10, say they'll be updated too. Ask for a yes, once. If I change an answer, show the plan again.

# Build
Below, PROJECT is the project folder, APP the app's name and NAME the clone's name. Work in a temporary `.incorta-mirror/` folder in the open project, so nothing unfinished reaches PROJECT. If one is left over from an earlier run, delete it. Create `.incorta-mirror/.gitignore` containing one line, `*`, so none of it is committed.

## 6. Download the template
Two files from the Kiro Overdrive site. On Windows type `curl.exe`, on Mac `curl`:

- `curl -fL -o ".incorta-mirror/template.zip" https://justryan321.github.io/kiro-overdrive/incorta/template.zip`
- `curl -fL -o ".incorta-mirror/run-clone.html" https://justryan321.github.io/kiro-overdrive/incorta/run-clone.html` (about 13 MB)

If a download is blocked, stop and give me both links so I can check with IT or download them in my browser.

Unpack the template. It creates `.incorta-mirror/template`, which holds `.kiro`, `Incorta-App` and `New app`:

- Windows: `Expand-Archive -LiteralPath ".incorta-mirror\template.zip" -DestinationPath ".incorta-mirror"`
- Mac: `unzip -q ".incorta-mirror/template.zip" -d ".incorta-mirror"`

## 7. Check the package
- If it's a zip, unpack it into `.incorta-mirror/package` the same way.
- The app root is the folder that directly holds `package.json` and `src`. It may be one level down. Call it ROOT.
- `package.json` must list `@incorta/ui` or `@incorta/auth`. If it lists neither, stop and say this doesn't look like an Incorta app.

## 8. Copy it twice
Build the app in `.incorta-mirror/template/New app`. The destination must not exist yet, or the copy ends up one folder too deep.

1. ROOT to `.incorta-mirror/template/New app/Incorta`:
   - Windows: `Copy-Item -LiteralPath "ROOT" -Destination ".incorta-mirror\template\New app\Incorta" -Recurse -Force`
   - Mac: `cp -R "ROOT" ".incorta-mirror/template/New app/Incorta"`
2. If that copy holds `node_modules`, `dist`, `.git` or any `.env` file, remove them from it. Tell me if there was a `.env` file, because it can hold secrets.
3. `.incorta-mirror/template/New app/Incorta` to `.incorta-mirror/template/New app/NAME`, the same way.
4. Move `.incorta-mirror/template/New app/CHANGE-NOTES.md` into `.incorta-mirror/template/New app/NAME`.

Check the copies. These print nothing when there's no difference. The first may list only what you removed, the second only `CHANGE-NOTES.md`:

- `git diff --no-index --name-status "ROOT" ".incorta-mirror/template/New app/Incorta"`
- `git diff --no-index --name-status ".incorta-mirror/template/New app/Incorta" ".incorta-mirror/template/New app/NAME"`

Use the two names for folders only. Don't rename anything inside the code, because that would end up in the prompt for Incorta.

## 9. Describe the app
Read the code in the clone's `src` and write `.incorta-mirror/template/New app/APP-MAP.md`, one page at most:

- The app's name, the clone's name, and what the app shows in two sentences.
- A table of each page, tab and main feature with the files behind it.
- Where the data comes from: each Incorta table and the file that queries it, and any data file bundled with the app.
- Key rules and thresholds someone is likely to want changed, with their file.

Then find every Incorta table the app's SQL reads, including names held in constants. For each, write a made-up file in `.incorta-mirror/template/New app/Sample data/`, following the `README.md` there. If the app has no SQL, skip this.

## 10. Put it in place
**Shared files.** The same for every app: the three files in `.incorta-mirror/template/.kiro` to the same places in `PROJECT/.kiro`, the files in `.incorta-mirror/template/Incorta-App` to `PROJECT/Incorta-App` (two start with a dot), and `.incorta-mirror/run-clone.html` to `PROJECT/Incorta-App/Run Clone.html`. Create folders if needed. Replace an older copy only if the plan I confirmed said so. Never replace or remove anything else in `PROJECT/.kiro`.

**The app.** `PROJECT/Incorta-App/APP` must not exist yet:

- Windows: `Copy-Item -LiteralPath ".incorta-mirror\template\New app" -Destination "PROJECT\Incorta-App\APP" -Recurse -Force`
- Mac: `cp -R ".incorta-mirror/template/New app" "PROJECT/Incorta-App/APP"`

Check it: `git diff --no-index --name-status ".incorta-mirror/template/New app" "PROJECT/Incorta-App/APP"` must print nothing.

If a copy is blocked, stop. Tell me the finished app is in `.incorta-mirror/template/New app` and offer a different project folder. Otherwise delete `.incorta-mirror/`.

## 11. Check that teammates will get all of it
Skip this and step 12 if PROJECT isn't in a Git repo, and tell me to put it in a private one to share it.

Run `git -C "PROJECT" status --short --ignored -- .kiro Incorta-App`. Lines starting with `!!` won't reach teammates. Nothing in `.kiro` or in the two copies should be listed that way. If something is, show me which ignore rule does it (`git -C "PROJECT" check-ignore -v "FILE"`) and suggest a fix.

## 12. Share it
1. Show `git -C "PROJECT" remote -v` and tell me the folder holds the app's code and any data file bundled with it. Name those data files and their size. Ask one question: is the repo private, may everyone with access see that data, and should you commit? If I'm not sure, don't commit.
2. After a yes, commit only what this added: `.kiro/steering/incorta-app.md`, `.kiro/steering/refresh-incorta-app.md`, `.kiro/hooks/find-new-exports.json` and `Incorta-App`. Follow the project's own branch and commit rules.
3. Push only if I ask.

## 13. Wrap up
Tell me:

- Where the app is, and to open the project folder in Kiro from now on, not `Incorta-App`, so the rules load. `Incorta-App/README.md` covers making a change, writing the Incorta prompt and refreshing from a newer export. The same steps with pictures are at https://justryan321.github.io/kiro-overdrive/incorta/guide/.
- To see the clone, open `Incorta-App/Run Clone.html` in Edge or Chrome and choose the app under **Your apps**. If it isn't listed, choose **Open Incorta-App folder** and pick that folder once: the browser remembers it, and from then on every app in it, including ones added later, appears in that one list, along with apps from other projects' `Incorta-App` folders.
- What teammates do: pull the project and open it in Kiro. They don't run this command or install anything. It's only for adding another app.
- Which tables have made-up data, and that a real export replaces it on my computer only (see `Sample data/README.md`).
- Anything that won't work in the clone: code that uses `incorta.forRequest` or `incorta.forSession`, the app's own database (`src/server/db`), or a package that `Run Clone.html` reports as missing.
