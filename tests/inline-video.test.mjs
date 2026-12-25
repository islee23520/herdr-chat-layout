import assert from 'node:assert/strict';
import test from 'node:test';
import { videoPosition } from '../mods/chat-layout/lib/video-position.js';
import { previewLinks } from '../mods/chat-layout/lib/preview.js';

const frame = { width:1000, height:800, top:120, viewport:400, offset:0, zoom:1.25,
  prefix:100, left:230, slotWidth:500, slotHeight:300 };

test('video follows scrolling without drawing over the header and composer', () => {
  const rect = videoPosition(frame).split(',').map(Number);
  assert.deepEqual(rect, [.23, 252.5/800, .5, .375, .15, .775]);
  const scrolled = videoPosition({...frame, offset:120}).split(',').map(Number);
  assert.equal(scrolled[1], 102.5/800);
  assert.equal(scrolled[4], .15);
  assert.equal(videoPosition({...frame, offset:350}), 'hide');
  assert.equal(videoPosition({...frame, prefix:500}), 'hide');
});

test('video waits for valid layout and updates with earlier rows', () => {
  for (const field of ['prefix','viewport','width','height','top','zoom','slotHeight']) {
    assert.equal(videoPosition({...frame, [field]:undefined}), 'hide');
  }
  assert.equal(videoPosition({...frame, prefix:150}).split(',')[1], String(302.5/800));
});

test('recognize local Markdown and reject remote paths', () => {
  assert.deepEqual(previewLinks('[read](docs/qa notes.md)', null, 'F:/project'), [
    {path:'F:/project/docs/qa notes.md',type:'Document'}
  ]);
  assert.equal(previewLinks('file:///F:/QA/Checklist.MARKDOWN')[0].type,'Document');
  assert.deepEqual(previewLinks('F:/notes.md', 'remote'),[]);
});
