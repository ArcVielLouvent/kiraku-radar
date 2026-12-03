// KirakuStore radar: finds recent public posts where people ask about
// prompt / snippet / link management. No API keys needed.
import fs from 'node:fs';

const keywords = JSON.parse(fs.readFileSync('keywords.json', 'utf8'));
const seen = fs.existsSync('seen.json') ? JSON.parse(fs.readFileSync('seen.json', 'utf8')) : {};
const now = Math.floor(Date.now() / 1000);
const since = now - 60 * 60 * 24 * 2; // look back 2 days, dedupe via seen.json
const noise = /who is hiring|who wants to be hired|freelancer\? seeking|seeking freelancer|hiring/i;
const intent = /\?|looking for|recommend|alternative|is there|any tool|how do (you|i)|best way|suggest|struggl|annoying|tired of/i;

const found = [];
const notes = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (s = '') =>
  s.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&').replace(/&gt;/g, '>').replace(/&lt;/g, '<')
    .replace(/\s+/g, ' ').trim().slice(0, 400);

async function hn(q) {
  const url = `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent('"' + q + '"')}&tags=(story,comment)&numericFilters=created_at_i>${since}&hitsPerPage=20`;
  const r = await fetch(url);
  if (!r.ok) { notes.push(`HN ${r.status} for "${q}"`); return; }
  const j = await r.json();
  for (const h of j.hits || []) {
    const body = clean(h.comment_text || h.story_text || '');
    found.push({
      id: 'hn:' + h.objectID,
      source: 'Hacker News',
      kw: q,
      url: `https://news.ycombinator.com/item?id=${h.objectID}`,
      title: clean(h.title || h.story_title || '(comment)'),
      text: body,
    });
  }
}

const UA = 'script:kiraku-radar:0.1 (by /u/Arcsviel)';
let redditToken = null;
async function getRedditToken() {
  const id = process.env.REDDIT_CLIENT_ID, sec = process.env.REDDIT_CLIENT_SECRET;
  if (!id || !sec) return null;
  const r = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(id + ':' + sec).toString('base64'),
      'User-Agent': UA,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!r.ok) { notes.push(`Reddit token ${r.status} for "auth"`); return null; }
  return (await r.json()).access_token || null;
}

async function reddit(q) {
  const qs = `q=${encodeURIComponent(q)}&sort=new&t=week&limit=20&raw_json=1`;
  const url = redditToken ? `https://oauth.reddit.com/search?${qs}` : `https://www.reddit.com/search.json?${qs}`;
  const headers = { 'User-Agent': UA };
  if (redditToken) headers.Authorization = 'Bearer ' + redditToken;
  const r = await fetch(url, { headers });
  if (!r.ok) { notes.push(`Reddit ${r.status} for "${q}"`); return; }
  const j = await r.json();
  for (const c of j?.data?.children || []) {
    const d = c.data;
    if (d.created_utc < since) continue;
    found.push({
      id: 'rd:' + d.id,
      source: `Reddit r/${d.subreddit}`,
      kw: q,
      url: 'https://www.reddit.com' + d.permalink,
      title: clean(d.title),
      text: clean(d.selftext),
    });
  }
}

try { redditToken = await getRedditToken(); } catch (e) { notes.push(`Reddit token error for "auth": ${e.message}`); }

for (const q of keywords) {
  try { await hn(q); } catch (e) { notes.push(`HN error "${q}": ${e.message}`); }
  try { await reddit(q); } catch (e) { notes.push(`Reddit error "${q}": ${e.message}`); }
  await sleep(1500);
}

const fresh = [];
for (const f of found) {
  if (seen[f.id]) continue;
  seen[f.id] = now;
  const hay = (f.title + ' ' + f.text).toLowerCase();
  if (noise.test(f.title)) continue;
  if (!hay.includes(f.kw.toLowerCase())) continue;
  if (!intent.test(f.title + ' ' + f.text)) continue;
  fresh.push(f);
}

// keep seen.json small
const entries = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 3000);
fs.writeFileSync('seen.json', JSON.stringify(Object.fromEntries(entries)));

const blocked = [...new Set(notes.map((n) => n.split(' for ')[0]))];
if (fresh.length) {
  const date = new Date().toISOString().slice(0, 16).replace('T', ' ');
  fs.writeFileSync('issue.title', `Radar ${date} UTC - ${fresh.length} lead(s)`);
  let md = `Ask Claude: "cek radar" and I will draft replies for these.\n\n`;
  for (const f of fresh) {
    md += `### ${f.title}\n- ${f.source} | keyword: \`${f.kw}\`\n- ${f.url}\n> ${f.text || '(no body)'}\n\n`;
  }
  if (blocked.length) md += `\n_Notes: ${blocked.join(', ')} returned errors this run._\n`;
  fs.writeFileSync('issue.md', md);
}
console.log(`found=${found.length} fresh=${fresh.length} notes=${notes.length}`);
if (notes.length) console.log(notes.slice(0, 10).join('\n'));
