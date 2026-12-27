import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const PROV_DIR = path.resolve(import.meta.dirname, '../mods/chat-layout/providers');
const PROBE = path.join(PROV_DIR, 'omo_probe.py');
const HELPER = path.join(PROV_DIR, 'omo_transcript.py');

const COMMON = path.join(PROV_DIR, 'probe_common.py');
const stripInlined = (s) => s
  .replace(/^sys\.path\.insert\(.*$/gm, '')
  .replace(/^from (?:probe_common|omo_transcript) import (?:\([\s\S]*?\)|[^\n]+)$/gm, '');
const loadInlined = () => `${fs.readFileSync(COMMON, 'utf8')}\n${stripInlined(fs.readFileSync(HELPER, 'utf8'))}\n${stripInlined(fs.readFileSync(PROBE, 'utf8'))}`;

test('omo_probe reads ulw-loop goals, boulder plan checkboxes, and active DAG runs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-probe-test-'));
  try {
    const repo = path.join(tmp, 'repo');
    const loopDir = path.join(repo, '.omo', 'ulw-loop', 'sid-1');
    const dagDir = path.join(repo, '.omo', 'dags', 'runs');
    const planFile = path.join(repo, '.omo', 'plans', 'p.md');
    fs.mkdirSync(loopDir, { recursive: true });
    fs.mkdirSync(dagDir, { recursive: true });
    fs.mkdirSync(path.dirname(planFile), { recursive: true });

    fs.writeFileSync(path.join(loopDir, 'goals.json'), JSON.stringify({
      goals: [
        { id: 'G001', title: 'Build core', status: 'complete' },
        { id: 'G002', title: 'Run QA', status: 'in_progress' },
      ],
    }));
    fs.writeFileSync(planFile, '- [x] done\n- [ ] next\n');
    fs.writeFileSync(path.join(repo, '.omo', 'boulder.json'), JSON.stringify({
      plan_name: 'p.md',
      active_plan: planFile,
    }));
    fs.writeFileSync(path.join(dagDir, 'run1.json'), JSON.stringify({
      name: 'wave-1',
      status: 'running',
      nodes: { a: { status: 'completed' }, b: { status: 'running' } },
    }));

    const out = JSON.parse(execFileSync('python3', ['-B', PROBE, repo], {
      env: { ...process.env, HOME: tmp },
      encoding: 'utf8',
    }));

    assert.equal(out.provider, 'omo');
    assert.equal(out.goal.id, 'G002');
    assert.equal(out.goal.done, 1);
    assert.equal(out.goal.total, 2);
    assert.equal(out.plan.done, 1);
    assert.equal(out.plan.total, 2);
    assert.equal(out.dags[0].name, 'wave-1');
    assert.equal(out.dags[0].done, 1);
    assert.equal(out.artifacts[0].name, 'p.md');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('omo_probe parses session JSONL turns, thinking level, todos, prompts, subagents, and inline mode', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-sess-test-'));
  try {
    const repo = path.join(tmp, 'repo');
    const sessDir = path.join(tmp, '.omo', 'agent', 'sessions', '--repo--');
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(sessDir, { recursive: true });
    const noteFile = path.join(repo, 'notes.md');
    fs.writeFileSync(noteFile, '# Note\n');

    const rows = [
      { type: 'session', id: 'omo-s1', cwd: repo },
      { type: 'model_change', modelId: 'gpt-6.2-sol' },
      { type: 'thinking_level_change', thinkingLevel: 'xhigh' },
      { type: 'message', timestamp: '2026-12-24T01:00:00Z', message: { role: 'user', content: [{ type: 'text', text: 'Ship feature' }] } },
      { type: 'message', timestamp: '2026-12-24T01:00:02Z', message: { role: 'assistant', model: 'gpt-6.2-sol', usage: { totalTokens: 80000 }, content: [{ type: 'text', text: 'Checking repo.' }, { type: 'toolCall', id: 'tc1', name: 'task', arguments: { name: 'ui-worker', category: 'visual-engineering', task_summary: 'Fix layout' } }, { type: 'toolCall', id: 'tc2', name: 'write', arguments: { path: noteFile } }] } },
      { type: 'custom', customType: 'senpi.todo-state', data: { phases: [{ tasks: [{ content: 'Audit', status: 'completed' }, { content: 'Verify', status: 'in_progress' }] }] } },
      { type: 'message', timestamp: '2026-12-24T01:00:05Z', message: { role: 'assistant', model: 'gpt-6.2-sol', content: [{ type: 'text', text: 'Need confirmation.' }, { type: 'toolCall', id: 'tc-ask', name: 'ask_user_question', arguments: { questions: [{ question: 'Proceed?', multiSelect: false, options: [{ label: 'Yes', description: 'Continue' }, { label: 'No' }] }] } }] } },
    ];
    const fp = path.join(sessDir, 's1.jsonl');
    fs.writeFileSync(fp, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');

    const out = JSON.parse(execFileSync('python3', ['-B', '-c', loadInlined(), repo], {
      env: { ...process.env, HOME: tmp, OMO_CODING_AGENT_DIR: path.join(tmp, '.omo', 'agent') },
      encoding: 'utf8',
    }));
    assert.equal(out.provider, 'omo');
    assert.equal(out.convId, 'omo-s1');
    assert.equal(out.convSource, 'omo_session');
    assert.equal(out.model, 'gpt-6.2-sol');
    assert.equal(out.cycleMode, 'xhigh');
    assert.equal(out.ctxPct, 20);
    assert.equal(out.turns.length, 3);
    assert.equal(out.turns[1].text, 'Checking repo.');
    assert.match(out.turns[2].text, /Need confirmation\./);
    assert.match(out.turns[2].text, /Proceed\?/);
    assert.equal(out.todoDone, 1);
    assert.equal(out.todoTotal, 2);
    assert.equal(out.recentSubagents[0].name, 'ui-worker');
    assert.equal(out.artifacts[0].name, 'notes.md');
    assert.equal(out.pendingPrompt.kind, 'questions');
    assert.equal(out.pendingPrompt.questions[0].options[0], 'Yes — Continue');

    fs.appendFileSync(fp, JSON.stringify({ type: 'custom', customType: 'ask-user:settlement', data: {} }) + '\n');
    const cleared = JSON.parse(execFileSync('python3', ['-B', PROBE, repo], {
      env: { ...process.env, HOME: tmp, OMO_CODING_AGENT_DIR: path.join(tmp, '.omo', 'agent') },
      encoding: 'utf8',
    }));
    assert.equal(cleared.pendingPrompt, null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
