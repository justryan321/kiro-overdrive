#!/usr/bin/env bash
# Kiro Overdrive setup check (macOS/Linux). Checks only the tools installed here. It changes nothing, except to
# remember which tools were installed, in .kiro/scripts/overdrive-tools (delete a line there if you remove a tool).
# Generated from app/public/data/entries.json by tools/build_checks.mjs. Don't edit by hand: run npm run sync.
#   bash .kiro/scripts/overdrive-check.sh                       check every Kiro Overdrive tool found here
#   bash .kiro/scripts/overdrive-check.sh --package starter     expect a whole package (starter, intermediate, advanced, all)
#   bash .kiro/scripts/overdrive-check.sh --expect standup,handoff
# PASS: done. FAIL: broken, with the fix after "->" (exit 1). PENDING: a step to do in Kiro. INFO: optional.
TRIGGERS='PreToolUse PostToolUse Stop PostTaskExecution SessionStart PostFileSave PostFileCreate'
ALL='metric-align safety-rails sql-review-kit changelog-docs-kit file-header-on-create repo-hygiene handoff onboard ticket-to-spec overdrive-help standup meeting-notes response-style explain-this second-brain-kit databricks-setup atlassian-setup'
ROOT="." EXPECT="" PACKAGE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) ROOT="$2"; shift 2 ;;
    --expect) EXPECT="$2"; shift 2 ;;
    --package) PACKAGE="$2"; shift 2 ;;
    *) echo "Unknown option: $1 (use --repo PATH, --package NAME or --expect id,id)"; exit 2 ;;
  esac
done
cd "$ROOT" 2>/dev/null || { echo "Folder not found: $ROOT"; exit 2; }
ROOT="$(pwd)"
NP=0 NF=0 NW=0 DONE="|"
have() { command -v "$1" >/dev/null 2>&1; }
at() { case "$1" in "~/"*) printf '%s\n' "$HOME/${1#"~/"}" ;; *) printf '%s\n' "$ROOT/$1" ;; esac; }
say() {
  local line
  line="$(printf '  %-8s %s: %s' "$1" "$2" "$3")"
  if [ -n "$4" ] && [ "$1" != PASS ]; then line="$line -> $4"; fi
  printf '%s\n' "$line"
  case "$1" in PASS) NP=$((NP+1)) ;; FAIL) NF=$((NF+1)) ;; PENDING) NW=$((NW+1)) ;; esac
}
once() { case "$DONE" in *"|$1|"*) return 1 ;; esac; DONE="$DONE$1|"; return 0; }
find_py() {
  if [ -n "${PY+x}" ]; then [ -n "$PY" ]; return; fi
  PY=""
  for c in python3 python; do
    if have "$c" && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1; then PY="$c"; return 0; fi
  done
  return 1
}
gitpath() {  # gitpath <name>: a path inside this clone's .git folder
  local p; p="$(git -C "$ROOT" rev-parse --git-path "$1" 2>/dev/null)" || return 1
  case "$p" in /*) printf '%s\n' "$p" ;; *) printf '%s\n' "$ROOT/$p" ;; esac
}
c_file() {  # title path [alt]
  local t="$1" rel="$2" f; f="$(at "$rel")"
  if [ ! -e "$f" ] && [ -n "$3" ] && [ -e "$(at "$3")" ]; then rel="$3"; f="$(at "$3")"; fi
  if [ ! -e "$f" ]; then say FAIL "$t" "$rel is missing${3:+ (also looked in $3)}" "install $t again"; return; fi
  if [ ! -s "$f" ]; then say FAIL "$t" "$rel is empty" "install $t again"; return; fi
  case "$f" in *.md)
    if [ "$(head -c 3 "$f" | od -An -tx1 | tr -d ' \n')" = efbbbf ]; then
      say FAIL "$t" "$rel starts with a byte-order mark, so Kiro can't read its front matter" "install $t again"; return
    fi
    if [ "$(head -n 1 "$f" | tr -d '\r')" != "---" ] || ! awk 'NR==1{next} /^---[[:space:]]*$/{exit} /^inclusion:/{f=1} END{exit !f}' "$f"; then
      say FAIL "$t" "$rel has no front matter with inclusion:, so Kiro won't load it" "install $t again"; return
    fi ;;
  esac
  say PASS "$t" "$rel installed"
}
HOOK_PY='
import json, sys
known = sys.argv[2].split()
try:
    with open(sys.argv[1], encoding="utf-8") as fh:
        d = json.load(fh)
except Exception as exc:
    print("BAD is not valid JSON (" + str(exc).split(":")[0] + ")"); sys.exit()
hooks = d.get("hooks") if isinstance(d, dict) else None
if not isinstance(hooks, list) or not hooks or "version" not in d:
    print("BAD needs \"version\" and a \"hooks\" list"); sys.exit()
for h in hooks:
    if not isinstance(h, dict) or not h.get("name") or not isinstance(h.get("action"), dict):
        print("BAD has a hook without a name or action"); sys.exit()
    if h.get("trigger") not in known:
        print("BAD uses an unexpected trigger: " + str(h.get("trigger"))); sys.exit()
    if "matcher" in h and not str(h["matcher"]).strip():
        print("BAD has an empty matcher"); sys.exit()
print("OFF " + str(sum(1 for h in hooks if h.get("enabled") is False)))
'
c_hook() {  # title path [alt]
  local t="$1" rel="$2" f msg off; f="$(at "$rel")"
  if [ ! -s "$f" ] && [ -n "$3" ]; then rel="$3"; f="$(at "$3")"; fi
  [ -s "$f" ] || return 0
  if find_py; then
    msg="$("$PY" -c "$HOOK_PY" "$f" "$TRIGGERS" 2>&1)"
  else
    msg="OFF $(grep -Ec '"enabled"[[:space:]]*:[[:space:]]*false' "$f")"
    grep -q '"hooks"' "$f" && grep -q '"action"' "$f" || msg="BAD needs a \"hooks\" list with an action for each hook"
    for tr in $(grep -o '"trigger"[[:space:]]*:[[:space:]]*"[^"]*"' "$f" | sed 's/.*"\([^"]*\)"$/\1/'); do
      case " $TRIGGERS " in *" $tr "*) ;; *) msg="BAD uses an unexpected trigger: $tr" ;; esac
    done
  fi
  case "$msg" in
    "BAD "*) say FAIL "$t" "$(basename "$rel") ${msg#BAD }" "install $t again" ;;
    "OFF 0") say PASS "$t" "$(basename "$rel") hooks are valid and on" ;;
    *) off="${msg#OFF }"; say PENDING "$t" "$off hook(s) in $(basename "$rel") turned off" "turn them on in the Kiro Hooks panel, or set \"enabled\": true" ;;
  esac
}
c_retired() {  # title path why
  [ -f "$(at "$2")" ] && say FAIL "$1" "the old $2 is still there, so Kiro still loads it ($3)" "rename it to $(basename "$2").bak or delete it"
  return 0
}
c_tool() {  # title name need
  local t="$1" st=FAIL v
  [ "$3" = optional ] && st=INFO
  case "$2" in
    git) if have git; then v="$(git --version | awk '{print $3}')"; [ "$st" = INFO ] && say INFO "$t" "git $v found (optional)" || say PASS "$t" "git $v found"
         else say "$st" "$t" "git not found" "install git from https://git-scm.com/downloads"; fi ;;
    python) if find_py; then v="$("$PY" -c 'import platform; print(platform.python_version())')"; [ "$st" = INFO ] && say INFO "$t" "Python $v found (optional)" || say PASS "$t" "Python $v found"
            else say "$st" "$t" "Python 3.8+ not found" "install Python 3 from https://www.python.org/downloads/, then run this check again"; fi ;;
    gh) if have gh; then say INFO "$t" "GitHub CLI found (optional)"; else say INFO "$t" "GitHub CLI not found (optional)" "install it from https://cli.github.com for richer results"; fi ;;
    openpyxl) if find_py && "$PY" -c 'import openpyxl' >/dev/null 2>&1; then say INFO "$t" "openpyxl found (optional)"; else say INFO "$t" "openpyxl not found (optional)" "python3 -m pip install openpyxl to read Excel formulas"; fi ;;
  esac
}
c_git_repo() {
  have git || return 0
  if git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then say PASS "$1" "$ROOT is a git repo"
  else say FAIL "$1" "$ROOT isn't a git repo" "run this from your repo's root folder"; fi
}
c_git_hook() {
  local t="$1" h; have git || return 0
  h="$(gitpath hooks)" || return 0; h="$h/pre-commit"
  find_py; local py="${PY:-python3}"
  if [ -f "$h" ] && grep -q 'kiro-overdrive guardian' "$h"; then
    if [ -x "$h" ]; then say PASS "$t" "git pre-commit secret scan installed"; else say FAIL "$t" "git pre-commit hook isn't executable" "chmod +x \"$h\""; fi
  elif [ -f "$h" ] && grep -q 'guardian.py' "$h"; then say PASS "$t" "your pre-commit hook runs Guardian's secret scan"
  elif [ -f "$h" ]; then say FAIL "$t" "your own pre-commit hook doesn't run Guardian's secret scan" "add this line near the top of $h: $py \"\$(git rev-parse --show-toplevel)/.kiro/scripts/guardian.py\" commit || exit 1"
  else say FAIL "$t" "git pre-commit secret scan not installed" "$py .kiro/scripts/guardian.py install-git-hook"; fi
}
c_guardian_py() {
  local t="$1" f cmd; f="$(at .kiro/hooks/guardian-scan.json)"; [ -s "$f" ] || return 0
  cmd="$(sed -n 's/.*"command"[[:space:]]*:[[:space:]]*"\([^"]*\) \.kiro.scripts.guardian\.py.*/\1/p' "$f" | head -n 1)"
  if [ -z "$cmd" ]; then say FAIL "$t" "couldn't find the Python command in guardian-scan.json" "install $t again"; return; fi
  if $cmd -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1; then say PASS "$t" "Guardian's hooks run \"$cmd\", which is Python 3.8+"
  else find_py; say FAIL "$t" "Guardian's hooks run \"$cmd\", which isn't Python 3.8+ on this machine" "install Python 3.8+, or change \"$cmd\" to ${PY:-a working Python command} in .kiro/hooks/guardian-scan.json"; fi
}
c_guardian_selftest() {
  local t="$1" g out rc; g="$(at .kiro/scripts/guardian.py)"; [ -s "$g" ] || return 0
  find_py || return 0
  out="$(cd "$ROOT" && "$PY" "$g" selftest 2>&1)"; rc=$?
  case "$out" in
    *"Guardian selftest:"*)
      if [ $rc -eq 0 ]; then say PASS "$t" "scanner blocks a test secret and sudo, and allows git status"
      else say FAIL "$t" "scanner selftest failed: $(printf '%s\n' "$out" | grep '^FAIL' | head -n 1 | sed 's/^FAIL *//')" "install $t again, then run: $PY .kiro/scripts/guardian.py selftest"; fi ;;
    *) printf '%s' '{"command":"sudo ls"}' | (cd "$ROOT" && "$PY" "$g" pre >/dev/null 2>&1); rc=$?
       if [ $rc -eq 2 ]; then say PASS "$t" "scanner blocks sudo (older guardian.py: install $t again for the full selftest)"
       else say FAIL "$t" "scanner didn't block a test command (sudo ls)" "install $t again"; fi ;;
  esac
}
c_kiro_seen() {
  local t="$1" g m; g="$(at .kiro/scripts/guardian.py)"; [ -s "$g" ] || return 0; have git || return 0
  if ! grep -q 'kiro-overdrive-session' "$g"; then say INFO "$t" "can't tell whether Kiro has run Guardian's hooks: guardian.py is an older version" "install $t again"; return; fi
  m="$(gitpath kiro-overdrive-session)" || return 0
  if [ -f "$m" ]; then say PASS "$t" "Kiro has run Guardian's hooks in this repo"
  else say PENDING "$t" "Kiro hasn't run Guardian's hooks here yet" "open this repo in Kiro and start a new chat, then run this check again. Still pending? Check the Kiro Hooks panel lists the Guardian hooks and they're on"; fi
}
c_placeholders() {  # title path fix token...
  local t="$1" rel="$2" fix="$3" f n=0 tok; f="$(at "$rel")"; shift 3
  [ -s "$f" ] || return 0
  for tok in "$@"; do grep -qF -- "$tok" "$f" && n=$((n+1)); done
  if [ $n -eq 0 ]; then say PASS "$t" "$(basename "$rel") is filled in"
  else say PENDING "$t" "$(basename "$rel") still has $n template placeholder(s) like <...>" "$fix"; fi
}
c_mcp() {  # title need label match bad fix file...
  local t="$1" need="$2" label="$3" match="$4" bad="$5" fix="$6" rel f; shift 6
  for rel in "$@"; do
    f="$(at "$rel")"; [ -f "$f" ] || continue
    if [ -n "$bad" ] && grep -Eiq -- "$bad" "$f"; then say FAIL "$t" "$rel uses an address that no longer works" "$fix"; return; fi
    if grep -Eiq -- "$match" "$f"; then
      if [ "$need" = optional ]; then say INFO "$t" "$label: set up in $rel (optional)"; else say PASS "$t" "$label: set up in $rel"; fi
      return
    fi
  done
  if [ "$need" = optional ]; then say INFO "$t" "$label: not set up (optional)" "$fix"; else say PENDING "$t" "$label: not set up yet" "$fix"; fi
}
c_databricks_profile() {  # title fix (reads only [section] names, never keys)
  if [ -f "$HOME/.databrickscfg" ] && grep -Eq '^\[[^]]+\]' "$HOME/.databrickscfg"; then say PASS "$1" "a Databricks sign-in profile exists"
  else say PENDING "$1" "no Databricks sign-in profile yet" "$2"; fi
}
c_exists() {  # title path label fix
  if [ -e "$(at "$2")" ]; then say PASS "$1" "$3"; else say PENDING "$1" "$2 doesn't exist yet" "$4"; fi
}
rerun='bash .kiro/scripts/overdrive-check.sh'
case "$PACKAGE" in
  "") ;;
  starter) EXPECT="safety-rails,overdrive-help,file-header-on-create,standup,changelog-docs-kit,meeting-notes,second-brain-kit,onboard,explain-this${EXPECT:+,$EXPECT}"; rerun="$rerun --package starter" ;;
  intermediate) EXPECT="safety-rails,overdrive-help,file-header-on-create,standup,changelog-docs-kit,meeting-notes,second-brain-kit,onboard,explain-this,sql-review-kit,databricks-setup,atlassian-setup${EXPECT:+,$EXPECT}"; rerun="$rerun --package intermediate" ;;
  advanced) EXPECT="safety-rails,overdrive-help,file-header-on-create,standup,changelog-docs-kit,meeting-notes,second-brain-kit,onboard,explain-this,sql-review-kit,databricks-setup,atlassian-setup,repo-hygiene,handoff,metric-align${EXPECT:+,$EXPECT}"; rerun="$rerun --package advanced" ;;
  all) EXPECT="safety-rails,overdrive-help,file-header-on-create,standup,changelog-docs-kit,meeting-notes,second-brain-kit,onboard,explain-this,sql-review-kit,databricks-setup,atlassian-setup,repo-hygiene,handoff,metric-align,response-style${EXPECT:+,$EXPECT}"; rerun="$rerun --package all" ;;
  *) echo "Unknown package: $PACKAGE"; exit 2 ;;
esac
installed_metric_align() { [ -e "$(at '.kiro/steering/metric-align.md')" ] || [ -e "$(at '~/.kiro/steering/metric-align.md')" ]; }
installed_safety_rails() { [ -e "$(at '.kiro/steering/no-surprises.md')" ] || [ -e "$(at '.kiro/hooks/destructive-guard.json')" ] || [ -e "$(at '.kiro/hooks/guardian-scan.json')" ] || [ -e "$(at '.kiro/scripts/guardian.py')" ]; }
installed_sql_review_kit() { [ -e "$(at '.kiro/steering/sql-review.md')" ] || [ -e "$(at '.kiro/hooks/sql-check-on-save.json')" ]; }
installed_changelog_docs_kit() { [ -e "$(at '.kiro/steering/changelog.md')" ] || [ -e "$(at '.kiro/hooks/docs-reminder-on-stop.json')" ]; }
installed_file_header_on_create() { [ -e "$(at '.kiro/hooks/file-header-on-create.json')" ] || [ -e "$(at '~/.kiro/hooks/file-header-on-create.json')" ]; }
installed_repo_hygiene() { [ -e "$(at '.kiro/steering/steering-doctor.md')" ] || [ -e "$(at '.kiro/steering/future-purge.md')" ]; }
installed_handoff() { [ -e "$(at '.kiro/steering/handoff.md')" ] || [ -e "$(at '~/.kiro/steering/handoff.md')" ]; }
installed_onboard() { [ -e "$(at '.kiro/steering/onboard.md')" ] || [ -e "$(at '~/.kiro/steering/onboard.md')" ]; }
installed_ticket_to_spec() { [ -e "$(at '.kiro/steering/ticket-to-spec.md')" ] || [ -e "$(at '~/.kiro/steering/ticket-to-spec.md')" ]; }
installed_overdrive_help() { [ -e "$(at '.kiro/steering/overdrive-help.md')" ] || [ -e "$(at '~/.kiro/steering/overdrive-help.md')" ]; }
installed_standup() { [ -e "$(at '.kiro/steering/standup.md')" ] || [ -e "$(at '~/.kiro/steering/standup.md')" ]; }
installed_meeting_notes() { [ -e "$(at '.kiro/steering/meeting-notes.md')" ] || [ -e "$(at '.kiro/steering/meeting-knowledge.md')" ] || [ -e "$(at '.kiro/hooks/meeting-knowledge-on-create.json')" ]; }
installed_response_style() { [ -e "$(at '~/.kiro/steering/explain-mode.md')" ] || [ -e "$(at '~/.kiro/steering/brief-mode.md')" ]; }
installed_explain_this() { [ -e "$(at '.kiro/steering/explain-this.md')" ] || [ -e "$(at '~/.kiro/steering/explain-this.md')" ]; }
installed_second_brain_kit() { [ -e "$(at '.kiro/steering/project-brain.md')" ] || [ -e "$(at '.kiro/steering/decisions-log.md')" ] || [ -e "$(at '.kiro/hooks/brain-capture.json')" ]; }
installed_databricks_setup() { [ -e "$(at '.kiro/steering/databricks-setup.md')" ] || [ -e "$(at '~/.kiro/steering/databricks-setup.md')" ]; }
installed_atlassian_setup() { [ -e "$(at '.kiro/steering/atlassian-setup.md')" ] || [ -e "$(at '~/.kiro/steering/atlassian-setup.md')" ]; }
check_metric_align() {
  c_file 'Metric Align' '.kiro/steering/metric-align.md' '~/.kiro/steering/metric-align.md'
  c_exists 'Metric Align' '.kiro/metric-sources.md' '.kiro/metric-sources.md lists the sources to search' 'type #metric-align once and let it create the file'
  once 'tool:gh:optional::' && c_tool 'Metric Align' gh optional
  once 'tool:openpyxl:optional::' && c_tool 'Metric Align' openpyxl optional
}
check_safety_rails() {
  c_file 'Guardian' '.kiro/steering/no-surprises.md'
  c_file 'Guardian' '.kiro/hooks/destructive-guard.json'
  c_hook 'Guardian' '.kiro/hooks/destructive-guard.json'
  c_file 'Guardian' '.kiro/hooks/guardian-scan.json'
  c_hook 'Guardian' '.kiro/hooks/guardian-scan.json'
  c_file 'Guardian' '.kiro/scripts/guardian.py'
  once 'tool:git:::' && c_tool 'Guardian' git required
  once 'tool:python:::' && c_tool 'Guardian' python required
  once git-repo && c_git_repo 'Guardian'
  c_git_hook 'Guardian'
  c_guardian_py 'Guardian'
  c_guardian_selftest 'Guardian'
  c_kiro_seen 'Guardian'
}
check_sql_review_kit() {
  c_file 'SQL Review' '.kiro/steering/sql-review.md'
  c_file 'SQL Review' '.kiro/hooks/sql-check-on-save.json'
  c_hook 'SQL Review' '.kiro/hooks/sql-check-on-save.json'
  c_retired 'SQL Review' '.kiro/hooks/databricks-setup-nudge.json' 'merged into the SQL quick check on save hook, which now suggests /databricks-setup itself'
}
check_changelog_docs_kit() {
  c_file 'Changelog and Docs' '.kiro/steering/changelog.md'
  c_file 'Changelog and Docs' '.kiro/hooks/docs-reminder-on-stop.json'
  c_hook 'Changelog and Docs' '.kiro/hooks/docs-reminder-on-stop.json'
  once 'tool:git:::' && c_tool 'Changelog and Docs' git required
  once 'tool:gh:optional::' && c_tool 'Changelog and Docs' gh optional
}
check_file_header_on_create() {
  c_file 'Standard File Header' '.kiro/hooks/file-header-on-create.json' '~/.kiro/hooks/file-header-on-create.json'
  c_hook 'Standard File Header' '.kiro/hooks/file-header-on-create.json' '~/.kiro/hooks/file-header-on-create.json'
}
check_repo_hygiene() {
  c_file 'Repo Hygiene' '.kiro/steering/steering-doctor.md'
  c_file 'Repo Hygiene' '.kiro/steering/future-purge.md'
  once 'tool:git:::' && c_tool 'Repo Hygiene' git required
  once git-repo && c_git_repo 'Repo Hygiene'
}
check_handoff() {
  c_file 'Handoff' '.kiro/steering/handoff.md' '~/.kiro/steering/handoff.md'
  once 'tool:git:::' && c_tool 'Handoff' git required
  once git-repo && c_git_repo 'Handoff'
}
check_onboard() {
  c_file 'Onboard' '.kiro/steering/onboard.md' '~/.kiro/steering/onboard.md'
  once 'tool:git:::' && c_tool 'Onboard' git required
  once git-repo && c_git_repo 'Onboard'
}
check_ticket_to_spec() {
  c_file 'Ticket to Spec' '.kiro/steering/ticket-to-spec.md' '~/.kiro/steering/ticket-to-spec.md'
  once 'mcp:atlassian:::.kiro/settings/mcp.json,~/.kiro/settings/mcp.json' && c_mcp 'Ticket to Spec' required 'Jira and Confluence connection' '"atlassian[^"]*"[^,{}"]*:|mcp\.atlassian\.com' 'mcp\.atlassian\.com/v1/' 'type /atlassian-setup in a Kiro chat' '.kiro/settings/mcp.json' '~/.kiro/settings/mcp.json'
}
check_overdrive_help() {
  c_file 'Overdrive Help' '.kiro/steering/overdrive-help.md' '~/.kiro/steering/overdrive-help.md'
}
check_standup() {
  c_file 'Standup' '.kiro/steering/standup.md' '~/.kiro/steering/standup.md'
  once 'tool:git:::' && c_tool 'Standup' git required
  once 'mcp:atlassian:optional::.kiro/settings/mcp.json,~/.kiro/settings/mcp.json' && c_mcp 'Standup' optional 'Jira and Confluence connection' '"atlassian[^"]*"[^,{}"]*:|mcp\.atlassian\.com' 'mcp\.atlassian\.com/v1/' 'type /atlassian-setup in a Kiro chat' '.kiro/settings/mcp.json' '~/.kiro/settings/mcp.json'
}
check_meeting_notes() {
  c_file 'Meeting Notes' '.kiro/steering/meeting-notes.md'
  c_file 'Meeting Notes' '.kiro/steering/meeting-knowledge.md'
  c_file 'Meeting Notes' '.kiro/hooks/meeting-knowledge-on-create.json'
  c_hook 'Meeting Notes' '.kiro/hooks/meeting-knowledge-on-create.json'
  if installed_second_brain_kit; then say PASS 'Meeting Notes' 'Second Brain is installed'; else say FAIL 'Meeting Notes' 'needs Second Brain, which isn'\''t installed' 'install Second Brain (it comes with the Starter package)'; fi
}
check_response_style() {
  c_file 'Response Style' '~/.kiro/steering/explain-mode.md'
  c_file 'Response Style' '~/.kiro/steering/brief-mode.md'
}
check_explain_this() {
  c_file 'Explain This' '.kiro/steering/explain-this.md' '~/.kiro/steering/explain-this.md'
}
check_second_brain_kit() {
  c_file 'Second Brain' '~/.kiro/steering/brain-index.md'
  c_file 'Second Brain' '~/.kiro/steering/brain-capture.md'
  c_file 'Second Brain' '~/.kiro/steering/brain-review.md'
  c_file 'Second Brain' '~/.kiro/steering/brain-prune.md'
  c_file 'Second Brain' '~/.kiro/steering/brain-setup.md'
  c_file 'Second Brain' '~/.kiro/steering/brain-new-project.md'
  c_file 'Second Brain' '~/.kiro/steering/brain-recall.md'
  c_file 'Second Brain' '~/.kiro/steering/brain-share.md'
  c_file 'Second Brain' '~/.kiro/steering/brain-browse.md'
  c_file 'Second Brain' '~/.kiro/scripts/brain-ui.py'
  c_file 'Second Brain' '.kiro/steering/project-brain.md'
  c_file 'Second Brain' '.kiro/steering/decisions-log.md'
  c_file 'Second Brain' '.kiro/hooks/brain-capture.json'
  c_hook 'Second Brain' '.kiro/hooks/brain-capture.json'
  c_placeholders 'Second Brain' '~/.kiro/steering/brain-index.md' 'type #brain-setup in a new Kiro chat in this repo' '<your role, e.g. BI / data consultant>' '<e.g. Databricks, SQL, Python, Excel>' '<e.g. show a plan before multi-file edits; terse summaries>' '<name>' '<path or repo>' '<e.g. Databricks / SQL>' '<databricks-conventions>' '<e.g. forecast accuracy>' '<forecast-metrics>'
  c_placeholders 'Second Brain' '.kiro/steering/project-brain.md' 'type #brain-setup in a new Kiro chat in this repo' '<project name>' '<one or two sentences: what the project does and who uses it>' '<e.g. Databricks, PySpark, dbt>' '<command>' '<folder>' '<what lives there>' '<area>' '<topic-file>' '<rule>'
}
check_databricks_setup() {
  c_file 'Databricks Setup' '.kiro/steering/databricks-setup.md' '~/.kiro/steering/databricks-setup.md'
  c_retired 'Databricks Setup' '.kiro/hooks/databricks-setup-nudge.json' 'merged into the SQL quick check on save hook, which now suggests /databricks-setup itself'
  once 'tool:git:::' && c_tool 'Databricks Setup' git required
  once 'mcp:databricks:::.kiro/settings/mcp.json,~/.kiro/settings/mcp.json' && c_mcp 'Databricks Setup' required 'Databricks MCP server' '"databricks[^"]*"[^,{}"]*:' '' 'type /databricks-setup in a Kiro chat' '.kiro/settings/mcp.json' '~/.kiro/settings/mcp.json'
  once databricks-profile && c_databricks_profile 'Databricks Setup' 'type /databricks-setup in a Kiro chat'
}
check_atlassian_setup() {
  c_file 'Atlassian Setup' '.kiro/steering/atlassian-setup.md' '~/.kiro/steering/atlassian-setup.md'
  once 'mcp:atlassian:::.kiro/settings/mcp.json,~/.kiro/settings/mcp.json' && c_mcp 'Atlassian Setup' required 'Jira and Confluence connection' '"atlassian[^"]*"[^,{}"]*:|mcp\.atlassian\.com' 'mcp\.atlassian\.com/v1/' 'type /atlassian-setup in a Kiro chat (it also replaces old v1 addresses)' '.kiro/settings/mcp.json' '~/.kiro/settings/mcp.json'
}
# Tools installed here are remembered in .kiro/scripts/overdrive-tools, so a tool whose files go missing is still checked.
MEMO="$ROOT/.kiro/scripts/overdrive-tools"
LIST=""
if [ -n "$EXPECT" ]; then
  for id in $(printf '%s' "$EXPECT" | tr ',' ' '); do
    case " $ALL " in *" $id "*) case " $LIST " in *" $id "*) ;; *) LIST="$LIST $id" ;; esac ;; *) echo "Unknown tool: $id"; exit 2 ;; esac
  done
  if [ -d "$ROOT/.kiro" ]; then
    mkdir -p "$ROOT/.kiro/scripts" 2>/dev/null
    for id in $LIST; do grep -qx -- "$id" "$MEMO" 2>/dev/null || echo "$id" >> "$MEMO" 2>/dev/null; done
  fi
else
  for id in $ALL; do
    if grep -qx -- "$id" "$MEMO" 2>/dev/null || "installed_$(printf '%s' "$id" | tr -c 'A-Za-z0-9\n' '_')"; then LIST="$LIST $id"; fi
  done
fi
if [ -z "$LIST" ]; then echo "No Kiro Overdrive tools found in $ROOT. Run this from your repo's root folder."; exit 1; fi
n=0; for id in $LIST; do n=$((n+1)); done
echo
echo "Kiro Overdrive setup check: ${PACKAGE:+${PACKAGE} package, }$n tool(s) in $ROOT"
for id in $LIST; do "check_$(printf '%s' "$id" | tr -c 'A-Za-z0-9\n' '_')"; done
if [ $NF -gt 0 ]; then echo "Setup not complete: $NF failed, $NP passed, $NW pending. Fix each FAIL line, then run: $rerun"; exit 1
elif [ $NW -gt 0 ]; then echo "Install verified: $NP passed, 0 failed, $NW pending. Do the pending steps, then run: $rerun"
else echo "Setup complete: all $NP checks passed."; fi
exit 0
