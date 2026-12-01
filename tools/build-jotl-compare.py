"""Side-by-side page of the Jaws of the Lion ability cards: HavenMap (images/character-abilities/jotl) against a reference folder of card scans.
Usage: python -I tools/build-jotl-compare.py [reference folder, default P:/Guido/boardgames/Worldhaven/characters/jotl/character-ability]
Reads <ref>/<DE|HA|RG|VW>/*.png, writes tools/review/jotl-ref/<code>/<file>.webp (copies at 70 percent quality, 300 px wide) and tools/review/jotl-compare.html.
A HavenMap card <code>-<slug>.webp is paired with the reference <slug>.png; the reference files a-<slug>.png and b-<slug>.png (the tutorial versions) are
shown next to it. Reference files without a HavenMap card (backs, player reference, halt cards) are listed at the end of each class, HavenMap cards without a
reference file are marked. Open it over http: http://localhost:8080/tools/review/jotl-compare.html. The copies are not committed."""
import html, os, re, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REF = (sys.argv[1] if len(sys.argv) > 1 else 'P:/Guido/boardgames/Worldhaven/characters/jotl/character-ability').replace('\\', '/').rstrip('/')
MINE = os.path.join(ROOT, 'images', 'character-abilities', 'jotl')
OUTD = os.path.join(ROOT, 'tools', 'review', 'jotl-ref')
CLASSES = [('DE', 'Demolitionist'), ('HA', 'Hatchet'), ('RG', 'Red Guard'), ('VW', 'Voidwarden')]
W = 300

PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Jaws of the Lion cards compared</title>
<style>
:root { --bg:#17130c; --panel:#241c13; --line:#4a3d28; --text:#eadfc8; --muted:#a89677; --accent:#d9a441; }
body { margin:0; background:var(--bg); color:var(--text); font:14px system-ui, sans-serif; }
header { position:sticky; top:0; z-index:5; display:flex; gap:8px; align-items:center; padding:8px 16px; background:var(--panel); border-bottom:1px solid var(--line); flex-wrap:wrap; }
header h1 { font-size:16px; margin:0 12px 0 0; }
button { font:inherit; color:var(--text); background:#2d2519; border:1px solid var(--line); border-radius:6px; padding:5px 12px; cursor:pointer; }
button[aria-pressed=true] { background:var(--accent); color:#1b150c; }
input { font:inherit; background:#120f0b; color:var(--text); border:1px solid var(--line); border-radius:6px; padding:5px 8px; }
main { padding:8px 16px 40px; }
.sum { color:var(--muted); }
.row { border-bottom:1px solid var(--line); padding:10px 0; }
.row h3 { margin:0 0 6px; font-size:15px; }
.cells { display:flex; gap:12px; flex-wrap:wrap; align-items:flex-start; }
figure { margin:0; width:var(--w,300px); }
figure img { width:100%; display:block; border-radius:8px; background:#000; }
figcaption { color:var(--muted); font-size:12px; margin-top:3px; word-break:break-all; }
figure.none div { aspect-ratio:5/7; display:flex; align-items:center; justify-content:center; border:1px dashed var(--line); border-radius:8px; color:var(--muted); }
figure.var { opacity:.9; }
h2 { font-size:15px; margin:24px 0 8px; }
</style></head><body>
<header><h1>Jaws of the Lion: HavenMap vs reference</h1>@@TABS@@<input id="q" type="search" placeholder="Card name" aria-label="Card name"><label>Width <input id="w" type="range" min="150" max="500" value="300"></label></header>
<main>@@SECTIONS@@</main>
<script>
const tabs = [...document.querySelectorAll('header [data-t]')], q = document.getElementById('q'), w = document.getElementById('w');
function show(c) {
  tabs.forEach(b => b.setAttribute('aria-pressed', b.dataset.t === c));
  document.querySelectorAll('.cls').forEach(d => { d.hidden = d.id !== c; });
  try { localStorage.setItem('jotlcmp', c); } catch (e) {}
}
tabs.forEach(b => b.addEventListener('click', () => show(b.dataset.t)));
q.addEventListener('input', () => { const s = q.value.trim().toLowerCase().replace(/ /g, '-'); document.querySelectorAll('.row').forEach(r => { r.hidden = !!s && !r.dataset.name.includes(s); }); });
w.addEventListener('input', () => document.documentElement.style.setProperty('--w', w.value + 'px'));
let c0 = 'DE'; try { c0 = localStorage.getItem('jotlcmp') || 'DE'; } catch (e) {}
show(tabs.some(b => b.dataset.t === c0) ? c0 : 'DE');
</script></body></html>
"""


def copy(code, name):
    dst = os.path.join(OUTD, code, name[:-4] + '.webp')
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    im = Image.open(f'{REF}/{code}/{name}').convert('RGB')
    im.thumbnail((W, 10000))
    im.save(dst, 'WEBP', quality=70)
    return f'jotl-ref/{code}/{name[:-4]}.webp'


def fig(src, caption, cls=''):
    return f'<figure{(" class=" + chr(34) + cls + chr(34)) if cls else ""}><img loading="lazy" src="{src}" alt=""><figcaption>{html.escape(caption)}</figcaption></figure>'


def pretty(slug):
    return slug.replace('-', ' ').title()


sections, counts = [], {}
for code, cname in CLASSES:
    low = code.lower()
    refs = sorted(f for f in os.listdir(f'{REF}/{code}') if f.lower().endswith('.png'))
    mine = sorted(f for f in os.listdir(MINE) if f.startswith(low + '-') and f.endswith('.webp'))
    base = {f[:-4]: f for f in refs if not re.match(r'^[a-z]-', f) and not f.startswith(low + '-')}
    var = {}
    for f in refs:
        m = re.match(r'^([a-z])-(.+)\.png$', f)
        if m and m.group(2) in base:
            var.setdefault(m.group(2), []).append(f)
    used, rows, nomatch = set(), [], 0
    for f in mine:
        slug = f[len(low) + 1:-5]
        cells = [fig(f'../../images/character-abilities/jotl/{f}', 'HavenMap ' + f)]
        if slug in base:
            used.add(base[slug])
            cells.append(fig(copy(code, base[slug]), 'Reference ' + base[slug]))
        else:
            nomatch += 1
            cells.append('<figure class="none"><div>no reference file</div></figure>')
        for vf in var.get(slug, []):
            used.add(vf)
            cells.append(fig(copy(code, vf), 'Reference ' + vf, 'var'))
        rows.append(f'<section class="row" data-name="{html.escape(slug)}"><h3>{html.escape(pretty(slug))}</h3><div class="cells">{"".join(cells)}</div></section>')
    rest = [f for f in refs if f not in used]
    extra = ''.join(fig(copy(code, f), 'Reference ' + f, 'var') for f in rest)
    counts[code] = (len(mine), len(base), nomatch, len(rest))
    sections.append(f'<div class="cls" id="{code}" hidden><p class="sum">{cname}: {len(mine)} HavenMap cards, {len(base)} reference cards, {nomatch} HavenMap cards without a reference file, '
                    f'{len(rest)} reference files not paired.</p>{"".join(rows)}<h2>Reference files not paired</h2><div class="cells">{extra}</div></div>')

tabs = ''.join(f'<button type="button" data-t="{c}">{n}</button>' for c, n in CLASSES)
out = PAGE.replace('@@TABS@@', tabs).replace('@@SECTIONS@@', ''.join(sections))
open(os.path.join(ROOT, 'tools', 'review', 'jotl-compare.html'), 'w', encoding='utf-8', newline='\n').write(out)
for c, v in counts.items():
    print(c, 'HavenMap', v[0], 'ref', v[1], 'no ref', v[2], 'ref unpaired', v[3])
