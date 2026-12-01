"""Turns the posts of tools/forum-extract.py into a Markdown log of the play-by-forum campaign: party, scenarios, rounds, turns, aftermath.
Usage: python tools/forum-to-md.py [--posts pbf_thread/posts.json] [--out pbf_thread/campaign-log.md]
Rounds start at an initiative post (a post whose first line is "Initiative"); a scenario ends at a post with "Aftermath"; what comes after it until the next initiative post
is "between scenarios". Turns are the posts with "End of Turn" (the card lines are listed), card choices are the "Cards ..." lines. Every other post is kept as a note. Nothing is cut and no post is left out
(the quoted text of a reply is not repeated). Nothing is interpreted beyond that: the text of the post is the source."""
import argparse, json, re, datetime

ap = argparse.ArgumentParser()
ap.add_argument('--posts', default='pbf_thread/posts.json')
ap.add_argument('--out', default='pbf_thread/campaign-log.md')
args = ap.parse_args()
posts = json.load(open(args.posts, encoding='utf-8'))

def clean(t):
    t = re.sub(r'\[image[^\]]*\]', '', t)
    t = re.sub(r'^\s*[\w .\'-]+\s@\w+\s*$', '', t, flags=re.M)                       # "Name @user" reply header
    t = re.sub(r'[ \t]+', ' ', t)
    return re.sub(r'\n\s*\n+', '\n', t).strip()

def day(p): return p['date'][:10]
def flat(t): return re.sub(r"\s*\n\s*", " / ", t).strip(" /")

# who plays whom: "Sadgit as Hail, Irritable Enchanter" in the first post
party = {}
for m in re.finditer(r'(\w+) as ([A-Z][\w\' -]+?)(?:,\s*([^\n]+))?\n', posts[0]['text'] + '\n'):
    full, desc = m.group(2).strip(), (m.group(3) or '').strip()
    short, _, cls = full.partition(' the ')
    party[m.group(1)] = (short, cls or desc)
who = lambda p: party.get(p['user'], (p['author'], ''))[0]
def after_text(p):                                                                  # the part of the post from the Aftermath line on
    t = clean(p['text']); m = re.search(r'^\s*aftermath\s*$', t, re.I | re.M)
    return t[m.end():].strip() if m else t
gm = next(iter(party), '')

class Round:
    def __init__(self, n, post): self.n, self.start, self.init, self.items = n, post, clean(post['text']).split('\n'), []
sections = []                                                                       # {'kind': 'scenario'|'between', 'n', 'rounds', 'notes', 'after'}
cur = {'kind': 'scenario', 'n': 1, 'rounds': [], 'notes': [], 'after': None}; sections.append(cur)
rnd = None
for p in posts:
    t = clean(p['text'])
    first = t.split('\n')[0].strip().lower()
    if first.startswith('initiative'):
        if cur['kind'] == 'between':
            cur = {'kind': 'scenario', 'n': cur['n'] + 1, 'rounds': [], 'notes': [], 'after': None}; sections.append(cur)
        rnd = Round(len(cur['rounds']) + 1, p); cur['rounds'].append(rnd); continue
    if re.search(r'^\s*aftermath', t, re.I | re.M) and cur['kind'] == 'scenario' and cur['rounds']:
        cur['after'] = p; rnd = None
        cur = {'kind': 'between', 'n': cur['n'], 'rounds': [], 'notes': [], 'after': None}; sections.append(cur); continue
    target = rnd.items if rnd else cur['notes']
    if re.search(r'end of turn|^\s*eot|(top|bottom|def|default) action', t, re.I | re.M):
        kind = 'turn'
    elif re.search(r'^\s*cards?\b', t, re.I | re.M) or 'cards for the next round' in t.lower():
        kind = 'cards'
    else:
        kind = 'note'
        t = t or '(no text, picture only)'
    target.append((kind, p, t))

out = []
w = out.append
d0, d1 = day(posts[0]), day(posts[-1])
w('# GH2 play-by-forum campaign: "Our Favorite Haunt"')
w('')
w(f'Source: BoardGameGeek thread 3711368, pages {min(p["page"] for p in posts)} to {max(p["page"] for p in posts)}, {len(posts)} posts, {d0} to {d1}. Written by tools/forum-to-md.py from the saved pages; the posts are the source, this is a reading aid.')
w('')
w('## Party')
w('')
w('| Player (BGG) | Character | Class or title |')
w('|---|---|---|')
for u, (c, k) in party.items(): w(f'| {u} | {c} | {k} |')
w('')
w('## Progress')
w('')
w('| Scenario | From | To | Rounds | Result |')
w('|---|---|---|---|---|')
for s in sections:
    if s['kind'] != 'scenario': continue
    days = [day(r.start) for r in s['rounds']]
    res = flat(after_text(s['after'])) if s['after'] else 'not finished in these pages'
    w(f'| {s["n"]} | {days[0] if days else ""} | {day(s["after"]) if s["after"] else (days[-1] if days else "")} | {len(s["rounds"])} | {res} |')
w('')
for s in sections:
    if s['kind'] == 'scenario':
        w(f'## Scenario {s["n"]}')
        w('')
        for kind, p, t in s['notes']: w(f'- {day(p)} {who(p)} ({kind}): {flat(t)}')
        if s['notes']: w('')
        for r in s['rounds']:
            w(f'### Scenario {s["n"]}, round {r.n} ({day(r.start)})')
            w('')
            w(f'- Initiative ({who(r.start)}): {flat(chr(10).join(r.init))}')
            for kind, p, t in r.items:
                if kind == 'cards': w(f'- Cards, {who(p)}: {flat(t)}')
                elif kind == 'turn': w(f'- Turn, {who(p)}: {flat(t)}')
                else: w(f'- Note, {who(p)}: {flat(t)}')
            w('')
        if s['after']:
            w(f'### Aftermath, scenario {s["n"]} ({day(s["after"])}, {who(s["after"])})')
            w('')
            w('```')
            w(clean(s['after']['text']))
            w('```')
            w('')
    else:
        w(f'## Between scenario {s["n"]} and {s["n"] + 1}')
        w('')
        for kind, p, t in s['notes']: w(f'- {day(p)} {who(p)}: {flat(t)}')
        w('')
open(args.out, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
print(f'{len(sections)} sections, {sum(len(s["rounds"]) for s in sections)} rounds, {len(out)} lines -> {args.out}')
