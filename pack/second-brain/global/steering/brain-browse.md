---
inclusion: manual
---

# #brain-browse: see every brain on one page

Run this when I type `#brain-browse`. It builds a read-only page in my browser that shows my global brain and every project brain, with search and warnings. The page can't change anything: I make changes here in chat.

## 1. Build the page
Run this from the workspace root. Don't write or edit the page yourself.
- Mac/Linux: `python3 ~/.kiro/scripts/brain-ui.py`
- Windows: `python "$HOME\.kiro\scripts\brain-ui.py"` (if `python` isn't found, use `py -3` instead)

If more than one workspace root is open, add `--workspace <path>` once for each root.

- **Script missing:** say the Second Brain needs an update (in Kiro Overdrive, open Second Brain and use **Update**; it only adds missing files), then stop.
- **Python missing:** say `#brain-browse` needs Python 3.8 or later (python.org/downloads), then stop.

## 2. Report
Use the script's output. Keep it to six lines or fewer:
- the page's path, and whether it opened in the browser
- how many brains it found
- each "Needs attention" line, with the routine that fixes it: `#brain-setup` (placeholders), `#brain-prune` (too big, missing topic file), `#brain-review` (inbox waiting), `#brain-new-project` (repo without a brain)

Don't print brain contents, and don't fix anything now.

## 3. Changes I ask for afterwards
Every line on the page has a **Copy** button that copies its `file:line`. When I paste one with a change, for example "delete ~/code/forecast/.kiro/steering/project-brain.md:14":
- Re-read the file first. The page is a snapshot; if that line no longer says what I described, show me what's there now and ask.
- Show the change as a diff and apply it only after I say yes. My yes to a diff of a global brain file counts as permission to edit the global brain.
- If the file is in a repo that isn't open, say the change will sit uncommitted in that repo. Don't commit it.
- Never change Overdrive's routine files (`brain-*.md` routines and skills) this way.
- Afterwards, remind me that `#brain-browse` refreshes the page.
