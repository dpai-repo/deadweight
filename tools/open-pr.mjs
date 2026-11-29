/* Open a pull request using the PAT stored in .git/credentials.
 *
 *   node tools/open-pr.mjs <head> <base> <title-file>
 *
 * No dependencies (no gh CLI in this sandbox). Never prints the token.
 */
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

const ROOT = process.cwd();
const [head, base, titleFile] = process.argv.slice(2);
if (!head || !base || !titleFile) {
  console.error('usage: node tools/open-pr.mjs <head> <base> <body-file>');
  process.exit(1);
}

const cred = fs.readFileSync(path.join(ROOT, '.git', 'credentials'), 'utf8');
const token = cred.match(/x-access-token:([^@]+)/)[1];
const redact = (s) => String(s).split(token).join('***');

const text = fs.readFileSync(path.resolve(ROOT, titleFile), 'utf8');
const nl = text.indexOf('\n');
const title = text.slice(0, nl).trim();
const body = text.slice(nl + 1).trim();

const payload = JSON.stringify({ title, head, base, body });
const req = https.request({
  hostname: 'api.github.com',
  path: '/repos/dpai-repo/deadweight/pulls',
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${token}`,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'deadweight-tools',
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  },
}, (res) => {
  let buf = '';
  res.on('data', (c) => { buf += c; });
  res.on('end', () => {
    let j; try { j = JSON.parse(buf); } catch { j = null; }
    if (res.statusCode === 201) {
      console.log('PR #' + j.number + ' opened: ' + j.html_url);
    } else {
      console.log('HTTP ' + res.statusCode);
      console.log(redact(j ? JSON.stringify(j, null, 2) : buf));
      process.exit(2);
    }
  });
});
req.on('error', (e) => { console.log('ERROR ' + redact(e.message)); process.exit(2); });
req.end(payload);
