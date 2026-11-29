/* Authenticate to GitHub with an uploaded PAT and push both branches.
 *
 *   node tools/push-remote.mjs
 *
 * Looks for a token in any file under uploads/ (bare token, or embedded in
 * text). Never prints the token. Stores it in .git/credentials, which is
 * excluded from workspace snapshots, and deletes the plaintext upload
 * after a successful push.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = process.cwd();
const CRED = path.join(ROOT, '.git', 'credentials');
const UPLOAD_DIRS = ['/home/user/uploads', path.resolve(ROOT, '../uploads'), path.resolve(ROOT, 'uploads')];
const TOKEN_RE = /(github_pat_[A-Za-z0-9_]{20,}|ghp_[A-Za-z0-9]{20,})/;

function findToken() {
  for (const dir of UPLOAD_DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (!fs.statSync(p).isFile()) continue;
      let s;
      try { s = fs.readFileSync(p, 'utf8'); } catch { continue; }
      const m = s.match(TOKEN_RE);
      if (m) return { token: m[1], file: p };
      const bare = s.trim();
      if (/^[A-Za-z0-9_]{30,}$/.test(bare)) return { token: bare, file: p };
    }
  }
  return null;
}

const sh = (c, opts = {}) => execSync(c, { cwd: ROOT, encoding: 'utf8', ...opts }).trim();
const redact = (s, t) => String(s).split(t).join('***');

const found = findToken();
if (!found) {
  console.log('NO TOKEN FOUND.');
  console.log('Upload a .txt file containing only the PAT (github_pat_… or ghp_…).');
  console.log('Required permission: Contents = Read and write, on dpai-repo/deadweight.');
  process.exit(1);
}
const { token, file } = found;
console.log('token found in', path.basename(file),
  '| type', token.startsWith('github_pat_') ? 'fine-grained' : 'classic',
  '| masked', token.slice(0, 4) + '…' + token.slice(-2));

fs.writeFileSync(CRED, `https://x-access-token:${token}@github.com\n`, { mode: 0o600 });
fs.chmodSync(CRED, 0o600);
sh(`git config credential.helper 'store --file=${CRED}'`);
try { sh('git remote get-url origin'); }
catch { sh('git remote add origin https://github.com/dpai-repo/deadweight.git'); }

try {
  console.log('--- pushing main ---');
  console.log(sh('git push -u origin main 2>&1'));
  console.log('--- pushing m2-clamp ---');
  console.log(sh('git push -u origin m2-clamp 2>&1'));
  console.log('--- remote heads ---');
  console.log(sh('git ls-remote --heads origin 2>&1'));
  fs.unlinkSync(file);
  console.log('plaintext upload removed; credential kept in .git/credentials (snapshot-excluded)');
  console.log('\nNEXT: open a PR from m2-clamp → main.');
} catch (e) {
  console.log('PUSH FAILED:\n' + redact(e.stdout || e.stderr || e.message, token));
  console.log('\nCheck the PAT has Contents: Read and write on dpai-repo/deadweight,');
  console.log('and that it has not expired.');
  process.exit(2);
}
