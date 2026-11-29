/* Configure the GitHub remote using the uploaded PAT.
 * Never prints the token. Stores it in .git/credentials, which is excluded
 * from workspace snapshots, then removes the plaintext upload.
 */
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const NAME = '2addccbe-698d-43bb-bda8-f34231a4b501.txt';
const UPLOAD = ['/home/user/uploads/', '../uploads/', './uploads/']
  .map(d => new URL(d + NAME, new URL('file://' + process.cwd() + '/')))
  .map(u => u.pathname).find(p => fs.existsSync(p));
if (!UPLOAD) { console.log('ERROR: upload not found'); process.exit(1); }
const REPO = 'https://github.com/dpai-repo/deadweight.git';
const CRED = '/home/user/deadweight/.git/credentials';

const raw = fs.readFileSync(UPLOAD, 'utf8');
// accept a bare token, or a line like "PAT: xxx" / "token=xxx"
const m = raw.match(/(github_pat_[A-Za-z0-9_]+|ghp_[A-Za-z0-9]+)/);
const token = m ? m[1] : raw.trim().split(/\s+/).pop();
if (!token || token.length < 20) {
  console.log('ERROR: no usable token found in upload. Shape:',
    JSON.stringify(raw.slice(0, 12).replace(/./g, '*')), 'len', raw.length);
  process.exit(1);
}
const kind = token.startsWith('github_pat_') ? 'fine-grained PAT' :
             token.startsWith('ghp_') ? 'classic PAT' : 'unknown-format token';
console.log('credential detected:', kind, '| length', token.length,
  '| fingerprint', token.slice(0, 4) + '…' + token.slice(-2), '(masked)');

const sh = (c) => execSync(c, { cwd: '/home/user/deadweight', encoding: 'utf8' }).trim();

fs.writeFileSync(CRED, `https://x-access-token:${token}@github.com\n`, { mode: 0o600 });
fs.chmodSync(CRED, 0o600);
try { sh(`git config credential.helper 'store --file=${CRED}'`); } catch (e) {}
try { sh(`git remote remove origin`); } catch (e) {}
sh(`git remote add origin ${REPO}`);
sh('git config user.name "dpai-repo"');
sh('git config user.email "dpai-repo@users.noreply.github.com"');

console.log('remote:', sh('git remote -v').split('\n')[0]);
console.log('--- authenticating ---');
try {
  const out = sh('git ls-remote --heads origin 2>&1');
  console.log(out === '' ? 'AUTH OK — remote repository is empty' : 'AUTH OK — remote heads:\n' + out);
} catch (e) {
  console.log('AUTH FAILED:', String(e.stdout || e.message).replace(new RegExp(token, 'g'), '***'));
  process.exit(2);
}
// remove the plaintext upload now that it is stored in the excluded path
fs.unlinkSync(UPLOAD);
console.log('plaintext upload removed; token lives only in .git/credentials (snapshot-excluded)');
