#!/usr/bin/env python3
"""Brain browser: one read-only page that shows your global brain and every project brain.

Normally run for you by #brain-browse in Kiro chat. You can also run it yourself:
  python3 ~/.kiro/scripts/brain-ui.py                    (Mac/Linux)
  python "%USERPROFILE%\\.kiro\\scripts\\brain-ui.py"     (Windows)

Options:
  --workspace PATH   a repo open in Kiro (repeat for each root). Default: the current folder, if it has .kiro/
  --out FILE         where to write the page. Default: ~/.kiro/brain-ui/index.html
  --no-open          don't open the page in the browser
  --json             print what was found as JSON instead of the short report

Where it looks:
  - ~/.kiro/steering/brain-index.md and the topic files in its "Topic files" table
  - every repo in its "Active projects" table and "Archived" list, plus each workspace:
    .kiro/steering/project-brain.md, the topic files it lists, and decisions-log.md (the inbox)
It reads nothing else (no code, no meeting notes, never meeting-notes/original-meeting-notes/) and
changes nothing: the only file it writes is the page. Make changes in Kiro chat.
Python 3.8+, standard library only.
"""
import argparse
import datetime as dt
import html
import json
import os
import re
import sys
import webbrowser
from pathlib import Path

ALWAYS_LIMIT = 2048      # brain-index.md and project-brain.md load into every chat
TOPIC_LIMIT = 5120       # topic files load only when asked for
MAX_READ = 1_000_000     # never read more than this from one file
INBOX_STALE_DAYS = 14    # unreviewed entries older than this suggest #brain-review
PLACEHOLDER = re.compile(r'<[a-z][^<>\n]*>')   # the same rule the setup check uses
TOPIC_REF = re.compile(r'#([A-Za-z0-9][\w.-]*)')
ENTRY_DATE = re.compile(r'^\s*[-*]\s+(\d{4}-\d{2}-\d{2})\b')

# Kiro Overdrive's own steering files and skills: they describe how to do things, not what you know,
# so they're never listed as brain files. (The tests check this covers every file in pack/.)
OVERDRIVE_FILES = {
    'project-brain.md', 'decisions-log.md', 'README.md', 'no-surprises.md',
    'atlassian-setup.md', 'changelog.md', 'databricks-setup.md', 'meeting-knowledge.md', 'meeting-notes.md',
    'onboard.md', 'overdrive-help.md', 'setup-incorta-app-clone.md', 'incorta-schema-extract.md', 'incorta-schema-package.md', 'sql-review.md', 'standup.md',
    # Tools that earlier versions shipped. Repos and global folders that installed them may still have the files.
    'explain-mode.md', 'brief-mode.md', 'explain-this.md', 'future-purge.md', 'handoff.md', 'metric-align.md',
    'steering-doctor.md', 'ticket-to-spec.md',
}


def is_overdrive_file(name):
    return name in OVERDRIVE_FILES or name.startswith('brain-')


# ------------------------------------------------------------------------------------------- reading

def read_text(path):
    """(text, error). Never raises."""
    try:
        with open(path, 'rb') as f:
            raw = f.read(MAX_READ + 1)
    except OSError as e:
        return None, "couldn't read it ({})".format(e.strerror or 'unknown error')
    note = None
    if len(raw) > MAX_READ:
        raw, note = raw[:MAX_READ], 'only the first 1 MB is shown'
    text = raw.decode('utf-8', errors='replace')
    if text.startswith('﻿'):
        text = text[1:]
    return text.replace('\r\n', '\n').replace('\r', '\n'), note


def split_cells(line):
    s = line.strip()
    if s.startswith('|'):
        s = s[1:]
    if s.endswith('|') and not s.endswith('\\|'):
        s = s[:-1]
    return [c.strip().replace('\\|', '|') for c in re.split(r'(?<!\\)\|', s)]


def is_separator(line):
    return bool(re.match(r'^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$', line))


def parse_md(text):
    """Front matter and a flat list of blocks, each with its 1-based line number in the file."""
    lines = text.split('\n')
    front, start = {}, 0
    if lines and lines[0].strip() == '---':
        for i in range(1, min(len(lines), 40)):
            if lines[i].strip() == '---':
                for fl in lines[1:i]:
                    if ':' in fl:
                        k, v = fl.split(':', 1)
                        front[k.strip()] = v.strip().strip('"\'')
                start = i + 1
                break
    blocks, i = [], start
    while i < len(lines):
        line = lines[i]
        s = line.strip()
        n = i + 1
        if not s:
            i += 1
            continue
        if s.startswith('```') or s.startswith('~~~'):
            fence = s[:3]
            body, j = [], i + 1
            while j < len(lines) and not lines[j].strip().startswith(fence):
                body.append(lines[j])
                j += 1
            blocks.append({'kind': 'code', 'line': n, 'text': '\n'.join(body)})
            i = j + 1
            continue
        m = re.match(r'^(#{1,6})\s+(.*)$', s)
        if m:
            blocks.append({'kind': 'heading', 'line': n, 'level': len(m.group(1)), 'text': m.group(2).strip()})
            i += 1
            continue
        if s.startswith('|'):
            rows, header, j = [], None, i
            while j < len(lines) and lines[j].strip().startswith('|'):
                if is_separator(lines[j]):
                    if rows and header is None:
                        header = rows.pop()['cells']
                else:
                    rows.append({'line': j + 1, 'cells': split_cells(lines[j])})
                j += 1
            blocks.append({'kind': 'table', 'line': n, 'header': header, 'rows': rows})
            i = j
            continue
        m = re.match(r'^(\s*)([-*+]|\d+[.)])\s+(.*)$', line)
        if m:
            blocks.append({'kind': 'item', 'line': n, 'indent': len(m.group(1).expandtabs(2)) // 2,
                           'ordered': m.group(2)[0].isdigit(), 'text': m.group(3)})
            i += 1
            continue
        blocks.append({'kind': 'para', 'line': n, 'text': s})
        i += 1
    return front, blocks


def section(blocks, name):
    """Blocks under the first heading whose text starts with `name` (case-insensitive), up to the next
    heading at the same level or higher."""
    out, level = None, None
    for b in blocks:
        if b['kind'] == 'heading':
            if out is not None and b['level'] <= level:
                break
            if out is None and b['text'].lower().startswith(name.lower()):
                out, level = [], b['level']
                continue
        if out is not None:
            out.append(b)
    return out or []


def plain(s):
    """Markdown cell or line text without backticks, bold or links."""
    s = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', s)
    return s.replace('`', '').replace('**', '').strip()


def topic_names(blocks):
    """The topic files a brain's "Topic files" table points to: [(name, line)]."""
    out = []
    for b in section(blocks, 'Topic files'):
        if b['kind'] != 'table':
            continue
        for r in b['rows']:
            raw = ' | '.join(r['cells'])
            if PLACEHOLDER.search(raw) or len(r['cells']) < 2:
                continue
            for m in TOPIC_REF.finditer(r['cells'][-1]):
                name = m.group(1)
                if name.lower() == 'name':
                    continue
                out.append((name if name.endswith('.md') else name + '.md', r['line']))
    return out


# ------------------------------------------------------------------------------------------- paths

def display(path, home):
    try:
        rel = Path(path).resolve().relative_to(home.resolve())
        return '~/' + rel.as_posix()
    except (ValueError, OSError):
        return Path(path).as_posix()


def resolve_repo(raw, home):
    p = plain(raw)
    if not p or PLACEHOLDER.search(raw):
        return None
    p = re.sub(r'^%USERPROFILE%', lambda _: str(home), p, flags=re.I)
    if p == '~' or p.startswith('~/') or p.startswith('~\\'):
        p = str(home) + p[1:]
    path = Path(p)
    if not path.is_absolute():
        path = home / p
    return path


def key(path):
    try:
        return os.path.normcase(str(Path(path).resolve()))
    except OSError:
        return os.path.normcase(str(path))


# ------------------------------------------------------------------------------------------- the model

def load_file(path, role, label, home, limit):
    f = {'role': role, 'label': label, 'path': str(path), 'display': display(path, home),
         'exists': Path(path).is_file(), 'size': 0, 'blocks': [], 'inclusion': '', 'problems': []}
    if not f['exists']:
        return f
    text, note = read_text(path)
    if text is None:
        f['problems'].append(('warn', '{} {}'.format(Path(path).name, note)))
        return f
    if note:
        f['problems'].append(('info', '{}: {}'.format(Path(path).name, note)))
    f['size'] = len(text.encode('utf-8'))
    front, f['blocks'] = parse_md(text)
    f['inclusion'] = front.get('inclusion', '')
    f['text'] = text
    if limit and f['size'] > limit:
        kb = f['size'] / 1024
        if role in ('index', 'project'):
            f['problems'].append(('warn', '{} is {:.1f} KB and loads into every chat (keep it under about 2 KB): '
                                  'move details into a topic file with #brain-prune'.format(Path(path).name, kb)))
        else:
            f['problems'].append(('warn', '{} is {:.1f} KB (topic files: under about 5 KB): '
                                  'split or trim it with #brain-prune'.format(Path(path).name, kb)))
    if role in ('index', 'project'):
        found = sorted(set(PLACEHOLDER.findall(text)))
        if found:
            f['problems'].append(('warn', '{} still has {} placeholder{} ({}): run #brain-setup'.format(
                Path(path).name, len(found), '' if len(found) == 1 else 's',
                ', '.join(t if len(t) <= 32 else t[:30] + '…>' for t in found[:3]) + (', …' if len(found) > 3 else ''))))
    return f


def topic_files(brain_file, steering, home):
    files, problems, seen = [], [], set()
    for name, line in topic_names(brain_file['blocks']):
        if name in seen:
            continue
        seen.add(name)
        p = steering / name
        if not p.is_file():
            problems.append(('warn', 'the Topic files table (line {}) lists #{}, but {} doesn\'t exist: '
                             'create it or remove the row with #brain-prune'.format(line, name[:-3], name)))
            continue
        files.append(load_file(p, 'topic', name[:-3], home, TOPIC_LIMIT))
    return files, problems, seen


def unlisted_files(steering, listed, home):
    out = []
    try:
        names = sorted(n for n in os.listdir(steering) if n.endswith('.md'))
    except OSError:
        return out
    for n in names:
        if n in listed or is_overdrive_file(n) or not (steering / n).is_file():
            continue
        out.append(load_file(steering / n, 'unlisted', n[:-3], home, 0))
    return out


def inbox_entries(f):
    entries = [b for b in section(f['blocks'], 'Entries') if b['kind'] == 'item']
    dates = [m.group(1) for b in entries for m in [ENTRY_DATE.match('- ' + b['text'])] if m]
    return entries, min(dates) if dates else None


def load_global(home):
    steering = home / '.kiro' / 'steering'
    idx = steering / 'brain-index.md'
    brain = {'kind': 'global', 'name': 'Global brain', 'where': display(steering, home), 'root': str(steering),
             'status': 'personal', 'files': [], 'problems': [], 'inbox': None, 'found': idx.is_file()}
    if not idx.is_file():
        brain['problems'].append(('warn', 'no global brain at {}: install the Second Brain from Kiro Overdrive'.format(display(idx, home))))
        return brain, [], []
    f = load_file(idx, 'index', 'brain-index', home, ALWAYS_LIMIT)
    topics, problems, listed = topic_files(f, steering, home)
    listed.add('brain-index.md')
    brain['files'] = [f] + topics + unlisted_files(steering, listed, home)
    brain['problems'] += problems
    active, archived = projects_from_index(f['blocks'])
    return brain, active, archived


def projects_from_index(blocks):
    """([(name, raw path, status, line)], same for Archived)."""
    active = []
    for b in section(blocks, 'Active projects'):
        if b['kind'] != 'table':
            continue
        for r in b['rows']:
            c = r['cells']
            if len(c) < 2 or PLACEHOLDER.search(' '.join(c)):
                continue
            active.append((plain(c[0]), c[1], plain(c[2]).lower() if len(c) > 2 else 'active', r['line']))
    archived = []
    for b in section(blocks, 'Archived'):
        if b['kind'] == 'table':
            for r in b['rows']:
                c = r['cells']
                if len(c) >= 2 and not PLACEHOLDER.search(' '.join(c)):
                    archived.append((plain(c[0]), c[1], 'archived', r['line']))
        elif b['kind'] == 'item':
            t = b['text']
            ticks = re.findall(r'`([^`]+)`', t)
            words = ticks + re.split(r'[\s|,()]+', plain(t))
            path = next((w for w in words if '/' in w or '\\' in w or w.startswith('~')), '')
            name = re.split(r'\s+[—–-]\s+|\s*[|:(]\s*', plain(t), maxsplit=1)[0].strip()
            archived.append((name or path, path, 'archived', b['line']))
    return active, archived


def load_project(name, root, status, home, source):
    brain = {'kind': 'project', 'name': name or Path(root).name, 'where': display(root, home), 'root': str(root),
             'status': status, 'files': [], 'problems': [], 'inbox': None, 'found': False, 'source': source}
    if not Path(root).is_dir():
        if status == 'archived':
            brain['problems'].append(('info', "folder not found on this machine (it's archived, so that may be expected)"))
            return brain
        brain['status'] = 'not found'
        brain['problems'].append(('warn', 'folder not found on this machine: fix its path in Active projects in brain-index.md'
                                  if source.startswith('index') else 'folder not found on this machine'))
        return brain
    steering = Path(root) / '.kiro' / 'steering'
    pb = steering / 'project-brain.md'
    if not pb.is_file():
        brain['status'] = 'no brain'
        brain['problems'].append(('warn', 'no project brain yet: open it in Kiro and type #brain-new-project'))
        return brain
    brain['found'] = True
    f = load_file(pb, 'project', 'project-brain', home, ALWAYS_LIMIT)
    title = next((b['text'] for b in f['blocks'] if b['kind'] == 'heading' and b['level'] == 1), '')
    m = re.match(r'(?i)project brain:\s*(.+)$', title)
    if m and not PLACEHOLDER.search(m.group(1)):
        brain['name'] = plain(m.group(1))
    topics, problems, listed = topic_files(f, steering, home)
    brain['files'] = [f] + topics
    brain['problems'] += problems
    log = steering / 'decisions-log.md'
    if log.is_file():
        lf = load_file(log, 'inbox', 'inbox', home, 0)
        entries, oldest = inbox_entries(lf)
        brain['inbox'] = len(entries)
        brain['files'].append(lf)
        if entries and oldest:
            try:
                age = (dt.date.today() - dt.date.fromisoformat(oldest)).days
            except ValueError:
                age = 0
            if age > INBOX_STALE_DAYS:
                brain['problems'].append(('warn', '{} unreviewed inbox entr{}, the oldest from {}: run #brain-review'.format(
                    len(entries), 'y' if len(entries) == 1 else 'ies', oldest)))
    listed.add('decisions-log.md')
    brain['files'] += unlisted_files(steering, listed, home)
    return brain


def build_model(home, workspaces):
    glob, active, archived = load_global(home)
    brains, seen = [glob], {}
    for name, raw, status, line in active + archived:
        root = resolve_repo(raw, home)
        if root is None:
            continue
        k = key(root)
        if k in seen:
            continue
        seen[k] = len(brains)
        brains.append(load_project(name, root, 'archived' if status.startswith('archiv') else (status or 'active'),
                                   home, 'index line {}'.format(line)))
    for w in workspaces:
        k = key(w)
        if k in seen:
            brains[seen[k]]['workspace'] = True
            continue
        b = load_project('', Path(w).resolve(), 'not in your index', home, 'workspace')
        b['workspace'] = True
        if b['found']:
            b['problems'].append(('info', 'not in Active projects: #brain-new-project offers to add it'))
        seen[k] = len(brains)
        brains.append(b)
    for i, b in enumerate(brains):
        b['id'] = 'b{}'.format(i)
        for j, f in enumerate(b['files']):
            f['id'] = '{}f{}'.format(b['id'], j)
            b['problems'] += f['problems']
        always = next((f for f in b['files'] if f['role'] in ('index', 'project')), None)
        b['always_size'] = always['size'] if always else None
        b['topics'] = sum(1 for f in b['files'] if f['role'] == 'topic')
    # active projects first, archived last; the global brain stays on top
    order = {'active': 0, 'not in your index': 1, 'archived': 3}
    brains[1:] = sorted(brains[1:], key=lambda b: (order.get(b['status'], 2), b['name'].lower()))
    return brains


# ------------------------------------------------------------------------------------------- HTML

E = lambda s: html.escape(str(s), quote=True)


def inline(text):
    """Escaped HTML for one line of markdown: code spans, bold and link text. Links are never made
    clickable: their targets are relative to the brain file, not to this page."""
    out = []
    for i, part in enumerate(re.split(r'(`[^`]+`)', text)):
        if i % 2:
            out.append('<code>{}</code>'.format(E(part[1:-1])))
            continue
        s = E(part)
        s = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', s)
        s = re.sub(r'~~(.+?)~~', r'<del>\1</del>', s)
        s = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', r'<span class="lk" title="\2">\1</span>', s)
        out.append(s)
    return ''.join(out)


def copy_btn():
    return '<button class="cp" type="button" title="Copy file:line, then paste it into Kiro chat with your change">Copy</button>'


def line_attrs(f, n, text):
    return 'data-ref="{}" data-q="{}"'.format(E('{}:{}'.format(f['path'], n)), E(plain(text).lower()))


def render_file(f):
    if not f['blocks']:
        return '<p class="empty">This file is empty.</p>'
    out = []
    for b in f['blocks']:
        k = b['kind']
        if k == 'heading':
            lvl = min(b['level'] + 1, 5)
            out.append('<div class="ln h h{l}" {a}><span class="no">{n}</span><h{l}>{t}</h{l}>{c}</div>'.format(
                l=lvl, a=line_attrs(f, b['line'], b['text']), n=b['line'], t=inline(b['text']), c=copy_btn()))
        elif k == 'item':
            out.append('<div class="ln it" style="--in:{i}" {a}><span class="no">{n}</span><div class="tx"><span class="bul">{m}</span>{t}</div>{c}</div>'.format(
                i=b['indent'], a=line_attrs(f, b['line'], b['text']), n=b['line'],
                m='•' if not b['ordered'] else '›', t=inline(b['text']), c=copy_btn()))
        elif k == 'para':
            out.append('<div class="ln p" {a}><span class="no">{n}</span><div class="tx">{t}</div>{c}</div>'.format(
                a=line_attrs(f, b['line'], b['text']), n=b['line'], t=inline(b['text']), c=copy_btn()))
        elif k == 'code':
            out.append('<div class="ln code" {a}><span class="no">{n}</span><pre>{t}</pre>{c}</div>'.format(
                a=line_attrs(f, b['line'], b['text']), n=b['line'], t=E(b['text']), c=copy_btn()))
        elif k == 'table':
            cols = max([len(r['cells']) for r in b['rows']] + [len(b['header'] or [])])
            rows = []
            if b['header']:
                rows.append('<thead><tr><th class="no"></th>{}<th></th></tr></thead>'.format(
                    ''.join('<th>{}</th>'.format(inline(c)) for c in b['header'])))
            body = []
            for r in b['rows']:
                cells = r['cells'] + [''] * (cols - len(r['cells']))
                body.append('<tr class="ln" {a}><td class="no">{n}</td>{cells}<td class="cpc">{c}</td></tr>'.format(
                    a=line_attrs(f, r['line'], ' '.join(r['cells'])), n=r['line'],
                    cells=''.join('<td>{}</td>'.format(inline(c)) for c in cells), c=copy_btn()))
            rows.append('<tbody>{}</tbody>'.format(''.join(body)))
            out.append('<div class="tbl"><table>{}</table></div>'.format(''.join(rows)))
    return '\n'.join(out)


ROLE_LABEL = {'index': 'Always on', 'project': 'Always on', 'topic': 'Topic file', 'inbox': 'Inbox, unreviewed', 'unlisted': 'Not in the index'}


def size_text(n):
    return '{:.1f} KB'.format(n / 1024) if n is not None else '—'


def render_brain(b):
    warn = [p for lvl, p in b['problems'] if lvl == 'warn']
    info = [p for lvl, p in b['problems'] if lvl == 'info']
    probs = ''
    if warn or info:
        probs = '<ul class="probs">{}{}</ul>'.format(
            ''.join('<li class="warn">{}</li>'.format(inline(p)) for p in warn),
            ''.join('<li class="info">{}</li>'.format(inline(p)) for p in info))
    tabs, panels = [], []
    for i, f in enumerate(b['files']):
        label = f['label'] + ('.md' if f['role'] in ('index', 'project', 'topic', 'unlisted') else '')
        badge = ''
        if f['role'] == 'inbox':
            badge = '<span class="pill">{}</span>'.format(b['inbox'] or 0)
        elif f['role'] == 'unlisted':
            badge = '<span class="pill quiet">not listed</span>'
        tabs.append('<button type="button" class="tab" role="tab" data-panel="{id}" aria-selected="{s}">{l}{bd}</button>'.format(
            id=f['id'], s='true' if i == 0 else 'false', l=E(label), bd=badge))
        meta = [ROLE_LABEL.get(f['role'], ''), size_text(f['size'])]
        if f['inclusion']:
            meta.append('inclusion: ' + f['inclusion'])
        note = ''
        if f['role'] == 'inbox':
            note = '<p class="note">Raw capture, not rules yet: <code>#brain-review</code> promotes or drops these.</p>'
        elif f['role'] == 'unlisted':
            note = '<p class="note">This file is in the steering folder but not in the Topic files table, so the brain doesn\'t point to it. <code>#brain-review</code> can add a row.</p>'
        panels.append('''<div class="panel" id="{id}" data-file="{id}" {hid}>
  <div class="fh"><span class="fname">{disp}</span><span class="meta">{meta}</span><button type="button" class="cp cpf" data-ref="{path}" title="Copy the file path">Copy path</button></div>
  {note}<div class="body">{body}</div>
</div>'''.format(id=f['id'], hid='' if i == 0 else 'hidden', disp=E(f['display']), meta=E(' · '.join(m for m in meta if m)),
                 path=E(f['path']), note=note, body=render_file(f)))
    if not b['files']:
        panels.append('<p class="empty">Nothing to show for this brain.</p>')
    kind = 'Global brain' if b['kind'] == 'global' else 'Project brain'
    flags = [b['status']] + (['open in Kiro'] if b.get('workspace') else [])
    return '''<section class="brain" id="{id}" data-brain="{id}" hidden>
  <header class="bh"><div><p class="kicker">{kind}</p><h1>{name}</h1><p class="where">{where} · {flags}</p></div></header>
  {probs}
  <div class="tabs" role="tablist">{tabs}</div>
  {panels}
</section>'''.format(id=b['id'], kind=kind, name=E(b['name']), where=E(b['where']), flags=E(' · '.join(flags)),
                     probs=probs, tabs=''.join(tabs), panels='\n'.join(panels))


def status_cell(b):
    warn = sum(1 for lvl, _ in b['problems'] if lvl == 'warn')
    if b['status'] in ('not found', 'no brain'):
        return '<span class="st bad">{}</span>'.format(E(b['status']))
    if warn:
        return '<span class="st warn">{} to fix</span>'.format(warn)
    if b['status'] == 'archived':
        return '<span class="st quiet">archived</span>'
    return '<span class="st ok">ok</span>'


def render_page(brains, generated, home):
    projects = [b for b in brains if b['kind'] == 'project']
    nav = []
    for b in brains:
        warn = sum(1 for lvl, _ in b['problems'] if lvl == 'warn')
        dot = '<span class="dot {}"></span>'.format('bad' if b['status'] in ('not found', 'no brain') else 'warn' if warn else 'ok')
        sub = 'global' if b['kind'] == 'global' else b['status'] + (' · open' if b.get('workspace') else '')
        nav.append('<button type="button" class="nav{arch}" data-go="{id}">{dot}<span class="nn">{name}</span><span class="ns">{sub}</span></button>'.format(
            arch=' arch' if b['status'] == 'archived' else '', id=b['id'], dot=dot, name=E(b['name']), sub=E(sub)))
    rows = []
    for b in brains:
        size = b['always_size']
        over = size is not None and size > ALWAYS_LIMIT
        rows.append('<tr data-go="{id}" tabindex="0"><td><strong>{name}</strong><span class="sub">{kind}</span></td><td class="mono">{where}</td>'
                    '<td class="num">{topics}</td><td class="num">{inbox}</td><td class="num{over}">{size}</td><td>{st}</td></tr>'.format(
                        id=b['id'], name=E(b['name']), kind='global' if b['kind'] == 'global' else E(b['status']),
                        where=E(b['where']), topics=b['topics'] if b['found'] else '—',
                        inbox='—' if b['inbox'] is None else b['inbox'], over=' over' if over else '',
                        size=size_text(size), st=status_cell(b)))
    attention = [(b, p) for b in brains for lvl, p in b['problems'] if lvl == 'warn']
    att = ''
    if attention:
        att = '<h2>Needs attention</h2><ul class="probs">{}</ul>'.format(''.join(
            '<li class="warn"><button type="button" class="linkish" data-go="{}">{}</button>: {}</li>'.format(b['id'], E(b['name']), inline(p))
            for b, p in attention))
    else:
        att = '<p class="allgood">Nothing needs attention.</p>'
    overview = '''<section class="brain" id="overview" data-brain="overview">
  <header class="bh"><div><p class="kicker">Overview</p><h1>Your brains</h1>
  <p class="where">The global brain and {np} project brain{s}. Pick one to read it.</p></div></header>
  <div class="tbl"><table class="ov"><thead><tr><th>Brain</th><th>Where</th><th class="num">Topic files</th><th class="num">Inbox</th><th class="num">Always-on size</th><th>Status</th></tr></thead>
  <tbody>{rows}</tbody></table></div>
  {att}
  <div class="howto"><h2>Changing something</h2>
  <p>This page is read-only. Hover a line and press <strong>Copy</strong> to copy its <code>file:line</code>, then paste it into Kiro chat with what you want, for example <em>“delete this rule”</em> or <em>“reword it to say …”</em>. Kiro shows the change before writing it.</p>
  <p>The page is a snapshot. Type <code>#brain-browse</code> in Kiro chat to refresh it.</p></div>
</section>'''.format(np=len(projects), s='' if len(projects) == 1 else 's', rows=''.join(rows), att=att)
    body = overview + '\n' + '\n'.join(render_brain(b) for b in brains)
    # one pass, so brain text that happens to contain "{{BODY}}" is never treated as a slot
    slots = {'GENERATED': E(generated), 'NAV': ''.join(nav), 'BODY': body}
    return re.sub(r'\{\{(GENERATED|NAV|BODY)\}\}', lambda m: slots[m.group(1)], PAGE)


PAGE = r'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<title>Brains · Kiro Overdrive</title>
<style>
:root{--bg:#FBFAF7;--surface:#fff;--subtle:#F4F4F5;--line:#E7E5E4;--ink:#18181B;--ink-2:#3F3F46;--muted:#5C5C66;--faint:#A1A1AA;
--accent:#6D28D9;--accent-soft:#EDE9FE;--ok:#047857;--warn-ink:#92400E;--warn-soft:#FFFBEB;--warn-line:#FDE68A;--bad:#9F1239;--bad-soft:#FFF1F2;
--code-bg:#F4F4F5;--font:"Segoe UI",system-ui,-apple-system,sans-serif;--mono:ui-monospace,"Cascadia Code",Consolas,Menlo,monospace;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0E0F1A;--surface:#161827;--subtle:#1E2033;--line:#2A2D44;--ink:#ECECF3;--ink-2:#C9CADB;--muted:#9A9CB3;--faint:#6B6E88;
--accent:#A78BFA;--accent-soft:#2A2350;--ok:#34D399;--warn-ink:#FCD34D;--warn-soft:#2A2312;--warn-line:#5B4A16;--bad:#FDA4AF;--bad-soft:#2B1420;--code-bg:#1E2033;color-scheme:dark}}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 var(--font)}
button{font:inherit;color:inherit}
code,.mono,pre{font-family:var(--mono);font-size:.86em}
code{background:var(--code-bg);padding:.05em .35em;border-radius:4px}
.top{position:sticky;top:0;z-index:5;display:flex;gap:16px;align-items:center;padding:12px 20px;background:var(--bg);border-bottom:1px solid var(--line)}
.top .t{font-weight:700;letter-spacing:-.01em;white-space:nowrap}
.top .gen{color:var(--muted);font-size:13px;white-space:nowrap}
.search{flex:1;max-width:520px;margin-left:auto;display:flex;align-items:center;gap:8px;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:6px 10px}
.search:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.search input{flex:1;border:0;outline:0;background:transparent;color:var(--ink);font:inherit}
.search kbd{font:12px var(--mono);color:var(--faint);border:1px solid var(--line);border-radius:4px;padding:0 5px}
.wrap{display:grid;grid-template-columns:260px minmax(0,1fr);min-height:calc(100vh - 57px)}
aside{border-right:1px solid var(--line);padding:16px 10px;position:sticky;top:57px;height:calc(100vh - 57px);overflow:auto}
aside .lbl{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:14px 10px 6px}
.nav{display:grid;grid-template-columns:10px 1fr;column-gap:10px;align-items:center;width:100%;text-align:left;border:0;background:none;padding:8px 10px;border-radius:8px;cursor:pointer}
.nav:hover{background:var(--subtle)}
.nav[aria-current="true"]{background:var(--accent-soft)}
.nav .nn{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nav .ns{grid-column:2;font-size:12px;color:var(--muted)}
.nav.arch .nn{color:var(--muted);font-weight:500}
.dot{width:8px;height:8px;border-radius:50%;background:var(--ok)}
.dot.warn{background:#D97706}.dot.bad{background:#E11D48}
main{padding:24px 32px 64px;min-width:0}
.bh h1{margin:0 0 4px;font-size:26px;letter-spacing:-.02em}
.kicker{margin:0;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--accent);font-weight:700}
.where{margin:0 0 16px;color:var(--muted)}
h2{font-size:16px;margin:28px 0 10px}
.tbl{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--surface);margin:10px 0}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
tr:last-child td{border-bottom:0}
th{font-size:12px;color:var(--muted);font-weight:600;background:var(--subtle)}
.num{text-align:right;font-variant-numeric:tabular-nums}
td.over{color:var(--bad);font-weight:600}
.ov tbody tr{cursor:pointer}.ov tbody tr:hover{background:var(--subtle)}
.ov .sub{display:block;font-size:12px;color:var(--muted)}
.st{font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap}
.st.ok{color:var(--ok)}.st.warn{background:var(--warn-soft);color:var(--warn-ink)}.st.bad{background:var(--bad-soft);color:var(--bad)}.st.quiet{color:var(--muted)}
.probs{list-style:none;padding:0;margin:8px 0 16px;display:grid;gap:6px}
.probs li{padding:8px 12px;border-radius:8px;border:1px solid var(--warn-line);background:var(--warn-soft);color:var(--warn-ink);font-size:14px}
.probs li.info{border-color:var(--line);background:var(--surface);color:var(--muted)}
.linkish{border:0;background:none;padding:0;font-weight:700;text-decoration:underline;cursor:pointer;color:inherit}
.allgood{color:var(--ok);font-weight:600}
.howto{margin-top:28px;color:var(--ink-2);max-width:72ch}
.tabs{display:flex;flex-wrap:wrap;gap:6px;border-bottom:1px solid var(--line);margin:8px 0 0;padding-bottom:8px}
.tab{border:1px solid var(--line);background:var(--surface);border-radius:999px;padding:4px 12px;cursor:pointer;font-size:14px;display:flex;gap:6px;align-items:center}
.tab[aria-selected="true"]{border-color:var(--accent);background:var(--accent-soft);color:var(--accent);font-weight:600}
.pill{font-size:11px;background:var(--subtle);border-radius:999px;padding:0 7px;color:var(--ink-2)}
.pill.quiet{color:var(--muted)}
.panel{margin-top:14px}
.fh{display:flex;flex-wrap:wrap;gap:10px;align-items:baseline;margin-bottom:8px}
.fname{font-family:var(--mono);font-size:13px;font-weight:600}
.meta{font-size:13px;color:var(--muted)}
.note{margin:4px 0 10px;padding:8px 12px;border-radius:8px;background:var(--subtle);color:var(--ink-2);font-size:14px}
.body{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px 6px}
div.ln{position:relative;display:grid;grid-template-columns:40px minmax(0,1fr) auto;column-gap:8px;align-items:baseline;padding:2px 6px;border-radius:6px}
.ln:hover{background:var(--subtle)}
.ln .no,td.no{font:12px var(--mono);color:var(--faint);text-align:right;user-select:none}
.ln .tx{min-width:0;overflow-wrap:anywhere}
.ln.it .tx{padding-left:calc(var(--in,0) * 18px)}
.bul{color:var(--faint);margin-right:8px}
.ln.h h2,.ln.h h3,.ln.h h4,.ln.h h5{margin:12px 0 4px;font-size:15px}
.ln.h h2{font-size:18px}.ln.h h3{font-size:16px}
.ln pre{margin:4px 0;padding:10px;background:var(--code-bg);border-radius:6px;overflow-x:auto;white-space:pre}
.body .tbl{margin:6px 0 6px 48px}
.lk{text-decoration:underline dotted;text-underline-offset:2px}
.cp{opacity:0;border:1px solid var(--line);background:var(--surface);border-radius:6px;padding:1px 8px;font-size:12px;cursor:pointer;color:var(--muted)}
.ln:hover .cp,tr.ln:hover .cp,.cp:focus-visible,.cpf{opacity:1}
.cp:hover{color:var(--accent);border-color:var(--accent)}
td.cpc{width:1%;white-space:nowrap}
.empty{color:var(--muted)}
mark{background:#FDE68A;color:#18181B;border-radius:3px}
.toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:var(--ink);color:var(--bg);padding:8px 14px;border-radius:8px;font-size:14px;opacity:0;transition:opacity .2s;pointer-events:none}
.toast.on{opacity:1}
.res{color:var(--muted);margin:0 0 12px}
body.searching .tabs,body.searching .probs,body.searching #overview{display:none}
body.searching .brain{margin-bottom:28px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (max-width:760px){.wrap{grid-template-columns:1fr}aside{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line)}main{padding:16px}.top{flex-wrap:wrap}.search{max-width:none;order:3;flex-basis:100%}}
</style>
</head>
<body>
<div class="top"><span class="t">Your brains</span><span class="gen">Snapshot from {{GENERATED}} · read-only</span>
<label class="search"><input id="q" type="search" placeholder="Search every brain" autocomplete="off" aria-label="Search every brain"><kbd>/</kbd></label></div>
<div class="wrap">
<aside><button type="button" class="nav" data-go="overview"><span class="dot"></span><span class="nn">Overview</span><span class="ns">every brain at a glance</span></button>
<p class="lbl">Brains</p>{{NAV}}</aside>
<main><p class="res" id="res" hidden></p>
{{BODY}}
</main></div>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<script>
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var current = 'overview';
  function show(id) {
    if (!document.getElementById(id)) id = 'overview';
    current = id;
    $$('.brain').forEach(function (b) { b.hidden = b.id !== id; });
    $$('aside .nav').forEach(function (n) { n.setAttribute('aria-current', n.getAttribute('data-go') === id ? 'true' : 'false'); });
    var h = id === 'overview' ? '' : '#' + id;
    if (location.hash !== h) history.replaceState(null, '', location.pathname + location.search + h);
    window.scrollTo(0, 0);
  }
  document.addEventListener('click', function (e) {
    var go = e.target.closest('[data-go]');
    if (go) { clearSearch(); show(go.getAttribute('data-go')); return; }
    var tab = e.target.closest('.tab');
    if (tab) {
      var sec = tab.closest('.brain');
      $$('.tab', sec).forEach(function (t) { t.setAttribute('aria-selected', t === tab ? 'true' : 'false'); });
      $$('.panel', sec).forEach(function (p) { p.hidden = p.id !== tab.getAttribute('data-panel'); });
      return;
    }
    var cp = e.target.closest('.cp');
    if (cp) {
      var ref = cp.getAttribute('data-ref') || cp.closest('[data-ref]').getAttribute('data-ref');
      copy(ref);
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && document.activeElement !== $('#q')) { e.preventDefault(); $('#q').focus(); }
    else if (e.key === 'Escape' && document.activeElement === $('#q')) { clearSearch(); $('#q').blur(); }
    else if (e.key === 'Enter' && e.target.matches('tr[data-go]')) show(e.target.getAttribute('data-go'));
  });
  function copy(text) {
    function done() { toast('Copied ' + text.replace(/^.*[\\/]/, '') + ': paste it into Kiro chat with your change'); }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
    function fallback() {
      var t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); done(); } catch (err) { toast(text); }
      document.body.removeChild(t);
    }
  }
  var tt;
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(function () { t.classList.remove('on'); }, 2400); }
  function clearSearch() {
    if (!document.body.classList.contains('searching')) return;
    $('#q').value = ''; search('');
  }
  function search(q) {
    var terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    var res = $('#res');
    if (!terms.length) {
      document.body.classList.remove('searching'); res.hidden = true;
      $$('.ln').forEach(function (l) { l.hidden = false; });
      $$('.brain').forEach(function (b) {
        if (b.id === 'overview') return;
        var sel = $('.tab[aria-selected="true"]', b);
        $$('.panel', b).forEach(function (p) { p.hidden = !sel || p.id !== sel.getAttribute('data-panel'); });
        $$('.tbl', b).forEach(function (t) { t.hidden = false; });
      });
      show(current);
      return;
    }
    document.body.classList.add('searching');
    var lines = 0, brains = 0;
    $$('.brain').forEach(function (b) {
      if (b.id === 'overview') { b.hidden = true; return; }
      var hits = 0;
      $$('.panel', b).forEach(function (p) {
        var n = 0;
        $$('.ln', p).forEach(function (l) {
          var q2 = l.getAttribute('data-q') || '';
          var ok = terms.every(function (t) { return q2.indexOf(t) !== -1; });
          l.hidden = !ok; if (ok) n++;
        });
        $$('.tbl', p).forEach(function (t) { t.hidden = !$$('.ln', t).some(function (l) { return !l.hidden; }); });
        p.hidden = n === 0; hits += n;
      });
      b.hidden = hits === 0; lines += hits; if (hits) brains++;
    });
    res.hidden = false;
    res.textContent = lines ? lines + ' matching line' + (lines === 1 ? '' : 's') + ' in ' + brains + ' brain' + (brains === 1 ? '' : 's') + '. Press Esc to clear.' : 'Nothing matches “' + q + '”. Press Esc to clear.';
  }
  $('#q').addEventListener('input', function (e) { search(e.target.value); });
  show((location.hash || '#overview').slice(1));
  // the browser scrolls to a #fragment once the page has loaded; start at the top instead
  window.addEventListener('load', function () { window.scrollTo(0, 0); });
})();
</script>
</body>
</html>
'''


# ------------------------------------------------------------------------------------------- main

def summary(brains):
    return [{
        'name': b['name'], 'kind': b['kind'], 'where': b['where'], 'status': b['status'],
        'workspace': bool(b.get('workspace')), 'topics': b['topics'], 'inbox': b['inbox'],
        'always_size': b['always_size'],
        'files': [{'path': f['path'], 'role': f['role'], 'size': f['size']} for f in b['files']],
        'problems': [{'level': lvl, 'text': p} for lvl, p in b['problems']],
    } for b in brains]


def main(argv=None):
    ap = argparse.ArgumentParser(description='Build a read-only page of your global brain and every project brain.')
    ap.add_argument('--workspace', action='append', default=None, help='a repo open in Kiro (repeat for each root)')
    ap.add_argument('--out', help='where to write the page (default ~/.kiro/brain-ui/index.html)')
    ap.add_argument('--no-open', action='store_true', help="don't open the page in the browser")
    ap.add_argument('--json', action='store_true', help='print what was found as JSON')
    a = ap.parse_args(argv)
    home = Path.home()
    if a.workspace is None:
        here = Path.cwd()
        a.workspace = [str(here)] if (here / '.kiro').is_dir() and key(here) != key(home) else []
    brains = build_model(home, [Path(w) for w in a.workspace])
    out = Path(a.out) if a.out else home / '.kiro' / 'brain-ui' / 'index.html'
    generated = dt.datetime.now().strftime('%Y-%m-%d %H:%M')
    try:
        out.parent.mkdir(parents=True, exist_ok=True)
        with open(out, 'w', encoding='utf-8', newline='\n') as f:
            f.write(render_page(brains, generated, home))
    except OSError as e:
        print("Couldn't write the page to {}: {}".format(out, e.strerror or e), file=sys.stderr)
        return 1
    opened = False
    if not a.no_open:
        try:
            opened = webbrowser.open(out.resolve().as_uri())
        except Exception:
            opened = False
    if a.json:
        print(json.dumps({'page': str(out), 'opened': opened, 'brains': summary(brains)}, indent=2))
        return 0
    projects = [b for b in brains if b['kind'] == 'project']
    print('Brain browser: {}'.format(out))
    print('Opened in your browser.' if opened else 'Open that file in your browser to see it.')
    print('Brains: {} (global brain + {} project{})'.format(len(brains), len(projects), '' if len(projects) == 1 else 's'))
    warn = [(b, p) for b in brains for lvl, p in b['problems'] if lvl == 'warn']
    if warn:
        print('Needs attention ({}):'.format(len(warn)))
        for b, p in warn:
            print('  - {}: {}'.format(b['name'], p))
    else:
        print('Nothing needs attention.')
    print('The page is read-only: make changes in Kiro chat.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
