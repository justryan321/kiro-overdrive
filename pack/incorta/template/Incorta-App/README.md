# Incorta apps

Each folder here is one Incorta app. `Run Clone.html` runs any of them in Edge or Chrome, with nothing to install.

| In each app's folder | What it is |
| --- | --- |
| `Incorta/` | Exact copy of what is live in Incorta. Never edit it. |
| The clone (its name is in `APP-MAP.md`) | The working copy. Make every change here. |
| `Sample data/` | Stands in for live Incorta tables. |
| `Exports/` | Put newer packages from Incorta here. Not shared through Git. |
| `APP-MAP.md` | Where things are in this app. |

The same steps with pictures: https://justryan321.github.io/kiro-overdrive/incorta/guide/

## First time here

Get the project from Git and open its top folder in Kiro, not this one, so the rules and commands load. You don't need to set anything up. To add another app, install **Incorta App Mirror** from Kiro Overdrive and type `/setup-incorta-app-clone`.

## Change an app

1. Pull the latest, then start a branch for this one change.
2. Open `Run Clone.html` and choose the app under **Your apps**. The first time, choose **Open Incorta-App folder** and pick this folder. Edge and Chrome then remember it, and list the apps of every `Incorta-App` folder you have opened, including apps added later.
3. Tell Kiro which app and what you want. Saved edits appear in the clone, and problems are listed at the top with the file. If the button says **Reload folder**, pick the folder again after saving.
4. Commit, and merge the latest main branch into yours.
5. Choose **Changes for Incorta**, name the change and choose **Write the Incorta prompt**. Check that the app named at the top is the right one, then paste it into that app's AI builder in Incorta.
6. In Incorta, check that the app builds without errors, then check the result with a real login and live data, then publish.
7. Export the app again, put the package in its `Exports` folder and type `/refresh-incorta-app` in Kiro.
8. Commit, push and merge your branch.

**Merge only after the change is live in Incorta and refreshed.** The prompt contains everything in the clone that isn't live yet. If unfinished work reaches the main branch, it ends up in the next person's prompt.

## What the clone can't do

| Part of the app | In the clone |
| --- | --- |
| Incorta tables | Read from `Sample data`. |
| Type errors | Not checked here. Look for errors in Incorta after the prompt is applied, before you publish. |
| Login, permissions, row security | Not tested. |
| The Incorta API client, the app's own database, packages outside Incorta's standard template | Don't run. |

Keep the repository private. It holds each app's code and any data file bundled with it.
