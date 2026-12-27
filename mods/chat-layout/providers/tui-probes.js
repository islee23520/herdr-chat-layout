import { appHome, checking, exec, readTextFile } from 'herdr';
import { execPythonProbe, parseProbeJson, providerDir } from '../lib/py-transport.js';

const cache = new Map();

const runPy = async (scriptName, loader, args, machine, timeout = 10000) => {
  const scriptPath = !machine && scriptName ? `${providerDir(appHome)}/${scriptName}` : '';
  const source = machine || !scriptPath ? await loader() : '';
  if (!scriptPath && !source) return null;
  const res = await execPythonProbe({ exec, scriptPath, source, args, machine, timeout, appHomePath: appHome() });
  return res?.code === 0 ? parseProbeJson(res.stdout) : null;
};

const loadWorkerScript = async () => {
  if (cache.has('worker')) return cache.get('worker');
  const dir = providerDir(appHome);
  const helper = await readTextFile(`${dir}/agy_transcript.py`);
  const probe = await readTextFile(`${dir}/agy_worker_probe.py`);
  if (!helper || !probe) return null;
  const stripped = probe
    .replace(/^sys\.path\.insert\(.*$/m, '')
    .replace(/^from agy_transcript import .*$/m, '');
  const full = `${helper}\n${stripped}`;
  cache.set('worker', full);
  return full;
};

const loadDiffScript = async () => {
  if (cache.has('diff')) return cache.get('diff');
  const src = await readTextFile(`${providerDir(appHome)}/diff_probe.py`);
  if (src) cache.set('diff', src);
  return src || null;
};

const loadGitScript = async () => {
  if (cache.has('git')) return cache.get('git');
  const dir = providerDir(appHome);
  const manygit = await readTextFile(`${dir}/git_manygit.py`);
  const probe = await readTextFile(`${dir}/git_probe.py`);
  if (!manygit || !probe) return null;
  const stripped = probe
    .replace(/^from __future__ import annotations\s*$/m, '')
    .replace(/^sys\.path\.insert\(.*$/m, '')
    .replace(/^from git_manygit import .*$/m, '');
  const full = `${manygit}\n${stripped}`;
  cache.set('git', full);
  return full;
};

const loadDagScript = async () => {
  if (cache.has('dag')) return cache.get('dag');
  const src = await readTextFile(`${providerDir(appHome)}/dag_probe.py`);
  if (src) cache.set('dag', src);
  return src || null;
};

const loadConfigScript = async () => {
  if (cache.has('config')) return cache.get('config');
  const dir = providerDir(appHome);
  const helpers = await readTextFile(`${dir}/config_helpers.py`);
  const omoGraph = await readTextFile(`${dir}/omo_graph_helper.py`);
  const probe = await readTextFile(`${dir}/config_probe.py`);
  if (!helpers || !omoGraph || !probe) return null;
  const stripped = probe
    .replace(/^sys\.path\.insert\(.*$/m, '')
    .replace(/^from config_helpers import \([\s\S]*?\)\s*$/m, '')
    .replace(/^from omo_graph_helper import .*$/m, '');
  const full = `${helpers}\n${omoGraph}\n${stripped}`;
  cache.set('config', full);
  return full;
};

export const probeWorkerTranscript = async (convId, machine = null) => {
  if (checking() || !convId) return null;
  return runPy('agy_worker_probe.py', loadWorkerScript, [String(convId)], machine || null, 10000);
};

export const probeWorkspaceDiff = async (cwd, machine = null, filePath = '') => {
  if (checking() || !cwd) return null;
  return runPy('diff_probe.py', loadDiffScript, [String(cwd), String(filePath || '')], machine || null, 10000);
};

export const probeAgentConfig = async (provider, cwd = '', machine = null) => {
  if (checking() || !provider || provider === 'generic') return null;
  return runPy('config_probe.py', loadConfigScript, ['read', String(provider), String(cwd || '')], machine || null, 10000);
};

export const updateAgentConfig = async (provider, patch, cwd = '', machine = null) => {
  if (checking() || !provider || provider === 'generic' || !patch || typeof patch !== 'object') return null;
  return runPy('config_probe.py', loadConfigScript, ['set', String(provider), JSON.stringify(patch), String(cwd || '')], machine || null, 10000);
};

export const probeWorkspaceGit = async (cwd, machine = null, opts = {}) => {
  if (checking() || !cwd) return null;
  const args = [
    String(cwd), 'overview',
    '--scope', opts.scope || 'all',
    '--remotes', String(opts.remotes ?? '1'),
    '--depth', String(opts.depth ?? 3),
    '--tags', String(opts.tags ?? '1'),
  ];
  const data = await runPy('git_probe.py', loadGitScript, args, machine || null, 12000);
  if (data?.isRepo && machine && data.ghSource === 'none' && data.repoSlug) {
    const localGh = await runPy('git_probe.py', loadGitScript, [String(data.repoSlug), 'gh'], null, 8000);
    if (localGh && localGh.ghSource !== 'none') {
      data.prs = Array.isArray(localGh.prs) ? localGh.prs : [];
      data.issues = Array.isArray(localGh.issues) ? localGh.issues : [];
      data.ghSource = `local-${localGh.ghSource}`;
    }
  }
  return data;
};

export const probeGitCommitDetail = async (cwd, sha, machine = null) => {
  if (checking() || !cwd || !sha) return null;
  return runPy('git_probe.py', loadGitScript, [String(cwd), 'commit', String(sha)], machine || null, 8000);
};

export const probeWorkspaceDags = async (cwd, convId = '', machine = null) => {
  if (checking() || (!cwd && !convId)) return null;
  return runPy('dag_probe.py', loadDagScript, [String(cwd || ''), 'list', String(convId || '')], machine || null, 10000);
};

export const invalidateWorkspaceDag = async (cwd, runKey, target = 'failed', machine = null) => {
  if (checking() || !cwd || !runKey) return null;
  return runPy('dag_probe.py', loadDagScript, [String(cwd || ''), 'invalidate', String(runKey || ''), String(target || 'failed')], machine || null, 10000);
};
