---
inclusion: manual
---

# /incorta-schema-package

Zip a business schema's `package/` folder into a package Incorta can import, after checking it and showing what changed since the export. The package comes from `/incorta-schema-extract`, which unpacks a business schema export into `Incorta/Schema/business/<schema>/package/`.

**Importing replaces the schema in Incorta** (with **Overwrite existing business schema** ticked). This command only writes the zip. Never import it into Incorta, call an Incorta API, or upload it anywhere: the user does that.

The work is done by `~/.kiro/scripts/incorta_schema_extract.py`, installed with `/incorta-schema-extract`. Run it from the project root:

- Mac/Linux: `python3 ~/.kiro/scripts/incorta_schema_extract.py <action> ...`
- Windows: `python "$HOME\.kiro\scripts\incorta_schema_extract.py" <action> ...` (if `python` isn't found, use `py -3` instead)

Below, `SCRIPT` stands for the right one of these. Put paths in double quotes. Follow the steps in order and wait for the user wherever a step says to ask. Running `packages`, `check` and `places` needs no confirmation.

## Editing a package (before or between runs)

When the user asks you to change a business view, edit `package/schemas/<id>_schema.xml`, never `original/` or the `.sql` files, which are rebuilt from the package.

- Each `<column>` has a `name`, a `label`, a `function` (`dimension`, `measure` or `key`), `type="null"`, and either `source="schema.table.column"` or `formula="..."`, never both. A `<defaultFormat>` inside it sets the number or date format.
- Inside `formula="..."`, Incorta writes a new line as `&#xa;` and a tab as `&#x9;`. Keep them. If you type real line breaks instead, the packager turns them back into those codes.
- Escape `&` as `&amp;`, `<` as `&lt;` and `"` as `&quot;` inside attribute values. Text in formulas uses single quotes: `'weekly'`.
- Formulas refer to columns by their full name: `<physical schema>.<table>.<column>`, or `<this schema>.<view>.<column>` for the view's own columns.
- A new view needs a unique `name` and the next free `viewOrder`.
- After editing, run `SCRIPT check <schema>` and fix any errors before packaging.

## 1. Pick the schema

Run `SCRIPT packages`. It lists the business schemas in this project that have a package, with `changes` since the export.

- None: say `/incorta-schema-extract` needs to unpack a business schema export first. Then stop.
- One: use it, and say which.
- Several: list them, with how many changes each has, and ask which one.

## 2. Check it

Run `SCRIPT check <schema>`. It returns `errors`, `warnings`, `notes`, `variables` and `changes`.

- `errors`: list them all and stop. Offer to fix them in `package/`, then run `check` again. Don't package while there are errors.
- `warnings`: list them. They don't block packaging, but each one may mean Incorta rejects the import or shows something unexpected.
- `notes`: mention them briefly (dashboard variables the formulas use, schemas whose columns couldn't be checked, line breaks that will be turned into Incorta's codes).

## 3. Show what changed and confirm

List `changes` in plain words, grouped by view. If it's empty, say the package is the export as it is, so importing it changes nothing in Incorta.

Then say that importing replaces `<schema>` in Incorta with this package, and ask: "Package this for import?" Stop if the user says no.

## 4. Ask where to save the zip

Run `SCRIPT places <schema>`. It gives the user's real `downloads` and `desktop` folders (including a Desktop moved to OneDrive on Windows), the `project` folder (`Incorta/Schema/business/<schema>/dist/`) and `last`, the place picked last time.

Ask where to save it, offering **Downloads**, **Desktop**, **This project** and **Another folder**, each with its path. Put `last` first and say it was used last time. For another folder, ask for the path. It must already exist.

## 5. Write the zip

Run `SCRIPT package <schema> --dest <downloads|desktop|project|"<folder path>">`.

- If it reports `exists`, a zip with that name is already there. Ask whether to **replace** it or **keep both**, then run again with `--if-exists replace` or `--if-exists number`.
- If it reports `missing_folder`, the folder isn't there. Ask for another place.
- If it reports `errors`, the package changed since step 2. Show them and go back to step 2.

Writing outside the project may make Kiro ask for permission. That's expected.

## 6. Summarize

Show what the script printed: the full path of the zip, the files in it, the changes, and anything worth checking. Then explain the import:

1. In Incorta, select **Business Schema** in the navigation bar, then **+ New → Import Business Schema**. This needs the Schema Manager or SuperRole role.
2. Tick **Overwrite existing business schema**, so the import replaces `<schema>`.
3. Drag the zip into the dialog (or click to pick it).
4. In **Import Results**, the status should be **Overwritten**. **Failed** shows the reason; bring it back here.
5. Open the business views in Incorta and check the changed columns.
6. Export the schema again (**⋮ → Export** on its row) and run `/incorta-schema-extract` on it, so this project matches what's live.

## Rolling back an import

If an import went wrong, `SCRIPT package <schema> --dest <place> --from original` zips the files exactly as they were exported (`<schema>_original.zip`). Importing that puts the schema back as it was at the last export. Ask where to save it as in step 4.

## If something is missing

- **Script missing, or it doesn't know `packages`:** say this needs the latest Incorta Schema Extract, and that **Update** in Kiro Overdrive (or installing it again) adds it. Then stop.
- **Python missing:** say it needs Python 3.8 or later (python.org/downloads), and stop. Don't build the zip by hand: the check and the exact file layout matter for the import.
