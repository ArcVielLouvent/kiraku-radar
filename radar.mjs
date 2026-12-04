// KirakuStore radar: finds recent public posts by people who NEED something
// (asking, complaining, looking for a tool) around prompts / snippets / bookmarks.
import fs from 'node:fs';
import { classify } from './filter.mjs';

const cfg = JSON.parse(fs.readFileSync('keywords.json', 'utf8'));
const seen = fs.existsSync('seen.json') ? JSON.parse(fs.readFileSync('seen.json', 'utf8')) : {};
const now = Math.floor(Date.now() / 1000);
const LOOKBACK = Math.max(1, parseInt(process.env.LOOKBACK_DAYS || '3', 10) || 3);
const since = now - 60 * 60 * 24 * LOOKBACK; // dedupe via seen.json
const HITS = LOOKBACK > 3 ? 100 : 30;
const UA = 'script:kiraku-radar:0.2 (by /u/Arcsviel)';

const found = [];
const notes = [];
const stats = {};
const bump = (src, k) => { stats[src] = stats[src] || { fetched: 0, leads: 0 }; stats[src][k]++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (s = '') =>
  s.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&#x2F;/g, '/')
    .replace(/\s+/g, ' ').trim().slice(0, 500);

async function hn(q) {
  const url = `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(q)}&tags=(story,comment)&numericFilters=created_at_i>${since}&hitsPerPage=${HITS}`;
  const r = await fetch(url);
  if (!r.ok) { notes.push(`HN ${r.status} for "${q}"`); return; }
  const j = await r.json();
  for (const h of j.hits || []) {
    bump('hn', 'fetched');
    found.push({
      id: 'hn:' + h.objectID, src: 'hn', source: 'Hacker News', kw: q,
      url: `https://news.ycombinator.com/item?id=${h.objectID}`,
      title: clean(h.title || h.story_title || '(comment)'),
      parent: clean(h.story_title || ''),
      text: clean(h.comment_text || h.story_text || ''),
    });
  }
}

async function se(q) {
  const url = `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=creation&q=${encodeURIComponent(q)}&site=softwarerecs&fromdate=${since}&pagesize=${HITS}`;
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) { notes.push(`SoftwareRecs ${r.status} for "${q}"`); return; }
  const j = await r.json();
  for (const it of j.items || []) {
    bump('softwarerecs', 'fetched');
    found.push({
      id: 'se:' + it.question_id, src: 'softwarerecs', source: 'Software Recommendations (StackExchange)', kw: q,
      url: it.link, title: clean(it.title), text: '', trusted: true,
    });
  }
}

let redditToken = null;
async function getRedditToken() {
  const id = process.env.REDDIT_CLIENT_ID, sec = process.env.REDDIT_CLIENT_SECRET;
  if (!id || !sec) return null;
  const r = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(id + ':' + sec).toString('base64'), 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!r.ok) { notes.push(`Reddit token ${r.status}`); return null; }
  return (await r.json()).access_token || null;
}
async function reddit(q) {
  const r = await fetch(`https://oauth.reddit.com/search?q=${encodeURIComponent(q)}&sort=new&t=week&limit=20&raw_json=1`, { headers: { 'User-Agent': UA, Authorization: 'Bearer ' + redditToken } });
  if (!r.ok) { notes.push(`Reddit ${r.status} for "${q}"`); return; }
  const j = await r.json();
  for (const c of j?.data?.children || []) {
    const d = c.data; if (d.created_utc < since) continue;
    bump('reddit', 'fetched');
    found.push({ id: 'rd:' + d.id, src: 'reddit', source: `Reddit r/${d.subreddit}`, kw: q, url: 'https://www.reddit.com' + d.permalink, title: clean(d.title), text: clean(d.selftext) });
  }
}

try { redditToken = await getRedditToken(); } catch (e) { notes.push(`Reddit token error: ${e.message}`); }
for (const q of cfg.hn_queries) { try { await hn(q); } catch (e) { notes.push(`HN error "${q}": ${e.message}`); } await sleep(800); if (redditToken) { try { await reddit(q); } catch (e) { notes.push(`Reddit error: ${e.message}`); } } }
for (const q of cfg.se_queries) { try { await se(q); } catch (e) { notes.push(`SE error "${q}": ${e.message}`); } await sleep(800); }

const fresh = [];
for (const f of found) {
  if (seen[f.id]) continue;
  seen[f.id] = now;
  const why = classify(f);
  if (!why) continue;
  f.why = why; bump(f.src, 'leads'); fresh.push(f);
}
const entries = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 4000);
fs.writeFileSync('seen.json', JSON.stringify(Object.fromEntries(entries)));
fs.writeFileSync('last-run.json', JSON.stringify({ at: new Date().toISOString(), stats, notes: notes.slice(0, 20), freshCount: fresh.length }, null, 1));

if (fresh.length) {
  const date = new Date().toISOString().slice(0, 16).replace('T', ' ');
  fs.writeFileSync('issue.title', `Radar ${date} UTC - ${fresh.length} lead(s)`);
  let md = `Ask Claude: "cek radar" and I will draft replies. These are people expressing a need, not product pages.\n\n`;
  for (const f of fresh.slice(0, 40)) md += `### ${f.title}\n- ${f.source} | ${f.why} | query: \`${f.kw}\`\n- ${f.url}\n${f.text ? '> ' + f.text + '\n' : ''}\n`;
  if (fresh.length > 40) md += `\n_${fresh.length - 40} more leads not shown (see last-run.json)._\n`;
  if (notes.length) md += `\n_Notes: ${[...new Set(notes.map((n) => n.split(' for ')[0]))].join(', ')}_\n`;
  fs.writeFileSync('issue.md', md);
}
console.log(JSON.stringify({ stats, fresh: fresh.length, notes: notes.length }));
