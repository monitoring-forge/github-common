const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const workflow = fs.readFileSync('.github/workflows/dependabot-auto-merge.yml', 'utf8');
const scripts = [...workflow.matchAll(/          script: \|\n((?:            [^\n]*\n|\n)*)/g)]
  .map(match => match[1].split('\n').map(line => line.slice(12)).join('\n'));
assert.equal(scripts.length, 2);
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
const execute = new AsyncFunction('github', 'context', 'core', scripts[0]);
const merge = new AsyncFunction('github', 'context', 'core', 'process', scripts[1]);

async function scenario(change = () => {}) {
  const fullName = 'monitoring-forge/flagrun';
  const run = {id: 1, workflow_id: 2, run_attempt: 1, status: 'completed', conclusion: 'success',
    event: 'push', head_sha: 'tested', head_branch: 'dependabot/github_actions/dependencies-123',
    head_repository: {full_name: fullName}, path: '.github/workflows/test.yml'};
  const pr = {number: 34, state: 'open', user: {login: 'dependabot[bot]'}, draft: false, changed_files: 1,
    head: {sha: 'tested', ref: run.head_branch, repo: {full_name: fullName}}, base: {ref: 'main', sha: 'base'}};
  const state = {run, eventRun: {...run}, pr, latest: {...run},
    files: [{filename: '.github/workflows/tagpr.yml', status: 'modified'}],
    before: 'steps:\n  - uses: Songmu/tagpr@old # v1\n    env:\n      TOKEN: example\n',
    after: 'steps:\n  - uses: Songmu/tagpr@new # v2\n    env:\n      TOKEN: example\n',
    repository: {mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true}, merged: []};
  change(state);
  const github = {rest: {
    git: {getTree: async ({repo, tree_sha}) => {
      const source = repo === 'github-common';
      assert.equal(tree_sha, source ? 'v1' : 'tested');
      return {data: {tree: source ? state.source : state.head}};
    }},
    actions: {listRepoWorkflows: 'workflows', listWorkflowRunsForRepo: 'checks', getWorkflowRun: async () => ({data: state.run}), listWorkflowRuns: 'runs'},
    pulls: {list: 'prs', listFiles: 'files', get: async () => ({data: state.pr}),
      merge: async args => {state.merged.push(args); return {data: {merged: true, sha: 'merged'}};}},
    repos: {getLatestRelease: async () => ({data: {tag_name: 'v1'}}), get: async () => ({data: {}}), getContent: async args => ({data: {
      type: 'file', encoding: 'base64', content: Buffer.from(args.path === 'go.sum' ? (args.ref === 'base' ? state.oldSum : state.newSum) :
        (args.ref === 'base' ? state.before : state.after)).toString('base64'),
    }})},
  }, graphql: async (query, variables) => {
    if (state.graphql) return state.graphql(query, variables);
    return {repository: state.repository};
  }, paginate: async (method) => ({checks: state.checks, workflows: state.workflows, runs: [state.latest], prs: [state.pr], files: state.files})[method]};
  const context = {repo: {owner: 'monitoring-forge', repo: 'flagrun'},
    payload: {workflow_run: state.eventRun, repository: {default_branch: 'main'}}};
  const outputs = {};
  const core = {info() {}, setOutput(key, value) {outputs[key] = String(value);}};
  const appGithub = {rest: {pulls: {merge: github.rest.pulls.merge}}};
  github.rest.pulls.merge = async () => {throw new Error('Default token must not merge');};
  await execute(github, context, core);
  if (outputs['pull-number']) {
    assert.equal(outputs.workflows, state.workflowsPermission);
    await merge(appGithub, context, core, {env: {
      PR_NUMBER: outputs['pull-number'], HEAD_SHA: outputs['head-sha'], MERGE_METHOD: outputs['merge-method'],
    }});
  }
  return state.merged;
}
test('tagpr-only grouped update merges exactly the tested SHA', async () => {
  const [merge] = await scenario();
  assert.equal(merge.sha, 'tested'); assert.equal(merge.pull_number, 34); assert.equal(merge.merge_method, 'merge');
});
test('pull_request CI and squash-only repositories are supported', async () => {
  const [merge] = await scenario(s => {s.run.event = 'pull_request'; s.run.path = '.github/workflows/ci.yml';
    s.repository = {mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: false};});
  assert.equal(merge.merge_method, 'squash');
});
for (const [name, change] of Object.entries({
  'failed tests': s => {s.run.conclusion = 'failure';},
  'pending rerun': s => {s.run.status = 'in_progress';},
  'stale attempt': s => {s.run.run_attempt = 2;},
  'unrelated workflow': s => {s.run.path = '.github/workflows/tagpr.yml';},
  'untrusted event': s => {s.run.event = 'workflow_dispatch';},
  'fork run': s => {s.run.head_repository = {full_name: 'other/flagrun'};},
  'human author': s => {s.pr.user.login = 'human';},
  'draft': s => {s.pr.draft = true;},
  'fork PR': s => {s.pr.head.repo.full_name = 'other/flagrun';},
  'new head after testing': s => {s.pr.head.sha = 'untested';},
  'non-default base': s => {s.pr.base.ref = 'other';},
  'additional dependency': s => {s.before += '  - uses: actions/checkout@old\n'; s.after += '  - uses: actions/checkout@new\n';},
  'changed executable content': s => {s.after += '  - run: echo unsafe\n';},
  'indentation change': s => {s.after = s.after.replace('  - uses:', '    - uses:');},
  'non-workflow file': s => {s.files[0].filename = 'go.mod';},
  'renamed file': s => {s.files[0].status = 'renamed';},
  'truncated file list': s => {s.pr.changed_files = 2;},
  'empty diff': s => {s.files = []; s.pr.changed_files = 0;},
  'newer test run': s => {s.latest.id = 2;},
  'latest failed': s => {s.latest.conclusion = 'failure';},
  'latest pending': s => {s.latest.status = 'in_progress';},
  'latest attempt changed': s => {s.latest.run_attempt = 2;},
})) test(`does not merge: ${name}`, async () => assert.deepEqual(await scenario(change), []));

test('rebase-only repositories are supported', async () => {
  const [merge] = await scenario(s => {s.repository = {
    mergeCommitAllowed: false, squashMergeAllowed: false, rebaseMergeAllowed: true,
  };});
  assert.equal(merge.merge_method, 'rebase');
});
test('missing settings are not treated as disabled', async () => {
  await assert.rejects(scenario(s => {s.repository = {};}), /Could not determine enabled merge methods/);
});
test('explicitly disabled methods stop the merge', async () => {
  await assert.rejects(scenario(s => {s.repository = {
    mergeCommitAllowed: false, squashMergeAllowed: false, rebaseMergeAllowed: false,
  };}), /No merge method is enabled/);
});
test('read-only GITHUB_TOKEN can query merge methods', {skip: !process.env.MERGE_SETTINGS_TOKEN}, async () => {
  await scenario(s => {s.graphql = async (query) => {
    const [owner, repo] = process.env.GITHUB_REPOSITORY.split('/');
    const response = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {Authorization: `Bearer ${process.env.MERGE_SETTINGS_TOKEN}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({query, variables: {owner, repo}}),
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.errors, undefined);
    return result.data;
  };});
});

const hash = 'h1:' + 'A'.repeat(43) + '=';
function goScenario(change = () => {}) {
  return scenario(s => {
    s.files = ['go.mod', 'go.sum'].map(filename => ({filename, status: 'modified'}));
    s.pr.changed_files = 2;
    s.before = 'module example.org/test\n\ngo 1.25\n\nrequire golang.org/x/sys v0.9.1\n' +
      '\nrequire (\n\tgolang.org/x/time v0.2.0 // indirect\n)\n';
    s.oldSum = ['golang.org/x/sys v0.9.1', 'golang.org/x/time v0.2.0', 'example.org/other v1.0.0']
      .map(key => key + ' ' + hash + '\n' + key + '/go.mod ' + hash + '\n').join('');
    const bump = text => text.replaceAll('v0.9.1', 'v0.10.0').replaceAll('v0.2.0', 'v0.2.1');
    s.after = bump(s.before);
    s.newSum = bump(s.oldSum);
    change(s);
  });
}
for (const name of ['sync', 'sys', 'term', 'text']) {
  test('merges x/' + name + ' minor and indirect x/time patch', async () => {
    const result = await goScenario(s => {
      for (const key of ['before', 'after', 'oldSum', 'newSum']) s[key] = s[key].replaceAll('/sys', '/' + name);
    });
    assert.deepEqual(result.map(m => m.sha), ['tested']);
  });
}
for (const [name, change] of Object.entries({
  'unlisted module': s => {
    for (const key of ['before', 'after', 'oldSum', 'newSum']) s[key] = s[key].replaceAll('/sys', '/net');
  },
  'go version': s => {s.after = s.after.replace('1.25', '1.26');},
  'toolchain': s => {s.after += 'toolchain go1.26.0\n';},
  'replace': s => {s.after += 'replace example.org/other => ../other\n';},
  'indirect flag': s => {s.after = s.after.replace(' // indirect', '');},
  'extra sum': s => {s.newSum += 'example.org/new v1.0.0 ' + hash + '\n';},
  'unrelated removal': s => {s.newSum = s.newSum.split('example.org')[0];},
  'rewritten checksum': s => {s.newSum = s.newSum.replace('other v1.0.0 h1:A', 'other v1.0.0 h1:B');},
  'missing new checksums': s => {s.newSum = s.oldSum;},
  'missing sum file': s => {s.files.pop(); s.pr.changed_files--;},
  'extra file': s => {s.files.push({filename: 'main.go', status: 'modified'}); s.pr.changed_files++;},
  'failed CI': s => {s.latest.conclusion = 'failure';},
  ...Object.fromEntries(['v1.0.0', 'v0.8.9', 'v0.9.0', 'v0.10.0-rc.1', 'v0.10.0-20260101000000-abcdef123456']
    .map(version => [version, s => {
      for (const key of ['after', 'newSum']) s[key] = s[key].replaceAll('v0.10.0', version);
    }])),
})) test('rejects Go update: ' + name, async () => assert.deepEqual(await goScenario(change), []));

function syncScenario(change = () => {}) {
  return scenario(s => {
    s.pr.user = {id: 312405152, login: 'monitoring-forge-files-sync-action[bot]'};
    s.pr.labels = [{name: 'automated'}, {name: 'file-sync'}];
    s.run.head_branch = s.pr.head.ref = 'files-sync/monitoring-forge-github-common-0';
    s.files = [{filename: '.github/dependabot.yml', status: 'added'}];
    s.source = [{path: '.github/dependabot-for-sync.yml', mode: '100644', sha: 'blob'}];
    s.head = [{...s.source[0], path: s.files[0].filename}];
    s.workflows = [{id: 2, path: s.run.path, state: 'active'}];
    s.checks = [s.run];
    change(s);
    s.eventRun = {...s.run};
    s.latest = {...s.run};
  });
}
function benchmark(s) {
  const path = '.github/workflows/benchmark.yml';
  s.workflows.push({id: 3, path, state: 'active'});
  s.checks.push({...s.run, id: 4, path, workflow_id: 3, event: 'pull_request'});
}
test('sync accepts mapped source files without workflow write permission', async () => {
  assert.equal((await syncScenario())[0].sha, 'tested');
});
test('benchmark completion can trigger sync merge after tests, including workflow changes', async () => {
  const result = await syncScenario(s => {
    benchmark(s);
    s.run = s.checks[1];
    s.pr.changed_files++;
    const path = '.github/workflows/dependabot-auto-merge.yml';
    s.files.push({filename: path, status: 'modified'});
    s.head.push({path, mode: '100644', sha: 'workflow'});
    s.source.push(s.head[1]);
    s.workflowsPermission = 'write';
  });
  assert.equal(result.length, 1);
});
for (const [name, change] of Object.entries({
  'different bot': s => {s.pr.user.id++;},
  'missing label': s => {s.pr.labels.pop();},
  'unexpected branch': s => {s.pr.head.ref = s.run.head_branch = 'other';},
  'unlisted path': s => {s.files[0].filename = 'README.md';},
  'deleted file': s => {s.files[0].status = 'removed';},
  'different blob': s => {s.head[0].sha = 'other';},
  'symlink': s => {s.head[0].mode = '120000';},
  'missing test': s => {benchmark(s); s.checks.shift(); s.run = s.checks[0];},
  'missing benchmark': s => {benchmark(s); s.checks.pop();},
  'failed benchmark': s => {benchmark(s); s.checks[1].conclusion = 'failure';},
  'pending CodeQL': s => {s.checks.push({...s.run, path: 'dynamic/github-code-scanning/codeql', status: 'queued'});},
  'failed second event': s => {s.checks.push({...s.run, event: 'pull_request', conclusion: 'failure'});},
})) test('rejects sync: ' + name, async () => assert.deepEqual(await syncScenario(change), []));
