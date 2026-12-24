import assert from 'node:assert/strict';
import test from 'node:test';
import { previewLinks, reviewDraft } from '../mods/chat-layout/lib/preview.js';
import { extractImages } from '../mods/chat-layout/lib/media.js';

test('recognizes local recordings and loopback links without treating remote paths as local', () => {
  const body = '[clip](F:/Game QA/clip.mp4) "F:/Game QA/clip.mp4" http://localhost:3000/?debug=1';
  assert.deepEqual(previewLinks(body), [
    { path: 'F:/Game QA/clip.mp4', type: 'Video' },
    { path: 'http://localhost:3000/?debug=1', type: 'Web' },
  ]);
  assert.deepEqual(previewLinks(body, 'other-machine'), []);
  assert.deepEqual(previewLinks('http://localhost.example.org https://127.0.0.1@evil.test [x](javascript:a) //host/share/test.mov'), []);
  assert.equal(previewLinks('[demo](build/index.html)', null, 'F:/project')[0].path, 'F:/project/build/index.html');
  assert.equal(previewLinks('file:///F:/demo%20clip.webm')[0].path, 'F:/demo clip.webm');
  assert.equal(previewLinks('F:\\QA\\a.mp4')[0].type, 'Video');
});

test('local image markdown accepts spaces and angle brackets', () => {
  assert.equal(extractImages('![test](F:/test folder/a.png)', '', null)[0].src, 'F:/test folder/a.png');
  assert.equal(extractImages('![test](<F:/test folder/a.png>)', '', null)[0].src, 'F:/test folder/a.png');
});

test('review preserves draft and frame timestamp without sending', () => {
  const draft = reviewDraft('existing', {source:'F:/clip.mp4', time:'00:01:04.060', note:'move left'});
  assert.ok(draft.startsWith('existing\nF:/clip.mp4 @ 00:01:04.060\nmove left\n'));
});
test('3D cards keep local models separate from shell and remote paths', () => {
  assert.deepEqual(previewLinks('F:/a.glb [x](F:/test dir/b.gltf) "F:/c.fbx"').map(x => x.type), ['3D','3D','3D']);
  assert.deepEqual(previewLinks('F:/a.glb.exe https://example.com/a.glb'), []);
});
