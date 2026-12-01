"""Reads saved BoardGameGeek thread pages (SavePage WE html files named 1.html, 2.html ...) and writes every post as JSON.
Usage: python tools/forum-extract.py [--dir pbf_thread] [--from 1] [--to 10] [--out pbf_thread/posts.json]
A post: { page, n (position on the page), id, author (BGG name), user (profile name), date (ISO), edited (bool), text, quote }.
Text keeps line breaks; images become [image: alt or file name]; spoilers are kept in the text; the page chrome (tip buttons, avatars, badges) is dropped."""
import argparse, glob, html, json, os, re, sys

ap = argparse.ArgumentParser()
ap.add_argument('--dir', default='pbf_thread')
ap.add_argument('--from', dest='a', type=int, default=1)
ap.add_argument('--to', dest='b', type=int, default=10)
ap.add_argument('--out', default=None)
args = ap.parse_args()
out = args.out or os.path.join(args.dir, 'posts.json')

def meta(art, prop):
    m = re.search(r'itemprop="%s"[^>]*content="([^"]*)"' % prop, art) or re.search(r'content="([^"]*)"[^>]*itemprop="%s"' % prop, art)
    return html.unescape(m.group(1)) if m else ''

def to_text(h):
    h = re.sub(r'<(script|style)[\s\S]*?</\1>', '', h)
    h = re.sub(r'<img\b[^>]*?\balt="([^"]*)"[^>]*>', lambda m: f' [image: {html.unescape(m.group(1))}] ' if m.group(1).strip() else ' [image] ', h)
    h = re.sub(r'<img\b[^>]*>', ' [image] ', h)
    h = re.sub(r'<br\s*/?>', '\n', h)
    h = re.sub(r'</(div|p|li|tr|blockquote|h\d)>', '\n', h)
    h = re.sub(r'<li\b[^>]*>', '- ', h)
    h = re.sub(r'<[^>]+>', '', h)
    h = html.unescape(h).replace('\xa0', ' ')
    h = re.sub(r'[ \t]+\n', '\n', h)
    h = re.sub(r'\n{3,}', '\n\n', h)
    return h.strip()

def markup_body(art):
    """The inner html of the first <gg-markup-content> of a post, up to its own closing tag: dice rolls and other widgets nest further
    <gg-markup-content> elements, so the tags are counted instead of stopping at the first closing tag."""
    m = re.search(r'<gg-markup-content>', art)
    if not m: return None
    depth, pos = 1, m.end()
    for t in re.finditer(r'<(/?)gg-markup-content[^>]*>', art[pos:]):
        depth += -1 if t.group(1) else 1
        if depth == 0: return art[pos:pos + t.start()]
    return art[pos:]

posts = []
files = sorted((int(os.path.basename(f).split('.')[0]), f) for f in glob.glob(os.path.join(args.dir, '[0-9]*.html')))
for page, f in files:
    if not args.a <= page <= args.b: continue
    s = open(f, encoding='utf-8', errors='replace').read()
    for n, art in enumerate(re.findall(r'<article[\s\S]*?</article>', s), 1):
        art = re.sub(r'data:[^"\']{50,}', 'DATA', art)
        raw = markup_body(art)
        if raw is None: continue
        quote = ''
        q = re.search(r'<blockquote[\s\S]*?</blockquote>', raw)
        if q: quote = to_text(q.group(0)); raw = raw.replace(q.group(0), '')
        date = (re.search(r'<time[^>]*datetime="([^"]*)"', art) or re.search(r'itemprop="datePublished"[^>]*content="([^"]*)"', art) or [None, ''])[1]
        pid = (re.search(r'/article/(\d+)', art) or re.search(r'id="(?:article|post)-?(\d+)"', art) or [None, ''])[1]
        posts.append({'page': page, 'n': n, 'id': pid, 'author': meta(art, 'name'), 'user': meta(art, 'alternateName'), 'date': date,
                      'edited': '(edited)' in art, 'text': to_text(raw), 'quote': quote})
json.dump(posts, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(f'{len(posts)} posts from pages {args.a} to {args.b} written to {out}')
