/* Setup checks: what to verify after each tool is installed, and the bash / PowerShell that verifies it.
   Pure functions, no DOM. The same code builds the inline checks in the app's install commands and the
   standalone pack/scripts/overdrive-check.{sh,ps1} (written by tools/build_checks.mjs).

   Every installed file gets a `file` check, every .json file a `hook` check and every retired file a
   `retired` check automatically. An entry's own `checks` array adds the rest:
     { type: 'tool', name: 'git' | 'python' | 'gh' | 'openpyxl', need: 'required' | 'optional' }
     { type: 'git-repo' }  { type: 'git-hook' }  { type: 'guardian-py' }  { type: 'guardian-selftest' }  { type: 'kiro-seen' }
     { type: 'placeholders', path, fix }                       PENDING until the template's <placeholders> are gone
     { type: 'mcp', name, match, bad?, files, label, fix, need? }  PENDING until an MCP server is configured
     { type: 'databricks-profile', fix }                       PENDING until ~/.databrickscfg has a profile
     { type: 'exists', path, label, fix }                      PENDING until a file the tool creates on first run exists
     { type: 'needs', id, fix }                                FAIL unless another tool is installed
   Results: PASS, FAIL (exit 1), PENDING (a step done in Kiro; doesn't fail) and INFO (optional, never counted). */
import { isKit, kitFiles, pkgItems } from './commands.js';

export const CHECK_TYPES = ['file', 'hook', 'retired', 'tool', 'git-repo', 'git-hook', 'guardian-py', 'guardian-selftest', 'kiro-seen', 'placeholders', 'mcp', 'databricks-profile', 'exists', 'needs'];
export const TOOLS = ['git', 'python', 'gh', 'openpyxl'];
// The hook triggers the pack uses. A hook file with any other trigger was edited or damaged.
export const TRIGGERS = ['PreToolUse', 'PostToolUse', 'Stop', 'PostTaskExecution', 'SessionStart', 'PostFileSave', 'PostFileCreate'];
export const SCRIPT = { mac: '.kiro/scripts/overdrive-check.sh', win: '.kiro\\scripts\\overdrive-check.ps1' };
export const KEEP_IN_ENTRY = new Set(['tool', 'git-repo', 'git-hook', 'guardian-py', 'guardian-selftest', 'kiro-seen', 'placeholders', 'mcp', 'databricks-profile', 'exists', 'needs']);

const firstPath = p => (p || '').split(/\s+or\s+|\s{2,}/)[0].trim().replace(/\\/g, '/').replace(/^%USERPROFILE%\/?/, '~/');
const plain = s => String(s || '').replace(/\*\*|`/g, '');
const base = p => p.split('/').pop();

/* The files an entry installs, as repo-relative or ~/ paths. Single files whose scope the user picks can
   be in either place, so `alt` is the other one. */
export function entryFiles(e) {
  if (isKit(e)) return kitFiles(e).map(f => ({ path: firstPath(f.path), content: f.content }));
  const p = firstPath(e.path);
  if (!p || !e.content) return [];
  const alt = !e.scope && !p.startsWith('~/') ? '~/' + p : null;
  return [{ path: p, alt, content: e.content }];
}

/* Every check for an entry: the automatic ones first, then the entry's own. */
export function entryChecks(e) {
  const out = [];
  entryFiles(e).forEach(f => {
    out.push({ type: 'file', path: f.path, alt: f.alt || null });
    if (/\.json$/.test(f.path)) out.push({ type: 'hook', path: f.path, alt: f.alt || null });
  });
  (Array.isArray(e.retiredFiles) ? e.retiredFiles : []).filter(r => r && r.path).forEach(r => out.push({ type: 'retired', path: firstPath(r.path), why: plain(r.why) }));
  (Array.isArray(e.checks) ? e.checks : []).forEach(c => {
    if (c && c.type === 'placeholders') {
      const f = entryFiles(e).find(x => x.path === firstPath(c.path));
      out.push({ ...c, path: firstPath(c.path), tokens: f ? [...new Set(f.content.match(/<[a-z][^<>\n]*>/g) || [])] : [] });
    } else if (c) out.push(c);
  });
  return out;
}

/* Problems with an entry's `checks` data (used by npm run sync:check). */
export function validateChecks(e, entries) {
  const bad = [];
  (Array.isArray(e.checks) ? e.checks : []).forEach((c, i) => {
    const at = `${e.id}: checks[${i}]`;
    if (!c || !KEEP_IN_ENTRY.has(c.type)) { bad.push(`${at} has unknown type ${c && c.type}`); return; }
    if (c.need && !['required', 'optional'].includes(c.need)) bad.push(`${at} need must be required or optional`);
    if (c.type === 'tool' && !TOOLS.includes(c.name)) bad.push(`${at} tool must be one of ${TOOLS.join(', ')}`);
    if (c.type === 'placeholders') {
      const f = entryFiles(e).find(x => x.path === firstPath(c.path));
      if (!f) bad.push(`${at} path ${c.path} isn't one of this entry's files`);
      else if (!(f.content.match(/<[a-z][^<>\n]*>/g) || []).length) bad.push(`${at} ${c.path} has no <placeholders> to check`);
    }
    if (c.type === 'mcp' && !(c.name && c.match && Array.isArray(c.files) && c.files.length && c.label && c.fix)) bad.push(`${at} mcp needs name, match, files, label and fix`);
    if (c.type === 'exists' && !(c.path && c.label && c.fix)) bad.push(`${at} exists needs path, label and fix`);
    if (c.type === 'needs' && !(entries || []).some(x => x.id === c.id)) bad.push(`${at} needs unknown entry ${c.id}`);
  });
  return bad;
}

/* One line per check for the app (Install tab, Get started). kind: 'check' | 'pending' | 'info'. */
export function describeChecks(e, entries = []) {
  return entryChecks(e).map(c => {
    const opt = c.need === 'optional';
    switch (c.type) {
      case 'file': return { kind: 'check', text: `\`${base(c.path)}\` is in \`${c.path.replace(/\/[^/]*$/, '/')}\`${c.alt ? ' (or the global folder)' : ''}${/\.md$/.test(c.path) ? ' with front matter Kiro can read' : ''}` };
      case 'hook': return { kind: 'check', text: `\`${base(c.path)}\` is valid JSON with known triggers, and its hooks are on` };
      case 'retired': return { kind: 'check', text: `The old \`${base(c.path)}\` is no longer loaded` };
      case 'tool': return { kind: opt ? 'info' : 'check', text: { git: 'git is installed', python: 'Python 3.8+ is installed', gh: 'GitHub CLI (`gh`) is installed', openpyxl: 'Python’s `openpyxl` is installed' }[c.name] + (opt ? ' (optional)' : '') };
      case 'git-repo': return { kind: 'check', text: 'The folder is a git repo' };
      case 'git-hook': return { kind: 'check', text: 'The git pre-commit secret scan is installed' };
      case 'guardian-py': return { kind: 'check', text: 'The Python command in Guardian’s hooks works on this machine' };
      case 'guardian-selftest': return { kind: 'check', text: 'Guardian blocks a test secret and `sudo`, and lets `git status` through' };
      case 'kiro-seen': return { kind: 'pending', text: 'Kiro has run Guardian’s hooks: open the repo in Kiro and start a chat' };
      case 'placeholders': return { kind: 'pending', text: `\`${base(c.path)}\` is filled in: ${c.fix}` };
      case 'mcp': return { kind: opt ? 'info' : 'pending', text: `${c.label}: ${c.fix}${opt ? ' (optional)' : ''}` };
      case 'databricks-profile': return { kind: 'pending', text: `A Databricks sign-in profile exists: ${c.fix}` };
      case 'exists': return { kind: 'pending', text: `${c.label}: ${c.fix}` };
      case 'needs': { const o = entries.find(x => x.id === c.id); return { kind: 'check', text: `${o ? o.title : c.id} is installed too` }; }
      default: return { kind: 'check', text: c.type };
    }
  });
}

/* Which entry ids each installer package expects. "all" adds the advanced package's add-ons (personal files). */
export function packageIds(packages) {
  const out = {};
  packages.forEach(p => { out[p.id] = pkgItems(p, packages).map(x => x.id); });
  const top = [...packages].sort((a, b) => (b.level || 0) - (a.level || 0))[0];
  if (top) out.all = [...new Set([...out[top.id], ...(top.addons || []).map(x => x.id)])];
  return out;
}

/* ------------------------------------------------------------------------------------------------ bash */
const shq = x => "'" + String(x).replace(/'/g, "'\\''") + "'";
const fn = id => id.replace(/[^A-Za-z0-9]/g, '_');
const key = c => [c.type, c.name || '', c.need || '', c.path || '', (c.files || []).join(',')].join(':');

const SH_PRELUDE = String.raw`ROOT="." EXPECT="" PACKAGE=""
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
at() { case "$1" in "~/"*) printf '%s\n' "$HOME/${'$'}{1#"~/"}" ;; *) printf '%s\n' "$ROOT/$1" ;; esac; }
say() {
  local line
  line="$(printf '  %-8s %s: %s' "$1" "$2" "$3")"
  if [ -n "$4" ] && [ "$1" != PASS ]; then line="$line -> $4"; fi
  printf '%s\n' "$line"
  case "$1" in PASS) NP=$((NP+1)) ;; FAIL) NF=$((NF+1)) ;; PENDING) NW=$((NW+1)) ;; esac
}
once() { case "$DONE" in *"|$1|"*) return 1 ;; esac; DONE="$DONE$1|"; return 0; }
find_py() {
  if [ -n "${'$'}{PY+x}" ]; then [ -n "$PY" ]; return; fi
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
  if [ ! -e "$f" ]; then say FAIL "$t" "$rel is missing${'$'}{3:+ (also looked in $3)}" "install $t again"; return; fi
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
    "BAD "*) say FAIL "$t" "$(basename "$rel") ${'$'}{msg#BAD }" "install $t again" ;;
    "OFF 0") say PASS "$t" "$(basename "$rel") hooks are valid and on" ;;
    *) off="${'$'}{msg#OFF }"; say PENDING "$t" "$off hook(s) in $(basename "$rel") turned off" "turn them on in the Kiro Hooks panel, or set \"enabled\": true" ;;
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
  find_py; local py="${'$'}{PY:-python3}"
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
  else find_py; say FAIL "$t" "Guardian's hooks run \"$cmd\", which isn't Python 3.8+ on this machine" "install Python 3.8+, or change \"$cmd\" to ${'$'}{PY:-a working Python command} in .kiro/hooks/guardian-scan.json"; fi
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
`;

function shCheck(c, e, entries) {
  const T = shq(e.title);
  switch (c.type) {
    case 'file': return `c_file ${T} ${shq(c.path)}${c.alt ? ' ' + shq(c.alt) : ''}`;
    case 'hook': return `c_hook ${T} ${shq(c.path)}${c.alt ? ' ' + shq(c.alt) : ''}`;
    case 'retired': return `c_retired ${T} ${shq(c.path)} ${shq(c.why)}`;
    case 'tool': return `once ${shq(key(c))} && c_tool ${T} ${c.name} ${c.need || 'required'}`;
    case 'git-repo': return `once git-repo && c_git_repo ${T}`;
    case 'git-hook': return `c_git_hook ${T}`;
    case 'guardian-py': return `c_guardian_py ${T}`;
    case 'guardian-selftest': return `c_guardian_selftest ${T}`;
    case 'kiro-seen': return `c_kiro_seen ${T}`;
    case 'placeholders': return `c_placeholders ${T} ${shq(c.path)} ${shq(plain(c.fix))} ${c.tokens.map(shq).join(' ')}`;
    case 'mcp': return `once ${shq(key(c))} && c_mcp ${T} ${c.need || 'required'} ${shq(plain(c.label))} ${shq(c.match)} ${shq(c.bad || '')} ${shq(plain(c.fix))} ${c.files.map(shq).join(' ')}`;
    case 'databricks-profile': return `once databricks-profile && c_databricks_profile ${T} ${shq(plain(c.fix))}`;
    case 'exists': return `c_exists ${T} ${shq(c.path)} ${shq(plain(c.label))} ${shq(plain(c.fix))}`;
    case 'needs': {
      const o = entries.find(x => x.id === c.id);
      return `if installed_${fn(c.id)}; then say PASS ${T} ${shq((o ? o.title : c.id) + ' is installed')}; else say FAIL ${T} ${shq('needs ' + (o ? o.title : c.id) + ', which isn\'t installed')} ${shq(plain(c.fix))}; fi`;
    }
    default: return '';
  }
}
function detectPaths(e) {
  const files = entryFiles(e);
  const repo = files.filter(f => !f.path.startsWith('~/'));
  return (repo.length ? repo : files).flatMap(f => [f.path, f.alt].filter(Boolean));
}

/* The bash script. `inline` builds it for `bash -s` (no file on disk); `rerun` is the line shown to re-check. */
export function buildShScript(entries, packages, { inline = false, rerun, all = entries } = {}) {
  const pk = packageIds(packages);
  const L = [];
  if (!inline) L.push('#!/usr/bin/env bash',
    '# Kiro Overdrive setup check (macOS/Linux). Checks only the tools installed here. It changes nothing, except to',
    '# remember which tools were installed, in .kiro/scripts/overdrive-tools (delete a line there if you remove a tool).',
    '# Generated from app/public/data/entries.json by tools/build_checks.mjs. Don\'t edit by hand: run npm run sync.',
    '#   bash .kiro/scripts/overdrive-check.sh                       check every Kiro Overdrive tool found here',
    '#   bash .kiro/scripts/overdrive-check.sh --package starter     expect a whole package (starter, intermediate, advanced, all)',
    '#   bash .kiro/scripts/overdrive-check.sh --expect standup,handoff',
    '# PASS: done. FAIL: broken, with the fix after "->" (exit 1). PENDING: a step to do in Kiro. INFO: optional.');
  L.push(`TRIGGERS=${shq(TRIGGERS.join(' '))}`);
  L.push(`ALL=${shq(entries.map(e => e.id).join(' '))}`);
  L.push(SH_PRELUDE.trimEnd());
  L.push(`rerun=${shq(rerun || 'bash ' + SCRIPT.mac)}`);
  if (!inline) {
    L.push('case "$PACKAGE" in');
    L.push('  "") ;;');
    Object.entries(pk).forEach(([id, ids]) => L.push(`  ${id}) EXPECT="${ids.join(',')}${'${EXPECT:+,$EXPECT}'}"; rerun="$rerun --package ${id}" ;;`));
    L.push('  *) echo "Unknown package: $PACKAGE"; exit 2 ;;');
    L.push('esac');
  }
  all.forEach(e => {
    L.push(`installed_${fn(e.id)}() { ${detectPaths(e).map(p => `[ -e "$(at ${shq(p)})" ]`).join(' || ') || 'false'}; }`);
  });
  entries.forEach(e => {
    const body = entryChecks(e).map(c => shCheck(c, e, all)).filter(Boolean);
    L.push(`check_${fn(e.id)}() {`, ...body.map(x => '  ' + x), '}');
  });
  L.push(String.raw`# Tools installed here are remembered in .kiro/scripts/overdrive-tools, so a tool whose files go missing is still checked.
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
echo "Kiro Overdrive setup check: ${'$'}{PACKAGE:+${'$'}{PACKAGE} package, }$n tool(s) in $ROOT"
for id in $LIST; do "check_$(printf '%s' "$id" | tr -c 'A-Za-z0-9\n' '_')"; done
if [ $NF -gt 0 ]; then echo "Setup not complete: $NF failed, $NP passed, $NW pending. Fix each FAIL line, then run: $rerun"; exit 1
elif [ $NW -gt 0 ]; then echo "Install verified: $NP passed, 0 failed, $NW pending. Do the pending steps, then run: $rerun"
else echo "Setup complete: all $NP checks passed."; fi
exit 0`);
  return L.join('\n') + '\n';
}

/* ------------------------------------------------------------------------------------------ PowerShell */
const psq = x => "'" + String(x).replace(/'/g, "''") + "'";
const PS_PRELUDE = String.raw`$ErrorActionPreference = 'Continue'
if (-not (Test-Path -LiteralPath $Repo -PathType Container)) { Write-Host "Folder not found: $Repo"; $S.NF = 2; return }
$S.Root = (Resolve-Path -LiteralPath $Repo).Path; $S.NP = 0; $S.NF = 0; $S.NW = 0; $S.Done = @{}
function At([string]$p) { $sep = [IO.Path]::DirectorySeparatorChar; if ($p.StartsWith('~/')) { Join-Path $HOME ($p.Substring(2) -replace '/', $sep) } else { Join-Path $S.Root ($p -replace '/', $sep) } }
function Say($st, $t, $m, $f) {
  $line = '  {0,-8} {1}: {2}' -f $st, $t, $m
  if ($f -and $st -ne 'PASS') { $line += ' -> ' + $f }
  Write-Host $line
  switch ($st) { 'PASS' { $S.NP++ } 'FAIL' { $S.NF++ } 'PENDING' { $S.NW++ } }
}
function Once($k) { if ($S.Done.ContainsKey($k)) { return $false }; $S.Done[$k] = $true; return $true }
function Have($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Run-Cmd([string]$cmd, [string[]]$a) { $p = @($cmd -split ' '); $rest = @($p | Select-Object -Skip 1) + $a; & $p[0] @rest }
function Py-Ok([string]$cmd) { try { Run-Cmd $cmd @('-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)') 2>$null | Out-Null; return ($LASTEXITCODE -eq 0) } catch { return $false } }
function Find-Py { if ($S.ContainsKey('Py')) { return $S.Py }; $S.Py = $null; foreach ($c in @('python', 'py -3', 'python3')) { if (Py-Ok $c) { $S.Py = $c; break } }; return $S.Py }
function Git-Path($name) {
  if (-not (Have git)) { return $null }
  $p = git -C $S.Root rev-parse --git-path $name 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $p) { return $null }
  if ([IO.Path]::IsPathRooted($p)) { $p } else { Join-Path $S.Root $p }
}
function Has-Bom($f) { $b = [IO.File]::ReadAllBytes($f); $b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF }
function C-File($t, $rel, $alt) {
  $f = At $rel
  if (-not (Test-Path -LiteralPath $f) -and $alt -and (Test-Path -LiteralPath (At $alt))) { $rel = $alt; $f = At $alt }
  if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { $also = ''; if ($alt) { $also = " (also looked in $alt)" }; Say FAIL $t "$rel is missing$also" "install $t again"; return }
  if ((Get-Item -LiteralPath $f).Length -eq 0) { Say FAIL $t "$rel is empty" "install $t again"; return }
  if ($rel -like '*.md') {
    if (Has-Bom $f) { Say FAIL $t "$rel starts with a byte-order mark, so Kiro can't read its front matter" "install $t again"; return }
    $lines = [IO.File]::ReadAllLines($f); $ok = $false
    if ($lines.Count -gt 0 -and $lines[0].Trim() -eq '---') {
      for ($i = 1; $i -lt $lines.Count; $i++) { if ($lines[$i].Trim() -eq '---') { break }; if ($lines[$i] -match '^inclusion:') { $ok = $true } }
    }
    if (-not $ok) { Say FAIL $t "$rel has no front matter with inclusion:, so Kiro won't load it" "install $t again"; return }
  }
  Say PASS $t "$rel installed"
}
function C-Hook($t, $rel, $alt) {
  $f = At $rel
  if (-not (Test-Path -LiteralPath $f -PathType Leaf) -and $alt) { $rel = $alt; $f = At $alt }
  if (-not (Test-Path -LiteralPath $f -PathType Leaf) -or (Get-Item -LiteralPath $f).Length -eq 0) { return }
  $name = Split-Path -Leaf $f; $bad = $null
  if (Has-Bom $f) { $bad = "starts with a byte-order mark" } else {
    try { $d = [IO.File]::ReadAllText($f) | ConvertFrom-Json } catch { $d = $null; $bad = "isn't valid JSON" }
    if (-not $bad) {
      $hooks = @($d.hooks)
      if (-not $d.version -or -not $d.hooks -or $hooks.Count -eq 0) { $bad = 'needs "version" and a "hooks" list' }
      else { foreach ($h in $hooks) {
        if (-not $h.name -or -not $h.action) { $bad = 'has a hook without a name or action'; break }
        if ($S.Triggers -notcontains $h.trigger) { $bad = "uses an unexpected trigger: $($h.trigger)"; break }
        if (($h.PSObject.Properties.Name -contains 'matcher') -and -not "$($h.matcher)".Trim()) { $bad = 'has an empty matcher'; break }
      } }
    }
  }
  if ($bad) { Say FAIL $t "$name $bad" "install $t again"; return }
  $off = @($hooks | Where-Object { $_.enabled -eq $false }).Count
  if ($off -eq 0) { Say PASS $t "$name hooks are valid and on" }
  else { Say PENDING $t "$off hook(s) in $name turned off" 'turn them on in the Kiro Hooks panel, or set "enabled": true' }
}
function C-Retired($t, $rel, $why) { if (Test-Path -LiteralPath (At $rel) -PathType Leaf) { Say FAIL $t "the old $rel is still there, so Kiro still loads it ($why)" "rename it to $(Split-Path -Leaf $rel).bak or delete it" } }
function C-Tool($t, $name, $need) {
  $st = 'FAIL'; if ($need -eq 'optional') { $st = 'INFO' }
  switch ($name) {
    'git' { if (Have git) { $v = ((git --version) -split ' ')[2]; if ($st -eq 'INFO') { Say INFO $t "git $v found (optional)" } else { Say PASS $t "git $v found" } } else { Say $st $t 'git not found' 'install git from https://git-scm.com/downloads' } }
    'python' { $py = Find-Py; if ($py) { $v = Run-Cmd $py @('-c', 'import platform; print(platform.python_version())'); if ($st -eq 'INFO') { Say INFO $t "Python $v found (optional)" } else { Say PASS $t "Python $v found" } } else { Say $st $t 'Python 3.8+ not found' 'install Python 3 from https://www.python.org/downloads/ (tick "Add python.exe to PATH"), then run this check again' } }
    'gh' { if (Have gh) { Say INFO $t 'GitHub CLI found (optional)' } else { Say INFO $t 'GitHub CLI not found (optional)' 'install it from https://cli.github.com for richer results' } }
    'openpyxl' { $py = Find-Py; $ok = $false; if ($py) { Run-Cmd $py @('-c', 'import openpyxl') 2>$null | Out-Null; $ok = ($LASTEXITCODE -eq 0) }; if ($ok) { Say INFO $t 'openpyxl found (optional)' } else { Say INFO $t 'openpyxl not found (optional)' 'python -m pip install openpyxl to read Excel formulas' } }
  }
}
function C-GitRepo($t) {
  if (-not (Have git)) { return }
  git -C $S.Root rev-parse --is-inside-work-tree 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { Say PASS $t "$($S.Root) is a git repo" } else { Say FAIL $t "$($S.Root) isn't a git repo" "run this from your repo's root folder" }
}
function C-GitHook($t) {
  $h = Git-Path 'hooks'; if (-not $h) { return }; $h = Join-Path $h 'pre-commit'
  $py = Find-Py; if (-not $py) { $py = 'python' }
  $has = Test-Path -LiteralPath $h -PathType Leaf
  if ($has -and (Select-String -LiteralPath $h -SimpleMatch 'kiro-overdrive guardian' -Quiet)) { Say PASS $t 'git pre-commit secret scan installed' }
  elseif ($has -and (Select-String -LiteralPath $h -SimpleMatch 'guardian.py' -Quiet)) { Say PASS $t "your pre-commit hook runs Guardian's secret scan" }
  elseif ($has) { Say FAIL $t "your own pre-commit hook doesn't run Guardian's secret scan" ('add this line near the top of ' + $h + ': ' + $py + ' "$(git rev-parse --show-toplevel)/.kiro/scripts/guardian.py" commit || exit 1') }
  else { Say FAIL $t 'git pre-commit secret scan not installed' "$py .kiro\scripts\guardian.py install-git-hook" }
}
function C-GuardianPy($t) {
  $f = At '.kiro/hooks/guardian-scan.json'; if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return }
  $m = [regex]::Match([IO.File]::ReadAllText($f), '"command"\s*:\s*"([^"]*?)\s+\.kiro[\\/]+scripts[\\/]+guardian\.py')
  if (-not $m.Success) { Say FAIL $t "couldn't find the Python command in guardian-scan.json" "install $t again"; return }
  $cmd = $m.Groups[1].Value
  if (Py-Ok $cmd) { Say PASS $t "Guardian's hooks run ""$cmd"", which is Python 3.8+" }
  else { $py = Find-Py; if (-not $py) { $py = 'a working Python command' }; Say FAIL $t "Guardian's hooks run ""$cmd"", which isn't Python 3.8+ on this machine" "install Python 3.8+, or change ""$cmd"" to $py in .kiro\hooks\guardian-scan.json" }
}
function C-GuardianSelftest($t) {
  $g = At '.kiro/scripts/guardian.py'; if (-not (Test-Path -LiteralPath $g -PathType Leaf)) { return }
  $py = Find-Py; if (-not $py) { return }
  Push-Location -LiteralPath $S.Root
  try { $out = (Run-Cmd $py @($g, 'selftest') 2>&1 | Out-String); $rc = $LASTEXITCODE } finally { Pop-Location }
  if ($out -match 'Guardian selftest:') {
    if ($rc -eq 0) { Say PASS $t 'scanner blocks a test secret and sudo, and allows git status' }
    else { $first = ($out -split "\r?\n" | Where-Object { $_ -like 'FAIL*' } | Select-Object -First 1) -replace '^FAIL\s*', ''; Say FAIL $t "scanner selftest failed: $first" "install $t again, then run: $py .kiro\scripts\guardian.py selftest" }
  } else {
    Push-Location -LiteralPath $S.Root
    try { '{"command":"sudo ls"}' | Run-Cmd $py @($g, 'pre') 2>$null | Out-Null; $rc = $LASTEXITCODE } finally { Pop-Location }
    if ($rc -eq 2) { Say PASS $t "scanner blocks sudo (older guardian.py: install $t again for the full selftest)" } else { Say FAIL $t "scanner didn't block a test command (sudo ls)" "install $t again" }
  }
}
function C-KiroSeen($t) {
  $g = At '.kiro/scripts/guardian.py'; if (-not (Test-Path -LiteralPath $g -PathType Leaf)) { return }
  if (-not (Select-String -LiteralPath $g -SimpleMatch 'kiro-overdrive-session' -Quiet)) { Say INFO $t "can't tell whether Kiro has run Guardian's hooks: guardian.py is an older version" "install $t again"; return }
  $m = Git-Path 'kiro-overdrive-session'; if (-not $m) { return }
  if (Test-Path -LiteralPath $m -PathType Leaf) { Say PASS $t "Kiro has run Guardian's hooks in this repo" }
  else { Say PENDING $t "Kiro hasn't run Guardian's hooks here yet" "open this repo in Kiro and start a new chat, then run this check again. Still pending? Check the Kiro Hooks panel lists the Guardian hooks and they're on" }
}
function C-Placeholders($t, $rel, $fix, [string[]]$tokens) {
  $f = At $rel; if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return }
  $text = [IO.File]::ReadAllText($f); $n = @($tokens | Where-Object { $text.Contains($_) }).Count
  if ($n -eq 0) { Say PASS $t "$(Split-Path -Leaf $f) is filled in" } else { Say PENDING $t "$(Split-Path -Leaf $f) still has $n template placeholder(s) like <...>" $fix }
}
function C-Mcp($t, $need, $label, $match, $bad, $fix, [string[]]$files) {
  foreach ($rel in $files) {
    $f = At $rel; if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { continue }
    $text = [IO.File]::ReadAllText($f)
    if ($bad -and $text -match $bad) { Say FAIL $t "$rel uses an address that no longer works" $fix; return }
    if ($text -match $match) { if ($need -eq 'optional') { Say INFO $t "${'$'}{label}: set up in $rel (optional)" } else { Say PASS $t "${'$'}{label}: set up in $rel" }; return }
  }
  if ($need -eq 'optional') { Say INFO $t "${'$'}{label}: not set up (optional)" $fix } else { Say PENDING $t "${'$'}{label}: not set up yet" $fix }
}
function C-DatabricksProfile($t, $fix) {
  $f = Join-Path $HOME '.databrickscfg'
  if ((Test-Path -LiteralPath $f -PathType Leaf) -and (Select-String -LiteralPath $f -Pattern '^\[[^\]]+\]' -Quiet)) { Say PASS $t 'a Databricks sign-in profile exists' } else { Say PENDING $t 'no Databricks sign-in profile yet' $fix }
}
function C-Exists($t, $rel, $label, $fix) { if (Test-Path -LiteralPath (At $rel)) { Say PASS $t $label } else { Say PENDING $t "$rel doesn't exist yet" $fix } }
`;

function psCheck(c, e, entries) {
  const T = psq(e.title);
  switch (c.type) {
    case 'file': return `C-File ${T} ${psq(c.path)} ${c.alt ? psq(c.alt) : '$null'}`;
    case 'hook': return `C-Hook ${T} ${psq(c.path)} ${c.alt ? psq(c.alt) : '$null'}`;
    case 'retired': return `C-Retired ${T} ${psq(c.path)} ${psq(c.why)}`;
    case 'tool': return `if (Once ${psq(key(c))}) { C-Tool ${T} '${c.name}' '${c.need || 'required'}' }`;
    case 'git-repo': return `if (Once 'git-repo') { C-GitRepo ${T} }`;
    case 'git-hook': return `C-GitHook ${T}`;
    case 'guardian-py': return `C-GuardianPy ${T}`;
    case 'guardian-selftest': return `C-GuardianSelftest ${T}`;
    case 'kiro-seen': return `C-KiroSeen ${T}`;
    case 'placeholders': return `C-Placeholders ${T} ${psq(c.path)} ${psq(plain(c.fix))} @(${c.tokens.map(psq).join(', ')})`;
    case 'mcp': return `if (Once ${psq(key(c))}) { C-Mcp ${T} '${c.need || 'required'}' ${psq(plain(c.label))} ${psq(c.match)} ${psq(c.bad || '')} ${psq(plain(c.fix))} @(${c.files.map(psq).join(', ')}) }`;
    case 'databricks-profile': return `if (Once 'databricks-profile') { C-DatabricksProfile ${T} ${psq(plain(c.fix))} }`;
    case 'exists': return `C-Exists ${T} ${psq(c.path)} ${psq(plain(c.label))} ${psq(plain(c.fix))}`;
    case 'needs': {
      const o = entries.find(x => x.id === c.id);
      return `if (& $Detect[${psq(c.id)}]) { Say PASS ${T} ${psq((o ? o.title : c.id) + ' is installed')} } else { Say FAIL ${T} ${psq('needs ' + (o ? o.title : c.id) + ', which isn\'t installed')} ${psq(plain(c.fix))} }`;
    }
    default: return '';
  }
}

/* The PowerShell body, shared by the .ps1 file and the inline `& { ... }` block. It never calls exit
   (that would close the window of someone who pasted it): the file adds its own exit at the end. */
function psBody(entries, packages, { inline, rerun, all = entries }) {
  const pk = packageIds(packages);
  const L = [PS_PRELUDE.trimEnd()];
  L.push(`$S.Triggers = @(${TRIGGERS.map(psq).join(', ')})`);
  L.push(`$rerun = ${psq(rerun || 'powershell -ExecutionPolicy Bypass -File ' + SCRIPT.win)}`);
  L.push(`$All = @(${entries.map(e => psq(e.id)).join(', ')})`);
  if (!inline) {
    L.push('$Packages = @{');
    Object.entries(pk).forEach(([id, ids]) => L.push(`  ${psq(id)} = @(${ids.map(psq).join(', ')})`));
    L.push('}');
  }
  L.push('$Detect = @{');
  all.forEach(e => L.push(`  ${psq(e.id)} = { ${detectPaths(e).map(p => `(Test-Path -LiteralPath (At ${psq(p)}))`).join(' -or ') || '$false'} }`));
  L.push('}');
  L.push('$Checks = @{');
  entries.forEach(e => {
    const body = entryChecks(e).map(c => psCheck(c, e, all)).filter(Boolean);
    L.push(`  ${psq(e.id)} = {`, ...body.map(x => '    ' + x), '  }');
  });
  L.push('}');
  L.push(String.raw`$want = @()
if ($Package) {
  if (-not $Packages.ContainsKey($Package)) { Write-Host "Unknown package: $Package"; $S.NF = 2; return }
  $want += $Packages[$Package]; $rerun += " -Package $Package"
}
if ($Expect) { $want += @($Expect -split '[,\s]+' | Where-Object { $_ }) }
# Tools installed here are remembered in .kiro\scripts\overdrive-tools, so a tool whose files go missing is still checked.
$memo = At '.kiro/scripts/overdrive-tools'
$known = @(); if (Test-Path -LiteralPath $memo -PathType Leaf) { $known = @([IO.File]::ReadAllLines($memo) | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
if ($want.Count) {
  $bad = @($want | Where-Object { $All -notcontains $_ })
  if ($bad.Count) { Write-Host "Unknown tool: $($bad -join ', ')"; $S.NF = 2; return }
  $list = @(); foreach ($id in $want) { if ($list -notcontains $id) { $list += $id } }
  if (Test-Path -LiteralPath (At '.kiro') -PathType Container) {
    $new = @($list | Where-Object { $known -notcontains $_ })
    if ($new.Count) { try { New-Item -ItemType Directory -Force -Path (Split-Path -Parent $memo) | Out-Null; $nl = [string][char]10; [IO.File]::AppendAllText($memo, (($new -join $nl) + $nl)) } catch { } }
  }
} else { $list = @($All | Where-Object { ($known -contains $_) -or (& $Detect[$_]) }) }
if (-not $list.Count) { Write-Host "No Kiro Overdrive tools found in $($S.Root). Run this from your repo's root folder."; $S.NF = 1; return }
$label = ''; if ($Package) { $label = "$Package package, " }
Write-Host ''
Write-Host "Kiro Overdrive setup check: $label$($list.Count) tool(s) in $($S.Root)"
foreach ($id in $list) { & $Checks[$id] }
if ($S.NF -gt 0) { Write-Host "Setup not complete: $($S.NF) failed, $($S.NP) passed, $($S.NW) pending. Fix each FAIL line, then run: $rerun" }
elseif ($S.NW -gt 0) { Write-Host "Install verified: $($S.NP) passed, 0 failed, $($S.NW) pending. Do the pending steps, then run: $rerun" }
else { Write-Host "Setup complete: all $($S.NP) checks passed." }`);
  return L.join('\n');
}

export function buildPsScript(entries, packages) {
  return [
    '<#',
    '  Kiro Overdrive setup check (Windows). Checks only the tools installed here. It changes nothing, except to',
    '  remember which tools were installed, in .kiro\\scripts\\overdrive-tools (delete a line there if you remove a tool).',
    '  Generated from app/public/data/entries.json by tools/build_checks.mjs. Don\'t edit by hand: run npm run sync.',
    '    powershell -ExecutionPolicy Bypass -File .kiro\\scripts\\overdrive-check.ps1                  every tool found here',
    '    powershell -ExecutionPolicy Bypass -File .kiro\\scripts\\overdrive-check.ps1 -Package starter  expect a whole package',
    '    powershell -ExecutionPolicy Bypass -File .kiro\\scripts\\overdrive-check.ps1 -Expect standup,handoff',
    '  PASS: done. FAIL: broken, with the fix after "->" (exit 1). PENDING: a step to do in Kiro. INFO: optional.',
    '#>',
    "param([string]$Expect = '', [string]$Package = '', [string]$Repo = '.')",
    '$S = @{ NF = 0 }',
    '& {',
    psBody(entries, packages, { inline: false }),
    '}',
    'if ($S.NF -gt 0) { exit 1 } else { exit 0 }',
    ''
  ].join('\n');
}

/* ------------------------------------------------------------------------------------------ app blocks */
const cmt = (text, o) => o.os === 'mac' ? ': ' + shq(text) : '# ' + text;

/* Inline check for one or a few tools: nothing is written to disk. */
export function buildCheckBlock(list, o, all = list) {
  const ids = list.map(e => e.id).join(',');
  const rerun = 'copy the Check command from the tool\'s Install tab in Kiro Overdrive';
  if (o.os === 'mac') {
    const body = buildShScript(list, [], { inline: true, rerun, all });
    let eof = 'KIRO_CHECK'; while (body.includes(eof)) eof += '_';
    return [cmt('Setup check: confirms the install worked. Changes nothing.', o), `bash -s -- --expect ${ids} <<'${eof}'`, body + eof].join('\n');
  }
  const body = psBody(list, [], { inline: true, rerun, all });
  return [cmt('Setup check: confirms the install worked. Changes nothing.', o), `& { param([string]$Expect = '', [string]$Package = '', [string]$Repo = '.')`, '$S = @{ NF = 0 }', body, `} -Expect ${psq(ids)}`].join('\n');
}

/* Package commands: (re)write the full check script into the repo, then run it for that package. */
export function buildPackageCheckBlock(p, entries, packages, o) {
  if (o.os === 'mac') {
    const body = buildShScript(entries, packages);
    let eof = 'KIRO_EOF'; while (body.includes(eof)) eof += '_';
    return [
      cmt(`Setup check: confirms the ${p.name} install worked. Run it again any time: bash ${SCRIPT.mac}`, o),
      `mkdir -p .kiro/scripts && cat > ${SCRIPT.mac} <<'${eof}'`,
      body + eof,
      `bash ${SCRIPT.mac} --package ${p.id}`
    ].join('\n');
  }
  const body = buildPsScript(entries, packages).replace(/^'@/gm, " '@");
  return [
    cmt(`Setup check: confirms the ${p.name} install worked. Run it again any time: powershell -ExecutionPolicy Bypass -File ${SCRIPT.win}`, o),
    `New-Item -ItemType Directory -Force -Path '.kiro\\scripts' | Out-Null`,
    `$content = @'`,
    body + `'@`,
    `[IO.File]::WriteAllText((Join-Path (Resolve-Path '.kiro\\scripts') 'overdrive-check.ps1'), $content)`,
    `powershell -NoProfile -ExecutionPolicy Bypass -File ${SCRIPT.win} -Package ${p.id}`
  ].join('\n');
}

/* The line to re-run the full check (Get started, step 2). */
export function rerunCommand(p, o) {
  return o.os === 'mac' ? `bash ${SCRIPT.mac}${p ? ' --package ' + p.id : ''}` : `powershell -ExecutionPolicy Bypass -File ${SCRIPT.win}${p ? ' -Package ' + p.id : ''}`;
}
