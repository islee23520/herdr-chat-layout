import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fnvHash, imageExt } from '../mods/chat-layout/lib/format.js';
import { ImageCacheManager } from '../mods/chat-layout/lib/media.js';

test('ImageCacheManager reuses persisted disk cache after reload even if original temp file was deleted', async () => {
  const appDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hcl-img-persist-'));
  try {
    const ref = { key: 'local||/tmp/deleted-shot.png', src: '/tmp/deleted-shot.png', label: 'deleted-shot.png', kind: 'local', machine: null, explicit: true };
    const cacheDir = path.join(appDir, 'data/chat-layout/img-cache');
    await fs.mkdir(cacheDir, { recursive: true });
    const dst = path.join(cacheDir, `${fnvHash(ref.key)}.${imageExt(ref.src)}`);
    await fs.writeFile(dst, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    let execCalled = false;
    const mgr = new ImageCacheManager({
      appHome: () => appDir,
      checking: () => false,
      fs,
      exec: async () => { execCalled = true; return { code: 1, stdout: '', stderr: 'missing' }; },
    });

    const jobs = [];
    let notified = 0;
    const cx = { spawn: (fn) => jobs.push(fn(cx)), notify: () => { notified += 1; } };
    mgr.ensure(cx, ref);
    await Promise.all(jobs);

    const entry = mgr.get(ref.key);
    assert.equal(entry?.status, 'ready');
    assert.equal(entry?.rel, `data/chat-layout/img-cache/${fnvHash(ref.key)}.png`);
    assert.equal(execCalled, false);
    assert.equal(notified >= 1, true);
  } finally {
    await fs.rm(appDir, { recursive: true, force: true });
  }
});
