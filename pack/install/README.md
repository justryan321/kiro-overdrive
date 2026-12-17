# Kiro Overdrive: install reference

A steering, skills and hooks pack that makes Kiro more consistent and faster in any project. New here? Start with [`docs/SETUP.md`](../../docs/SETUP.md).

## Packages

Packages are cumulative: each one includes everything in the one before it.

| Package | Adds | Total |
|---|---|---|
| `starter` | `file-header-on-create.json`, `standup.md`, Meeting Notes (`meeting-notes.md` + `meeting-knowledge.md` + `meeting-knowledge-on-create.json`), Second Brain, Changelog and Docs (`changelog.md` + `docs-reminder-on-stop.json` + `changelog-check-on-start.json`), `overdrive-help.md`, `onboard.md` | 7 items, 23 files |
| `intermediate` | SQL Review (`sql-review.md` + `sql-check-on-save.json`), Databricks Setup (`databricks-setup.md`), Atlassian Setup (`atlassian-setup.md`) | 10 items |
| `all` (default) | Same as `intermediate` | 10 items |

The Kiro Overdrive directory app shows the same packages with a reason for each item, and an install command for each package.

## What's in the pack

### Skills (type `#name` in chat)
| Skill | What it does | Needs |
|---|---|---|
| `#overdrive-help [topic \| check]` | Lists every command, always-on rule, hook and connection in the repo and your global folder, one line each; `check` runs the setup check after you say yes. | none |
| `#onboard [business \| <area>]` | A tour for anyone new to the repo or taking it over: business context from `meeting-notes/` first (owners, decisions and why, business terms, open questions), then how to run it, the layout, rules and what's moving. Read-only. | git; Meeting Notes and Second Brain optional |
| `#standup` | Three-line standup from your commits, decisions log, specs and Jira. | git; Atlassian MCP optional |
| `#meeting-notes <file>` | Teams or Slack transcript → to-dos, decisions, project- and global-brain entries in `meeting-notes/`, with the original kept in `meeting-notes/original-meeting-notes/`. | Second Brain (in Starter) |
| `#meeting-knowledge [rebuild]` | Keeps `meeting-notes/knowledge.md`: one file with the decisions in force, definitions, owners, open questions and a timeline merged across every meeting summary. A hook runs it for each new summary; type it to catch up on summaries you added by hand, or `rebuild` to start over. | `#meeting-notes` summaries |
| `#sql-review` | Reviews SQL for wrong numbers, with rewrites and read-only verification queries. | none |
| `/atlassian-setup` (or `#atlassian-setup`) | Connects Jira and Confluence through Atlassian's official remote MCP server (`https://mcp.atlassian.com/v2/mcp`) with OAuth, runs a read-only test, and auto-approves only read tools. Writes to your personal `~/.kiro/settings/mcp.json`. | Atlassian Cloud site; Node.js 18+ only for the fallback |
| `/databricks-setup` (or `#databricks-setup`) | Installs the Databricks AI Dev Kit, signs you in with OAuth, connects the Databricks MCP server and runs a test SQL file from chat. Shows every command and waits for your OK. | Databricks workspace access; git; the walkthrough installs the CLI and `uv` if missing |
| `/setup-incorta-app-clone` (or `#setup-incorta-app-clone`) | Adds an Incorta app to a project: an untouched copy of its code package and a clone the team edits in Kiro and tries in a browser. Asks for the package, the project, the app's name and the clone's name. Run it once per app. **In no package:** install it from Explore in the app. | git; Edge or Chrome |
| `#changelog` | Merged PRs → `CHANGELOG.md` section + Teams post. | git; `gh` optional |

### Hooks (automatic)
| File | Trigger | What it does |
|---|---|---|
| `hooks/sql-check-on-save.json` | File save, `*.sql` | Quick high-severity SQL check. If `databricks-setup.md` is installed and Databricks isn't set up for Kiro yet, also suggests `/databricks-setup` once per chat. Silent when there's nothing to report. |
| `hooks/file-header-on-create.json` | File create, `*.py`, `*.sql`, `*.ipynb` | Adds a standard header (purpose, owner, inputs, outputs, ticket). |
| `hooks/meeting-knowledge-on-create.json` | File create, `meeting-notes/YYYY-MM-DD-*.md` | Merges the new meeting summary into `meeting-notes/knowledge.md` (newest meeting wins; superseded decisions and answered questions move to their own sections). |
| `hooks/docs-reminder-on-stop.json` | Agent stop | Flags docs the changes made stale; after a merge in the chat, drafts the `#changelog` section and waits for your OK. |
| `hooks/changelog-check-on-start.json` | Session start | Looks for PRs merged since the newest `CHANGELOG.md` entry (including ones merged on GitHub). If there are any, drafts the `#changelog` section and waits for your OK; say skip to stop it asking about those PRs. Silent when there's nothing new. |

File hooks fire on the agent's edits, not on your own edits in the editor.

### Second brain
Your global brain (`brain-index.md` plus eight `#brain-*` routines, including `#brain-recall` to find what it knows with sources, `#brain-share` to turn it into a page or a teammate's starter brain, and `#brain-browse` to see every brain on one read-only page, built by `~/.kiro/scripts/brain-ui.py`) and a brain per repo (`project-brain.md`, `decisions-log.md`, and a capture hook). See [`second-brain/README.md`](../second-brain/README.md).

## Installer options

**Windows:** `.\install\install.ps1 -Repo <path> [-Package starter|intermediate|all] [-Force] [-DryRun]`
**macOS/Linux:** `./install/install.sh --repo <path> [--package …] [--force] [--dry-run]`

| Option | Effect |
|---|---|
| `-Repo` / `--repo` | Required. The repo to install into (`<repo>/.kiro/`). |
| `-Package` / `--package` | `starter`, `intermediate` or `all` (default, the same as `intermediate`). |
| `-Force` / `--force` | Overwrite pack files that already exist. Brain notes are still kept. |
| `-DryRun` / `--dry-run` | List what would be added, skipped or kept, and write nothing. |
| `-NoCheck` / `--no-check` | Don't run the setup check at the end. The check script is still copied so you can run it later. |

Where files go:
- Repo files → `<repo>/.kiro/steering/` and `<repo>/.kiro/hooks/`. Committing them is optional; it lets anyone else who works in the repo skip the install.
- Global brain → `%USERPROFILE%\.kiro\steering\` (Windows) or `~/.kiro/steering/` (macOS/Linux). These stay personal.

Old files: when a newer version replaces a file (for example, `databricks-setup-nudge.json` was merged into `sql-check-on-save.json`), the installer looks for the old file and, if it's there, renames it to `<name>.bak` so Kiro stops loading it. It prints a `remove` line with the reason, and `-DryRun` / `--dry-run` shows what it would remove. Delete the `.bak` once you don't need it.

## After installing
The installer ends with a **setup check** of everything it installed, so you don't have to check by hand. Each line is one of:

| Result | Meaning |
|---|---|
| `PASS` | Confirmed working. |
| `PENDING` | A step only you can do in Kiro; the line says which. It doesn't fail the install. |
| `FAIL` | Missing or broken. The line ends with the fix after `->`, and the installer exits with 1. |
| `INFO` | Something optional, such as the GitHub CLI. Never counted. |

What it checks, per tool: each file is in place and steering files have front matter Kiro can read; each hook file is valid JSON with known triggers and its hooks are on; old replaced files are gone; and the tool's own needs. For tools that read git history, it checks git is installed and the folder is a repo. For Second Brain, it checks the placeholders are filled in. For the setup skills, it looks for the `atlassian` / `databricks` MCP entries (an old Atlassian v1 address fails), a Databricks profile, and so on. The full list for each tool is on its Install tab in the app.

Setup is complete when it says **Setup complete: all N checks passed.** To get there:
1. Open the repo in Kiro, start a new chat and type `#brain-setup`.
2. Intermediate: type `/atlassian-setup`, and `/databricks-setup` if you use Databricks.
3. Re-run the check from the repo root: `bash .kiro/scripts/overdrive-check.sh` (Windows: `powershell -ExecutionPolicy Bypass -File .kiro\scripts\overdrive-check.ps1`). It changes nothing. It remembers which tools you installed in `.kiro/scripts/overdrive-tools`, so a tool whose files go missing still fails. Delete a line there if you remove a tool on purpose.
4. Optional: if others work in this repo too, commit `<repo>/.kiro/` so they get the pack on their next pull.

## Troubleshooting
- **Atlassian tools stopped working.** Setups on `https://mcp.atlassian.com/v1/sse` stopped working after 30 June 2026. Run `/atlassian-setup` to switch to v2.
- **A hook doesn't appear or never fires.** Trigger names have changed across Kiro versions. These files use `PreToolUse`, `PostFileSave`, `PostFileCreate`, `Stop` and `PostTaskExecution`. If your version rejects one, ask Kiro to "create a hook from `.kiro/hooks/<file>.json`" and it will rewrite it in the format your version expects. The setup check flags hook files that don't parse.
- **`/databricks-setup` keeps getting suggested.** The SQL quick check looks for a profile in `~/.databrickscfg` and a `databricks` server in `.kiro/settings/mcp.json` (project or `~/.kiro/`). Finish `/databricks-setup`, or delete `.kiro/steering/databricks-setup.md` if you don't use Databricks.
- **Too chatty.** Set `"enabled": false` on a hook rather than deleting it.
- **Custom agents ignore all this.** Add `"resources": ["file://.kiro/steering/**/*.md"]` to the agent config.

## Keep it small
Always-on files load into every request: `brain-index.md` and `project-brain.md` (~2 KB each). Keep the total under about 8 KB; `#overdrive-help` warns when you go over.
