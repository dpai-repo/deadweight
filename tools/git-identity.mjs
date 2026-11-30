/* Verify/configure the repository-local Git identity after a workspace reset.
 *
 *   node tools/git-identity.mjs          # verify token owner; set local identity
 *   node tools/git-identity.mjs --check  # verify without changing configuration
 *
 * Authentication and commit attribution are separate: a PAT can push commits
 * authored by anyone. This tool checks the token's GitHub account against the
 * origin repository owner, then uses GitHub's ID-based private noreply email.
 * It never changes global Git configuration and never prints the token.
 */
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const CHECK = process.argv.includes('--check');

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

function readToken() {
  if (process.env.GITHUB_TOKEN || process.env.GH_TOKEN)
    return process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const file = path.join(ROOT, '.git', 'credentials');
  if (!fs.existsSync(file))
    throw new Error('No GitHub token. Restore .git/credentials or set GITHUB_TOKEN.');
  // Accept both x-access-token and an account-name credential username.
  const match = fs.readFileSync(file, 'utf8').match(/https:\/\/[^:@\s]+:([^@\s]+)@github\.com/);
  if (!match) throw new Error('No GitHub credential found in .git/credentials.');
  return match[1];
}

function account(token) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.github.com', path: '/user', method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'deadweight-git-identity',
      },
    }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200)
          return reject(new Error(`GitHub identity lookup failed (HTTP ${res.statusCode}).`));
        try {
          const user = JSON.parse(body);
          if (!user.login || !Number.isInteger(user.id))
            return reject(new Error('GitHub returned no usable account identity.'));
          resolve(user);
        } catch { reject(new Error('GitHub returned an invalid identity response.')); }
      });
    });
    req.on('error', () => reject(new Error('GitHub identity lookup failed (network error).')));
    req.setTimeout(20000, () => req.destroy(new Error('GitHub identity lookup timed out.')));
    req.end();
  });
}

try {
  const remote = git('remote', 'get-url', 'origin');
  const owner = remote.match(/github\.com[:/]([^/]+)\/[^/]+?$/i)?.[1];
  if (!owner) throw new Error('origin must be a GitHub repository URL.');
  const user = await account(readToken());
  if (user.login.toLowerCase() !== owner.toLowerCase())
    throw new Error(`Token belongs to ${user.login}, but origin is owned by ${owner}. Identity not changed.`);

  const name = user.login;
  const email = `${user.id}+${user.login}@users.noreply.github.com`;
  const local = key => {
    try { return git('config', '--local', '--get', key); } catch { return ''; }
  };
  if (CHECK) {
    if (local('user.name') !== name || local('user.email') !== email)
      throw new Error('Repository-local identity differs. Run node tools/git-identity.mjs before committing.');
    console.log(`Git identity OK: ${name} <${email}> (repository-local only).`);
  } else {
    git('config', '--local', 'user.name', name);
    git('config', '--local', 'user.email', email);
    console.log(`Git identity configured: ${name} <${email}> (repository-local only).`);
  }
} catch (error) {
  // Errors contain account/configuration metadata, never credential material.
  console.error(error.message);
  process.exitCode = 1;
}
