const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {reconcile, check} = require('../.github/scripts/files-sync-targets.cjs');
const actual = fs.readFileSync('.github/files-sync-config.yaml', 'utf8');
const config = 'patterns:\n  - files: []\n    repositories:\n      - monitoring-forge/check_http2\n      - monitoring-forge/keep\n';
const ignore = fs.readFileSync('.github/files-sync-exclude.txt', 'utf8');
const self = 'monitoring-forge/github-common';
const repo = (name, flags = {}) => ({full_name: 'monitoring-forge/' + name, visibility: 'public', ...flags});

test('preserves existing config even with partial inventory', () => {
  const result = reconcile(config, '', [repo('CHECK_HTTP2'), repo('github-common'),
    repo('old', {archived:true}), repo('disabled', {disabled:true}), repo('fork', {fork:true})], self);
  assert.equal(result.content, config);
  assert.deepEqual(result.added, []);
  assert.doesNotThrow(() => reconcile(actual, ignore, [], self));
});
test('adds once, removes explicit exclusions, and converges', () => {
  const repos = [repo('zz'), repo('aa'), repo('AA'), repo('skip')];
  const excluded = '# comment\nmonitoring-forge/SKIP\nmonitoring-forge/CHECK_HTTP2\n';
  const r = reconcile(config, excluded, repos, self);
  assert.deepEqual(r.added, ['monitoring-forge/aa', 'monitoring-forge/zz']);
  assert.deepEqual(r.removed, ['monitoring-forge/check_http2']);
  assert.equal(reconcile(r.content, excluded, repos, self).content, r.content);
});
test('rejects malformed input', () => {
  assert.throws(() => reconcile(config, 'monitoring-forge/*', [], self));
  assert.throws(() => reconcile(config + 'other: true\n', '', [], self));
});
test('skips pending PRs and does not publish private names', async () => {
  const outputs = {}, logs = [];
  const github = {rest: {repos: {listForOrg: 'repos'}, pulls: {list: 'pulls'}},
    paginate: async (method, args) => {
      assert.equal(args.per_page, 100);
      return method === 'repos' ? [repo('new-test-target'), repo('secret', {visibility:'private'})] :
        [{head:{repo:{full_name:self}, ref:'automation/files-sync-targets-123'}}];
    }};
  await check({github, context:{repo:{owner:'monitoring-forge', repo:'github-common'}, payload:{repository:{private:false}}},
    core:{info: msg => logs.push(msg), notice: msg => logs.push(msg), setOutput:(k,v) => outputs[k]=v}});
  assert.deepEqual(outputs, {});
  assert.match(logs.join(), /Pending/);
  assert.doesNotMatch(logs.join(), /secret/);
});
