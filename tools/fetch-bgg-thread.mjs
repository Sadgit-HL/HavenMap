// Fetches a BoardGameGeek forum thread through the official XML API (xmlapi2/thread) and saves it as XML and plain text.
// Usage: BGG_TOKEN=<your application token> node tools/fetch-bgg-thread.mjs [thread id] [out folder]
//        PowerShell: $env:BGG_TOKEN = '<token>'; node tools/fetch-bgg-thread.mjs
// The token comes from registering an application at https://boardgamegeek.com/using_the_xml_api . Keep it out of the repo and out of chat.
// One request returns the whole thread; the script asks once and stops on any error.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const id = process.argv[2] || '3711368';
const out = resolve(process.argv[3] || 'import/forum');
const token = process.env.BGG_TOKEN;
if (!token) { console.error('Set BGG_TOKEN first (see the comment at the top of this file).'); process.exit(1); }

const res = await fetch(`https://boardgamegeek.com/xmlapi2/thread?id=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/xml' } });
const xml = await res.text();
if (!res.ok) { console.error(`HTTP ${res.status} ${res.statusText}\n${xml.slice(0, 300)}`); process.exit(1); }

const decode = s => s.replace(/&#10;/g, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const articles = [...xml.matchAll(/<article\b[^>]*?\bid="(\d+)"[^>]*?\busername="([^"]*)"[^>]*?\bpostdate="([^"]*)"[\s\S]*?<body>([\s\S]*?)<\/body>/g)]
  .map(m => ({ id: m[1], user: m[2], date: m[3], body: decode(m[4]).replace(/<[^>]+>/g, '') }));
mkdirSync(out, { recursive: true });
writeFileSync(join(out, `thread-${id}.xml`), xml);
writeFileSync(join(out, `thread-${id}.txt`), articles.map((a, i) => `#${i + 1} ${a.user} ${a.date} (article ${a.id})\n${a.body}\n`).join('\n----\n'));
console.log(`${articles.length} posts saved to ${out}`);
