# Kiro Overdrive: install reference

A steering, skills and hooks pack that makes Kiro safer, more consistent and faster in any project. New here? Start with [`docs/SETUP.md`](../../docs/SETUP.md).

## Packages

Packages are cumulative: each one includes everything in the one before it.

| Package | Adds | Total |
|---|---|---|
| `starter` | Guardian (`no-surprises.md` + `destructive-guard.json` + `guardian-scan.json` + `scripts/guardian.py`, plus a git pre-commit hook), `file-header-on-create.json`, `standup.md`, Meeting Notes (`meeting-notes.md` + `meeting-knowledge.md` + `meeting-knowledge-on-create.json`), Second Brain, Changelog and Docs (`changelog.md` + `docs-reminder-on-stop.json`), `overdrive-help.md`, `onboard.md`, `explain-this.md` | 9 items, 25 files |
| `intermediate` | SQL Review (`sql-review.md` + `sql-check-on-save.json`), Databricks Setup (`databricks-setup.md`), Atlassian Setup (`atlassian-setup.md`) | 12 items |
| `advanced` | Repo Hygiene (`steering-doctor.md` + `future-purge.md`), `handoff.md`, `metric-align.md` | 15 items |
| `all` (default) | Advanced + Response Style, your personal files: `explain-mode.md`, `brief-mode.md` | 16 items |

The Kiro Overdrive directory app shows the same packages with a reason for each item, and an install command for each package.

## What's in the pack

### Steering (rules)
| File | Loads | What it does |
|---|---|---|
| `steering/no-surprises.md` | always | Hard safety rails: no destructive SQL, file, git or prod actions, no secrets, nothing posted without a yes. Beats every other file. |
| `steering/explain-mode.md` | `#explain-mode` | Explains the plan and risk before each change, and what it did after. Personal. |
| `steering/brief-mode.md` | `#brief-mode` | Speed mode: answer first, five lines or fewer, no narration. Never shortens safety confirmations. Personal. |

### Skills (type `#name` in chat)
| Skill | What it does | Needs |
|---|---|---|
| `#overdrive-help [topic \| check]` | Lists every command, always-on rule, hook and connection in the repo and your global folder, one line each; `check` runs the setup check after you say yes. | none |
| `#onboard [business \| <area>]` | A tour for anyone new to the repo or taking it over: business context from `meeting-notes/` first (owners, decisions and why, business terms, open questions), then how to run it, the layout, rules and what's moving. Read-only. | git; Meeting Notes and Second Brain optional |
| `#explain-this [simple]` | Plain-language walkthrough of selected code, a file or a pasted snippet: grain and steps for SQL, inputs, outputs and side effects for Python. Never edits. | none; Databricks MCP optional |
| `#standup` | Three-line standup from your commits, decisions log, specs and Jira. | git; Atlassian MCP optional |
| `#meeting-notes <file>` | Teams or Slack transcript → to-dos, decisions, project- and global-brain entries in `meeting-notes/`, with the original kept in `meeting-notes/original-meeting-notes/`. | Second Brain (in Starter) |
| `#meeting-knowledge [rebuild]` | Keeps `meeting-notes/knowledge.md`: one file with the decisions in force, definitions, owners, open questions and a timeline merged across every meeting summary. A hook runs it for each new summary; type it to catch up on summaries you added by hand, or `rebuild` to start over. | `#meeting-notes` summaries |
| `#ticket-to-spec PROJ-123` | Jira issue → Kiro spec, each requirement traced to an acceptance criterion. | Atlassian MCP |
| `#sql-review` | Reviews SQL for wrong numbers, with rewrites and read-only verification queries. | none |
| `#handoff` | State-of-the-work doc before PTO or reassignment. | git; Atlassian MCP optional |
| `/atlassian-setup` (or `#atlassian-setup`) | Connects Jira and Confluence through Atlassian's official remote MCP server (`https://mcp.atlassian.com/v2/mcp`) with OAuth, runs a read-only test, and auto-approves only read tools. Writes to your personal `~/.kiro/settings/mcp.json`. | Atlassian Cloud site; Node.js 18+ only for the fallback |
| `/databricks-setup` (or `#databricks-setup`) | Installs the Databricks AI Dev Kit, signs you in with OAuth, connects the Databricks MCP server and runs a test SQL file from chat. Shows every command and waits for your OK. | Databricks workspace access; git; the walkthrough installs the CLI and `uv` if missing |
| `#changelog` | Merged PRs → `CHANGELOG.md` section + Teams post. | git; `gh` optional |
| `#steering-doctor` | Audits steering and hooks for conflicts, bloat and stale references. | none |
| `#metric-align <metric>` | Finds every definition of a metric across repos, Databricks, Confluence and Excel, and shows where they disagree. | `.kiro/metric-sources.md`; MCPs and `gh` optional |
| `#future-purge` | Parks unused files for 14 days, restores anything used, deletes what expired, only with your approval. | git |

### Hooks (automatic)
| File | Trigger | What it does |
|---|---|---|
| `hooks/destructive-guard.json` | Pre Tool Use (shell, MCP SQL tools) | Stops before destructive commands or SQL writes and asks you. |
| `hooks/guardian-scan.json` | Pre Tool Use, Post Tool Use (all tools), Stop, Post Task Execution, Session Start | Runs `scripts/guardian.py`. Before a tool call it hard-blocks (exit 2) secrets in any input, opening secret files, catastrophic or hook-skipping shell commands, and commits or pushes that carry secrets. After a tool call, at the end of a turn and after spec tasks it reports secrets in touched files, output and uncommitted changes. At session start it reminds you if the commit scan isn't installed. Needs Python 3.8+. |
| `hooks/sql-check-on-save.json` | File save, `*.sql` | Quick high-severity SQL check. If `databricks-setup.md` is installed and Databricks isn't set up for Kiro yet, also suggests `/databricks-setup` once per chat. Silent when there's nothing to report. |
| `hooks/file-header-on-create.json` | File create, `*.py`, `*.sql`, `*.ipynb` | Adds a standard header (purpose, owner, inputs, outputs, ticket). |
| `hooks/meeting-knowledge-on-create.json` | File create, `meeting-notes/YYYY-MM-DD-*.md` | Merges the new meeting summary into `meeting-notes/knowledge.md` (newest meeting wins; superseded decisions and answered questions move to their own sections). |
| `hooks/docs-reminder-on-stop.json` | Agent stop | Flags docs the changes made stale; suggests `#changelog` after a merge. |

File hooks fire on the agent's edits, not on your own edits in the editor.

### Second brain
Your global brain (`brain-index.md` plus eight `#brain-*` routines, including `#brain-recall` to find what it knows with sources, `#brain-share` to turn it into a page or a teammate's starter brain, and `#brain-browse` to see every brain on one read-only page, built by `~/.kiro/scripts/brain-ui.py`) and a brain per repo (`project-brain.md`, `decisions-log.md`, and a capture hook). See [`second-brain/README.md`](../second-brain/README.md).

## Installer options

**Windows:** `.\install\install.ps1 -Repo <path> [-Package starter|intermediate|advanced|all] [-Personal] [-Force] [-DryRun]`
**macOS/Linux:** `./install/install.sh --repo <path> [--package …] [--personal] [--force] [--dry-run]`

| Option | Effect |
|---|---|
| `-Repo` / `--repo` | Required. The repo to install into (`<repo>/.kiro/`). |
| `-Package` / `--package` | `starter`, `intermediate`, `advanced` or `all` (default). |
| `-Personal` / `--personal` | Also install the personal files into your global folder. Automatic with `all`. |
| `-Force` / `--force` | Overwrite pack files that already exist. Brain notes are still kept. |
| `-DryRun` / `--dry-run` | List what would be added, skipped or kept, and write nothing. |
| `-NoGitHook` / `--no-git-hook` | Don't add Guardian's git pre-commit secret scan to `<repo>/.git/hooks/`. |
| `-NoCheck` / `--no-check` | Don't run the setup check at the end. The check script is still copied so you can run it later. |

Where files go:
- Repo files → `<repo>/.kiro/steering/` and `<repo>/.kiro/hooks/`. Committing them is optional; it lets anyone else who works in the repo skip the install.
- Guardian's scanner → `<repo>/.kiro/scripts/guardian.py`. The installer also adds its git pre-commit hook in `<repo>/.git/hooks/pre-commit`. Git never commits hooks, so if you share `.kiro/` by committing it, each other clone needs the hook once: `python3 .kiro/scripts/guardian.py install-git-hook` (Windows: `python …`). An existing pre-commit hook is never overwritten; you get the line to add instead.
- Global brain and personal files → `%USERPROFILE%\.kiro\steering\` (Windows) or `~/.kiro/steering/` (macOS/Linux). These stay personal.

Old files: when a newer version replaces a file (for example, `databricks-setup-nudge.json` was merged into `sql-check-on-save.json`), the installer looks for the old file and, if it's there, renames it to `<name>.bak` so Kiro stops loading it. It prints a `remove` line with the reason, and `-DryRun` / `--dry-run` shows what it would remove. Delete the `.bak` once you don't need it.

## After installing
The installer ends with a **setup check** of everything it installed, so you don't have to check by hand. Each line is one of:

| Result | Meaning |
|---|---|
| `PASS` | Confirmed working. |
| `PENDING` | A step only you can do in Kiro; the line says which. It doesn't fail the install. |
| `FAIL` | Missing or broken. The line ends with the fix after `->`, and the installer exits with 1. |
| `INFO` | Something optional, such as the GitHub CLI. Never counted. |

What it checks, per tool: each file is in place and steering files have front matter Kiro can read; each hook file is valid JSON with known triggers and its hooks are on; old replaced files are gone; and the tool's own needs. For Guardian, that's git and Python 3.8+, the pre-commit hook, the Python command in its hooks, and a selftest that blocks a fake secret and `sudo`. For Second Brain, it checks the placeholders are filled in. For the setup skills, it looks for the `atlassian` / `databricks` MCP entries (an old Atlassian v1 address fails), a Databricks profile, and so on. The full list for each tool is on its Install tab in the app.

Setup is complete when it says **Setup complete: all N checks passed.** To get there:
1. Open the repo in Kiro and start a new chat. Guardian's hooks leave a marker in `.git/` when they run, which the check looks for.
2. Type `#brain-setup` in that chat.
3. Intermediate and up: type `/atlassian-setup`, and `/databricks-setup` if you use Databricks.
4. Re-run the check from the repo root: `bash .kiro/scripts/overdrive-check.sh` (Windows: `powershell -ExecutionPolicy Bypass -File .kiro\scripts\overdrive-check.ps1`). It changes nothing. It remembers which tools you installed in `.kiro/scripts/overdrive-tools`, so a tool whose files go missing still fails. Delete a line there if you remove a tool on purpose.
5. Advanced: type `#steering-doctor` once to confirm nothing conflicts, and `#metric-align` once to create `.kiro/metric-sources.md`.
6. Optional: if others work in this repo too, commit `<repo>/.kiro/` so they get the pack on their next pull.

## Routines
- **Weekly (Friday):** `#future-purge`. Kiro has no scheduler, so the 14-day expiry is enforced the next time someone runs it; a weekly run keeps parked files from lingering much past 14 days.
- **Before publishing a number** or when two reports disagree: `#metric-align <metric>`.

## Troubleshooting
- **Guardian blocked something I meant to do.** Hard blocks can't be approved from chat, on purpose. Run the command yourself in a terminal. For a false positive in a file, add `guardian:allow` to that line.
- **Guardian hooks fail with "python3 not found" (Windows) or never fire.** The Windows installer writes `python` into `guardian-scan.json`; if you copied files by hand, change `python3` to `python`. Check Python with `python --version`. If a trigger isn't recognised, ask Kiro to recreate the hooks from `.kiro/hooks/guardian-scan.json` in the format your version expects.
- **A commit stops with "Guardian blocked this commit".** The staged changes hold a likely secret or a secret file such as `.env`. Remove it, move the value to an environment variable, add the file to `.gitignore`, and commit again. If a secret was already pushed, rotate it: removing it from the code isn't enough.
- **Atlassian tools stopped working.** Setups on `https://mcp.atlassian.com/v1/sse` stopped working after 30 June 2026. Run `/atlassian-setup` to switch to v2.
- **A hook doesn't appear or never fires.** Trigger names have changed across Kiro versions. These files use `PreToolUse`, `PostFileSave`, `PostFileCreate`, `Stop` and `PostTaskExecution`. If your version rejects one, ask Kiro to "create a hook from `.kiro/hooks/<file>.json`" and it will rewrite it in the format your version expects. `#steering-doctor` flags hook files that don't parse.
- **The MCP SQL guard never fires.** Its matcher looks for MCP tool IDs containing sql, statement, query or execute. Ask Kiro for your Databricks MCP server's tool names and adjust the `matcher`.
- **`/databricks-setup` keeps getting suggested.** The SQL quick check looks for a profile in `~/.databrickscfg` and a `databricks` server in `.kiro/settings/mcp.json` (project or `~/.kiro/`). Finish `/databricks-setup`, or delete `.kiro/steering/databricks-setup.md` if you don't use Databricks.
- **Too chatty.** Set `"enabled": false` on a hook rather than deleting it.
- **Custom agents ignore all this.** Add `"resources": ["file://.kiro/steering/**/*.md"]` to the agent config.
- **Something broke after `#future-purge`.** That file was used after all. Type `#future-purge restore <path>`, and `#future-purge keep <path>` if it should never be flagged again.

## Keep it small
Always-on files load into every request: `no-surprises.md` (~3 KB) and `brain-index.md` and `project-brain.md` (~2 KB each). Keep the total under about 8 KB; `#steering-doctor` warns when you go over.
