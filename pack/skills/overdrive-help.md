---
inclusion: manual
name: overdrive-help
description: "#overdrive-help [topic | check]: lists every command, always-on rule, hook and connection installed for this repo and for me, with one line on what each does and how to use it."
---

# #overdrive-help

Run this when I type `#overdrive-help`. Read-only: never change, enable or disable anything here.

- `#overdrive-help`: everything that's installed.
- `#overdrive-help <topic>` (for example `sql`, `meetings`, `jira`, `memory`): only what's relevant to that topic.
- `#overdrive-help check`: offer to run the setup check (step 4).

## 1. Find what's installed
Read these, in parallel. Never print the contents of a file, only what step 2 asks for.

- **Steering files:** every `.md` in this workspace's `.kiro/steering/` and in my global folder (`~/.kiro/steering/` on Mac, `%USERPROFILE%\.kiro\steering\` on Windows). From each file's front matter take `inclusion` (`always`, `manual`, `fileMatch` with its pattern), plus `name` and `description` if present. If there's no description, use the file's first heading and first sentence.
- **Hooks:** every `.json` in `.kiro/hooks/`. Take each hook's name or description, its trigger (`when.type`, and any file patterns) and whether it's enabled.
- **Connections:** the server names under `mcpServers` in `.kiro/settings/mcp.json` and `~/.kiro/settings/mcp.json`, and whether each is disabled. **Only the names.** Never show URLs with tokens, `env` values, headers or arguments: they can hold secrets.

## 2. Show it
Four groups, in this order. Leave out a group that has nothing.

```
**Commands you type**
| Command | What it does | Where |
| `#standup` | Three-line standup from commits, specs and Jira | repo |

**Always on** (loaded into every chat)
| File | What it does | Where |

**Automatic** (hooks)
| Hook | Runs when | What it does | On? |

**Connections**
| Server | Used by | On? |
```

- **Command:** a manual steering file is typed as `#<file name without .md>`. If its description shows arguments (`#meeting-notes <file>`), show them.
- **What it does:** one line, under about 15 words, from its description. Rewrite it in plain words; don't paste the description.
- **Where:** `repo` or `global` (mine, in every repo). If the same file is in both, say the repo copy wins.
- **Runs when:** in plain words: "when the agent saves a .sql file", "after each spec task", "when a chat ends".
- **Used by:** which commands need that connection, for example "atlassian: `#standup`, `#handoff`, `#ticket-to-spec`".
- Brain routines (`#brain-*`) go in Commands, grouped together at the end.
- Sort Commands by how often they're likely to be used: daily ones (`#standup`) first, setup ones (`/atlassian-setup`, `#brain-setup`) last.
- After the tables, one line: "Ask about any of these by name, for example 'how do I use #meeting-notes?'"

## 3. Spot problems, don't fix them
Under **Needs attention**, at most five lines, only for things you can see without running anything:
- a steering file with no front matter, or front matter Kiro can't read
- a hook that's disabled or isn't valid JSON
- a command that needs a connection that isn't configured (say which setup command connects it)
- an always-on file over about 2 KB, or always-on files over about 8 KB in total
- `brain-index.md` or `project-brain.md` still has `<placeholders>`: suggest `#brain-setup`

Then point to `#steering-doctor` for a full audit, if it's installed.

## 4. `#overdrive-help check`
If `.kiro/scripts/overdrive-check.sh` (Mac and Linux) or `.kiro\scripts\overdrive-check.ps1` (Windows) exists, show me the command and run it only after I say yes:
- Mac and Linux: `bash .kiro/scripts/overdrive-check.sh`
- Windows: `powershell -ExecutionPolicy Bypass -File .kiro\scripts\overdrive-check.ps1`

Summarise the result: the counts, then each FAIL and PENDING line with its fix. If the script isn't there, say it comes with any Kiro Overdrive package install.

## 5. Answering follow-ups
When I ask how to use one of these, read that file and answer from it: when to use it, what to type, what it needs, and what it will and won't do on its own. Keep it under ten lines.
