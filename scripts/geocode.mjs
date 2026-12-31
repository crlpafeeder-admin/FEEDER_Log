// One-time (re-runnable) job: adds lat / lon to every facility in slic-directory.json.
// Run from the project folder:  node scripts/geocode.mjs
//
// Uses the free US Census batch geocoder (no key). Facilities that already have
// coordinates are left alone, so it can be run again after adding facilities.
//   geo: "exact"  = street address matched exactly
//   geo: "check"  = loose match (spelling, suffix or ZIP differs); worth a look on a map
//   geo: "manual" = typed in by hand; never replaced
// A loose match with another house number, state or street direction (N / S / E / W) is
// thrown away: it can be miles off, and no suggestion is better than a wrong one.
import { readFile, writeFile } from 'node:fs/promises';

const FILE = 'slic-directory.json';
const URL_BATCH = 'https://geocoding.geo.census.gov/geocoder/locations/addressbatch';
const list = JSON.parse(await readFile(FILE, 'utf8'));
const q = v => `"${String(v || '').replace(/"/g, '')}"`;

// Common spellings the Census files list differently.
const tidy = a => a
  .replace(/\b(STE|SUITE|UNIT|BLDG)\b.*$|#.*$/, '')
  .replace(/\bSH (\d+)/, 'STATE HWY $1')
  .replace(/\bRTE (\d+)/, 'STATE RTE $1')
  .replace(/\bTX-(\d+)/, 'STATE HWY $1')
  .replace(/\b(US )?HIGHWAY (\d+)/, 'US HWY $2')
  .replace(/\bINDUSTIAL\b/, 'INDUSTRIAL').replace(/\bPARD\b/, 'PARK').replace(/\bPLAZE\b/, 'PLAZA')
  .trim();

const directions = text => (text.toUpperCase().split(',')[0].match(/\b(NE|NW|SE|SW|N|S|E|W|NORTH|SOUTH|EAST|WEST)\b/g) || [])
  .map(d => ({ NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' }[d] || d));

// Loose matches checked by hand and found to be a different street or town.
const WRONG = {
  1939: '1200 WARD ST, CHESTER', 4009: '911 GRACE CT', 4096: '1042 LAUREL RIVER RD',
  7340: '15545 US HWY 70', 8565: '1050 BELL LN'
};

function isSafe(f, matched, exact) {
  if (f.state && !matched.includes(`, ${f.state},`)) return false;
  if (exact) return true;
  if (WRONG[f.slic] && matched.startsWith(WRONG[f.slic])) return false;
  const number = t => ((t.match(/^\s*(\d+(-\d+)?)/) || [])[1] || '').replace('-', '');
  if (!number(f.address) || number(f.address) !== number(matched)) return false;
  const parts = matched.split(',').map(t => t.trim());
  const sameZip = parts[3] === f.zip;
  const ours = directions(f.address), theirs = directions(matched);
  if (!ours.length || !theirs.length || ours.join() === theirs.join()) return true;
  // "573 N 1500 W" and "573 1500 W" are only the same place when the ZIP agrees too.
  if (/^\d+ [NSEW] \d+ [NSEW]$/.test(f.address) && !sameZip) return false;
  return ours.length !== theirs.length &&
    (ours.every(d => theirs.includes(d)) || theirs.every(d => ours.includes(d)));
}

async function run(benchmark, change) {
  const todo = list.map((f, i) => ({ f, i })).filter(({ f }) => f.lat == null && f.address);
  if (!todo.length) return;
  // Small batches, a few at a time: much faster than one long upload.
  const batches = [];
  for (let i = 0; i < todo.length; i += 200) batches.push(todo.slice(i, i + 200));
  const replies = await Promise.all(batches.map(async batch => {
    const form = new FormData();
    form.append('benchmark', benchmark);
    form.append('addressFile', new Blob([batch.map(({ f, i }) => {
      const a = { ...f, ...(change ? change(f) : {}) };
      return [i, q(a.address), q(a.city), q(a.state), q(a.zip)].join(',');
    }).join('\n')]), 'addresses.csv');
    const res = await fetch(URL_BATCH, { method: 'POST', body: form });
    if (!res.ok) throw new Error(`Census HTTP ${res.status}`);
    return res.text();
  }));
  for (const line of replies.join('\n').split('\n')) {
    const c = [...line.matchAll(/"([^"]*)"/g)].map(m => m[1]);
    if (c[2] !== 'Match') continue;
    const f = list[c[0]];
    if (!isSafe(f, c[4], c[3] === 'Exact' && !change)) { console.log(`REJECT ${f.slic || f.code}: ${f.address}, ${f.city} ${f.zip || ''} -> ${c[4]}`); continue; }
    const [lon, lat] = c[5].split(',').map(Number);
    f.lat = +lat.toFixed(5);
    f.lon = +lon.toFixed(5);
    f.geo = c[3] === 'Exact' && !change ? 'exact' : 'check';
    if (f.geo === 'check') console.log(`check ${f.slic || f.code}: ${f.address}, ${f.city} ${f.zip || ''} -> ${c[4]}`);
  }
}

await run('Public_AR_Current');
await run('Public_AR_Current', f => ({ address: tidy(f.address) }));
await run('Public_AR_Current', f => ({ address: tidy(f.address), zip: '' }));
await run('Public_AR_Current', f => ({ address: tidy(f.address), city: '' }));
await run('Public_AR_Census2020', f => ({ address: tidy(f.address) }));
await writeFile(FILE, '[\n' + list.map(f => JSON.stringify(f)).join(',\n') + '\n]\n');

const count = g => list.filter(f => (f.geo || 'none') === g).length;
console.log(`exact ${count('exact')}, check ${count('check')}, manual ${count('manual')}, none ${count('none')} of ${list.length}`);
list.filter(f => !f.geo).forEach(f => console.log(`none  ${f.slic || f.code}: ${[f.address, f.city, f.state, f.zip].filter(Boolean).join(', ')}`));
