const fs = require('node:fs');
const config = '.github/files-sync-config.yaml';
const exclusions = '.github/files-sync-exclude.txt';
const prefix = 'automation/files-sync-targets-';

function reconcile(text, ignore, repos, self) {
  const name = /^monitoring-forge\/[a-z0-9_.-]+$/i;
  const excluded = new Set([self.toLowerCase()]);
  for (const line of ignore.split('\n')) {
    const entry = line.trim().toLowerCase();
    if (!entry || entry.startsWith('#')) continue;
    if (!name.test(entry)) throw new Error('Invalid exclusion: ' + entry);
    excluded.add(entry);
  }

  // Preserve comments and formatting outside the single trailing repositories list.
  const parts = text.split('\n    repositories:\n');
  if (parts.length !== 2 || !text.endsWith('\n')) throw new Error('Unexpected sync configuration');
  const current = parts[1].slice(0, -1).split('\n').map(line => {
    const entry = line.slice(8);
    if (!line.startsWith('      - ') || !name.test(entry)) throw new Error('Unexpected repository line: ' + line);
    return entry;
  });
  const keep = current.filter(r => !excluded.has(r.toLowerCase()) || r.toLowerCase() === self.toLowerCase());
  const removed = current.filter(r => excluded.has(r.toLowerCase()) && r.toLowerCase() !== self.toLowerCase());
  const seen = new Set([...excluded, ...current.map(r => r.toLowerCase())]);
  const added = [];
  for (const {full_name: repo, archived, disabled, fork} of repos) {
    if (archived || disabled || fork || seen.has(repo.toLowerCase())) continue;
    if (!name.test(repo)) throw new Error('Unexpected repository: ' + repo);
    added.push(repo);
    seen.add(repo.toLowerCase());
  }
  added.sort((a, b) => a.localeCompare(b, 'en'));
  const targets = keep.concat(added);
  if (!targets.length) throw new Error('Refusing to empty sync targets');
  const content = parts[0] + '\n    repositories:\n' + targets.map(r => '      - ' + r + '\n').join('');
  return {content, added, removed};
}

async function check({github, context, core}) {
  const {owner, repo} = context.repo;
  const repos = await github.paginate(github.rest.repos.listForOrg, {org: owner, type: 'all', per_page: 100});
  const visible = repos.filter(r => context.payload.repository.private || r.visibility === 'public');
  const result = reconcile(fs.readFileSync(config, 'utf8'), fs.readFileSync(exclusions, 'utf8'), visible, owner + '/' + repo);
  const {content, added, removed} = result;
  core.info(JSON.stringify({added, removed}));
  if (!added.length && !removed.length) return;
  const pulls = await github.paginate(github.rest.pulls.list, {owner, repo, base: 'main', state: 'open', per_page: 100});
  const open = pulls.filter(pr => pr.head.repo?.full_name === owner + '/' + repo && pr.head.ref.startsWith(prefix));
  if (open.length) {
    core.notice('Pending sync targets PR: ' + open[0].html_url + '. Recheck after review.');
    return;
  }
  fs.writeFileSync(config, content);
  core.setOutput('branch', prefix + context.runId + '-' + process.env.GITHUB_RUN_ATTEMPT);
  core.setOutput('changed', 'true');
  core.setOutput('body', ['Update files-sync-action targets.', ...added.map(r => '- Add `' + r + '`'),
    ...removed.map(r => '- Exclude `' + r + '`')].join('\n'));
}

module.exports = {reconcile, check};
