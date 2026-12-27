import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEFAULT_BOT_LABEL,
  DETECT_PY,
  discoverDoriHost,
  parseDetectOutput,
} from '../mods/chat-layout/lib/dori-client.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DORI_BRIDGE_CANDIDATES = [
  path.resolve(THIS_DIR, '../../../services/relay/server/dori-bridge.mjs'),
  path.resolve(THIS_DIR, '../../herdr-chat-mobile/gateway/server/dori-bridge.mjs'),
];
const SIBLING_DORI_BRIDGE = DORI_BRIDGE_CANDIDATES.find((p) => fs.existsSync(p)) || DORI_BRIDGE_CANDIDATES[0];

const createNoHttpGuardDir = (baseDir) => {
  const guardDir = path.join(baseDir, '__no_http__');
  fs.mkdirSync(path.join(guardDir, 'urllib'), { recursive: true });
  fs.writeFileSync(path.join(guardDir, 'urllib', '__init__.py'), 'raise RuntimeError("outbound HTTP forbidden in discovery")\n');
  fs.writeFileSync(path.join(guardDir, 'urllib', 'request.py'), 'raise RuntimeError("outbound HTTP forbidden in discovery")\n');
  fs.writeFileSync(path.join(guardDir, 'http.py'), 'raise RuntimeError("outbound HTTP forbidden in discovery")\n');
  return guardDir;
};

const makeSandboxEnv = (homeDir, extraEnv = {}) => {
  const guardDir = createNoHttpGuardDir(homeDir);
  const env = { ...process.env, HOME: homeDir, USERPROFILE: homeDir, PYTHONDONTWRITEBYTECODE: '1' };
  delete env.DORI_BOT_NAME;
  delete env.BOT_NAME;
  env.PYTHONPATH = env.PYTHONPATH ? `${guardDir}${path.delimiter}${env.PYTHONPATH}` : guardDir;
  return { ...env, ...extraEnv };
};

const makeDesktopExec = (homeDir, extraEnv = {}) => (bin, args = []) =>
  new Promise((resolve) => {
    execFile(
      bin,
      args,
      { env: makeSandboxEnv(homeDir, extraEnv), timeout: 10000 },
      (err, stdout, stderr) => {
        resolve({ code: err ? 1 : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
      },
    );
  });

const makeGatewayRunPy = (homeDir, extraEnv = {}) => (_machine, src, args = []) =>
  new Promise((resolve) => {
    execFile(
      'python3',
      ['-B', '-X', 'utf8', '-c', src, ...args],
      { env: makeSandboxEnv(homeDir, extraEnv), timeout: 10000 },
      (err, stdout) => {
        resolve(err ? '' : String(stdout || '').trim());
      },
    );
  });

const seedBaseDori = (homeDir, { withInbound = true } = {}) => {
  const dori = path.join(homeDir, '.dori');
  const state = path.join(dori, 'state');
  fs.mkdirSync(state, { recursive: true });
  if (withInbound) fs.writeFileSync(path.join(state, 'gemini-mcp-inbound.jsonl'), '');
  return dori;
};

test('dori-client DETECT_PY removes Slack HTTPS calls and matches unified precedence with gateway', async () => {
  assert.equal(/urllib|slack\.com\/api/i.test(DETECT_PY), false);
  const bridgeMod = fs.existsSync(SIBLING_DORI_BRIDGE)
    ? await import(pathToFileURL(SIBLING_DORI_BRIDGE).href)
    : null;

  const scenarios = [
    {
      name: 'env overrides config.json and manifest',
      extraEnv: { DORI_BOT_NAME: 'EnvOverrideBot' },
      setup: (dori) => {
        const fakeTok = ['xo', 'xb-never-called'].join('');
        fs.writeFileSync(path.join(dori, 'env'), `DORI_BOT_NAME="FileEnvBot"\nDORI_SLACK_TOKEN="${fakeTok}"\n`);
        fs.writeFileSync(path.join(dori, 'config.json'), JSON.stringify({ botName: 'ConfigBot' }));
        fs.writeFileSync(path.join(dori, 'manifest.json'), JSON.stringify({ features: { bot_user: { display_name: 'ManifestBot' } } }));
      },
      expected: 'EnvOverrideBot',
    },
    {
      name: '~/.dori/env file overrides config.json (export + quotes)',
      extraEnv: {},
      setup: (dori) => {
        fs.writeFileSync(path.join(dori, 'env'), 'export BOT_NAME="QuotedFileEnvBot"\n');
        fs.writeFileSync(path.join(dori, 'config.json'), JSON.stringify({ botName: 'ConfigBot' }));
      },
      expected: 'QuotedFileEnvBot',
    },
    {
      name: 'config.json resolves without env',
      extraEnv: {},
      setup: (dori) => {
        fs.writeFileSync(path.join(dori, 'config.json'), JSON.stringify({ name: 'ConfigNamedBot' }));
        fs.writeFileSync(path.join(dori, 'manifest.json'), JSON.stringify({ display_information: { name: 'ManifestBot' } }));
      },
      expected: 'ConfigNamedBot',
    },
    {
      name: 'manifest resolves without config.json',
      extraEnv: {},
      setup: (dori) => {
        fs.writeFileSync(path.join(dori, 'bot-manifest.json'), JSON.stringify({ features: { bot_user: { display_name: 'ManifestOnlyBot' } } }));
      },
      expected: 'ManifestOnlyBot',
    },
    {
      name: 'corrupt config.json + valid manifest resolves manifest label',
      extraEnv: {},
      setup: (dori) => {
        fs.writeFileSync(path.join(dori, 'config.json'), '{corrupt');
        fs.writeFileSync(path.join(dori, 'a-manifest.json'), '{also-corrupt');
        fs.writeFileSync(path.join(dori, 'b-manifest.json'), JSON.stringify({ display_information: { name: 'FallbackManifestBot' } }));
      },
      expected: 'FallbackManifestBot',
    },
    {
      name: 'all empty resolves neutral Direct Bot (never Dori)',
      extraEnv: {},
      setup: () => {},
      expected: DEFAULT_BOT_LABEL,
    },
  ];

  for (const sc of scenarios) {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-dori-client-'));
    try {
      const doriDir = seedBaseDori(tmpHome);
      sc.setup(doriDir);

      const dtInfo = await discoverDoriHost({
        machinesList: [],
        depsAddrList: [],
        appHome: () => path.join(tmpHome, 'no-app-home'),
        readTextFile: async () => null,
        exec: makeDesktopExec(tmpHome, sc.extraEnv),
        hc: async () => ({ code: 1, stdout: '' }),
        checking: () => false,
      });
      assert.equal(dtInfo.detected, true, `${sc.name}: expected detected=true`);
      assert.equal(dtInfo.label, sc.expected, `${sc.name}: label mismatch`);
      assert.notEqual(dtInfo.label, 'Dori', `${sc.name}: must never fall back to Dori`);

      if (bridgeMod) {
        const gwHelper = bridgeMod.createDoriHelper(makeGatewayRunPy(tmpHome, sc.extraEnv));
        const gwInfo = await gwHelper.detectDori([]);
        assert.equal(gwInfo?.detected, true, `${sc.name}: gateway should detect`);
        assert.equal(gwInfo.label, dtInfo.label, `${sc.name}: gateway & desktop labels must match identically`);
      }
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  }
});

test('dori-client handles missing ~/.dori cleanly and parses null/NO as null', async () => {
  assert.equal(parseDetectOutput('null'), null);
  assert.equal(parseDetectOutput('NO'), null);
  assert.equal(parseDetectOutput(''), null);
  assert.equal(parseDetectOutput('YES')?.label, DEFAULT_BOT_LABEL);

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hcl-dori-missing-'));
  try {
    const absent = await discoverDoriHost({
      machinesList: [],
      depsAddrList: [],
      appHome: () => path.join(tmpHome, 'no-app-home'),
      readTextFile: async () => null,
      exec: makeDesktopExec(tmpHome),
      hc: async () => ({ code: 1, stdout: '' }),
      checking: () => false,
    });
    assert.equal(absent.detected, false);

    seedBaseDori(tmpHome, { withInbound: false });
    const stateOnly = await discoverDoriHost({
      machinesList: [],
      depsAddrList: [],
      appHome: () => path.join(tmpHome, 'no-app-home'),
      readTextFile: async () => null,
      exec: makeDesktopExec(tmpHome),
      hc: async () => ({ code: 1, stdout: '' }),
      checking: () => false,
    });
    assert.equal(stateOnly.detected, false);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
