import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_CODE_LINES, MAX_TABLE_CELLS_PER_MSG, MAX_TABLE_ROWS, codeBlockWidth, computeColumnWidths, computeUserBubbleMaxWidth, displayWidth,
  fitColumnWidths, isStructureLine, parseBoxDrawingTable, parseCellInlineLines, parseRenderedBlocks, splitMarkdownBlocks, splitTableCells,
  tableTotalWidth, wrapLongTokens, wrapMarkdownProse,
} from '../mods/chat-layout/lib/markdown-blocks.js';

test('splitTableCells handles escaped pipes and outer delimiters', () => {
  assert.deepEqual(splitTableCells('| A | B \\| C | D |'), ['A', 'B | C', 'D']);
});

test('splitMarkdownBlocks separates prose, GFM tables, and fenced code blocks', () => {
  const md = [
    'Intro paragraph.',
    '',
    '| Name | Status | Score |',
    '| :--- | :---: | ---: |',
    '| Alpha | 완료 | 98 |',
    '| Beta | 대기 | 7 |',
    '',
    '```txt',
    '| not | a | table |',
    '| --- | - | ----- |',
    '| x | y | z |',
    '```',
    '',
    'Outro.',
  ].join('\n');

  const blocks = splitMarkdownBlocks(md);
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0].type, 'markdown');
  assert.equal(blocks[1].type, 'table');
  assert.deepEqual(blocks[1].headers, ['Name', 'Status', 'Score']);
  assert.deepEqual(blocks[1].aligns, ['left', 'center', 'right']);
  assert.equal(blocks[1].rows.length, 2);
  assert.equal(blocks[2].type, 'code');
  assert.equal(blocks[2].lang, 'txt');
  assert.match(blocks[2].code, /not \| a \| table/);
  assert.equal(blocks[3].type, 'markdown');
  assert.equal(blocks[3].text, 'Outro.');
});

test('splitMarkdownBlocks captures unclosed streaming code fences', () => {
  const blocks = splitMarkdownBlocks('Before\n\n```js\nconst x = 1;');
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'markdown');
  assert.deepEqual(blocks[1], { type: 'code', lang: 'js', code: 'const x = 1;' });
});

test('displayWidth and computeColumnWidths account for CJK double-width glyphs', () => {
  assert.equal(displayWidth('abc'), 3);
  assert.ok(displayWidth('한글') > displayWidth('ab'));
  const widths = computeColumnWidths(['항목', 'Val'], [['매우 긴 한글 설명', '1']]);
  assert.equal(widths.length, 2);
  assert.ok(widths[0] > widths[1]);
  assert.equal(tableTotalWidth(widths), widths[0] + widths[1]);
});

test('wrapLongTokens inserts soft break opportunities only in long unbroken tokens', () => {
  assert.equal(wrapLongTokens('short words stay'), 'short words stay');
  const wrappedPath = wrapLongTokens('packages/features/lib/src/routing/very_long_handler_name.dart');
  assert.ok(wrappedPath.includes('\u200B'));
  assert.equal(wrappedPath.replace(/\u200B/g, ''), 'packages/features/lib/src/routing/very_long_handler_name.dart');
  const wrappedRaw = wrapLongTokens('a'.repeat(60), 20);
  assert.equal(wrappedRaw.split('\u200B').length, 3);
});

test('codeBlockWidth and computeUserBubbleMaxWidth clamp cleanly', () => {
  assert.equal(codeBlockWidth('hi'), 240);
  assert.ok(codeBlockWidth('x'.repeat(120)) > codeBlockWidth('short'));
  assert.equal(codeBlockWidth('x'.repeat(1000)), 2400);
  assert.equal(computeUserBubbleMaxWidth(0), 620);
  assert.equal(computeUserBubbleMaxWidth(200), 180);
  assert.equal(computeUserBubbleMaxWidth(440), 340);
  assert.equal(computeUserBubbleMaxWidth(1200), 620);
});

test('wrapMarkdownProse preserves link URLs and wraps bare URLs and inline code', () => {
  assert.equal(wrapMarkdownProse('hello world'), 'hello world');
  const longUrl = 'https://example.com/very/long/path/segment/that/exceeds/threshold/item?foo=bar';
  const bare = wrapMarkdownProse(`See ${longUrl} now`, 28);
  assert.ok(bare.includes(`](${longUrl})`));
  assert.ok(bare.slice(0, bare.indexOf('](')).includes('\u200B'));

  const mdLink = wrapMarkdownProse(`[very_long_clickable_label_name_here](${longUrl})`, 20);
  assert.ok(mdLink.endsWith(`](${longUrl})`));
  assert.ok(mdLink.slice(0, mdLink.indexOf('](')).includes('\u200B'));

  const inlineCode = wrapMarkdownProse('Run `packages/features/lib/src/very_long_filename_here.js`', 20);
  assert.ok(inlineCode.includes('\u200B'));
  assert.equal(inlineCode.replace(/\u200B/g, ''), 'Run `packages/features/lib/src/very_long_filename_here.js`');
});

test('parseRenderedBlocks memoizes output and caps large tables and code blocks', () => {
  const rows = Array.from({ length: MAX_TABLE_ROWS + 5 }, (_, i) => `| r${i} | v${i} |`);
  const codeLines = Array.from({ length: MAX_CODE_LINES + 10 }, (_, i) => `line_${i}`);
  const md = `| ColA | ColB |\n| --- | --- |\n${rows.join('\n')}\n\n\`\`\`js\n${codeLines.join('\n')}\n\`\`\``;
  const first = parseRenderedBlocks(md);
  const second = parseRenderedBlocks(md);
  assert.equal(first, second);
  assert.equal(first[0].type, 'table');
  assert.equal(first[0].bodyRows.length, MAX_TABLE_ROWS);
  assert.equal(first[0].omittedRows, 5);
  assert.equal(first[1].type, 'code');
  assert.equal(first[1].shown.length, MAX_CODE_LINES);
  assert.equal(first[1].omittedLines, 10);
});

test('parseRenderedBlocks enforces total cell budget across multiple tables and measures CJK', () => {
  assert.ok(displayWidth('한글😀') > displayWidth('ab'));
  const makeTable = (cols, rows) => {
    const hdr = `| ${Array.from({ length: cols }, (_, c) => `H${c}`).join(' | ')} |`;
    const sep = `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`;
    const body = Array.from({ length: rows }, (_, r) => `| ${Array.from({ length: cols }, (_, c) => `r${r}c${c}`).join(' | ')} |`);
    return [hdr, sep, ...body].join('\n');
  };
  const doc = [makeTable(8, 14), makeTable(8, 14), makeTable(6, 12)].join('\n\n');
  const blocks = parseRenderedBlocks(doc).filter((b) => b.type === 'table');
  assert.equal(blocks.length, 3);
  const totalShownCells = blocks.reduce((s, b) => s + b.headerCells.length * (b.bodyRows.length + 1), 0);
  assert.equal(blocks[0].bodyRows.length, 14);
  assert.equal(blocks[1].bodyRows.length, 2);
  assert.equal(blocks[2].bodyRows.length, 2);
  assert.equal(totalShownCells, 162);
  assert.ok(totalShownCells <= MAX_TABLE_CELLS_PER_MSG + 42);
  assert.ok(blocks.some((b) => b.omittedRows > 0));
});

test('fitColumnWidths shrinks proportionally within availW with minColW water-filling', () => {
  const shrunk = fitColumnWidths([72, 240, 240, 240], 400, 68);
  assert.equal(shrunk.scrollable, false);
  assert.equal(shrunk.totalW, 400);
  assert.equal(shrunk.widths.length, 4);
  assert.ok(shrunk.widths.every((w) => w >= 68));
  assert.equal(shrunk.widths[0], 68);
  assert.equal(tableTotalWidth(shrunk.widths), 400);

  const even = fitColumnWidths([180, 180, 180, 180], 480, 68);
  assert.equal(even.scrollable, false);
  assert.deepEqual(even.widths, [120, 120, 120, 120]);
  assert.equal(even.totalW, 480);
});

test('fitColumnWidths expands narrow tables cleanly and scrolls only when cols * minColW > availW', () => {
  const expanded = fitColumnWidths([80, 120], 500, 68);
  assert.equal(expanded.scrollable, false);
  assert.deepEqual(expanded.widths, [200, 300]);
  assert.equal(expanded.totalW, 500);

  const exact = fitColumnWidths([100, 150], 250, 68);
  assert.equal(exact.scrollable, false);
  assert.deepEqual(exact.widths, [100, 150]);
  assert.equal(exact.totalW, 250);

  const wide = fitColumnWidths([100, 120, 110, 130, 100, 90], 360, 68);
  assert.equal(wide.scrollable, true);
  assert.equal(wide.widths.length, 6);
  assert.equal(wide.totalW, 650);

  assert.deepEqual(fitColumnWidths([], 400), { widths: [], totalW: 0, scrollable: false });
  assert.deepEqual(fitColumnWidths([90, 110], 0), { widths: [90, 110], totalW: 200, scrollable: false });
});

test('parseRenderedBlocks stores full rawMarkdown including omitted rows for table copy', () => {
  const rows = Array.from({ length: MAX_TABLE_ROWS + 3 }, (_, i) => `| item_${i} | val\\|${i} |`);
  const md = `| Name | Value |\n| :--- | ---: |\n${rows.join('\n')}`;
  const [tbl] = parseRenderedBlocks(md);
  assert.equal(tbl.type, 'table');
  assert.equal(tbl.omittedRows, 3);
  assert.ok(tbl.rawMarkdown.includes(`item_${MAX_TABLE_ROWS + 2}`));
  assert.ok(tbl.rawMarkdown.includes('val\\|0'));
  assert.ok(!tbl.rawMarkdown.includes('\u200B'));
});

test('splitTableCells keeps inline-code pipes and escaped pipes inside one cell', () => {
  assert.deepEqual(splitTableCells('| Type | `a | b` | c \\| d |'), ['Type', '`a | b`', 'c | d']);
  assert.deepEqual(splitTableCells('| Multi | ``x | ` | y`` | ok |'), ['Multi', '``x | ` | y``', 'ok']);
  assert.deepEqual(splitTableCells('| stray `tick | next |'), ['stray `tick', 'next']);
  assert.deepEqual(splitTableCells('| A | B ||'), ['A', 'B']);
});

test('splitMarkdownBlocks repairs single-dash separators and ragged LLM tables', () => {
  const singleDash = [
    '| Key | Expr |',
    '|-|-|',
    '| union | `string | number` |',
  ].join('\n');
  const [t1] = splitMarkdownBlocks(singleDash);
  assert.equal(t1.type, 'table');
  assert.deepEqual(t1.headers, ['Key', 'Expr']);
  assert.deepEqual(t1.aligns, ['left', 'left']);
  assert.deepEqual(t1.rows, [['union', '`string | number`']]);

  const ragged = [
    '| Col1 | Col2 ||',
    '| --- | :---: | ---: |',
    '| only-one |',
    '| a | b | c | d |',
  ].join('\n');
  const [t2] = splitMarkdownBlocks(ragged);
  assert.equal(t2.type, 'table');
  assert.equal(t2.headers.length, 3);
  assert.deepEqual(t2.headers, ['Col1', 'Col2', '']);
  assert.deepEqual(t2.aligns, ['left', 'center', 'right']);
  assert.deepEqual(t2.rows, [
    ['only-one', '', ''],
    ['a', 'b', 'c'],
  ]);
});

test('parseBoxDrawingTable and splitMarkdownBlocks convert Unicode box tables to table blocks', () => {
  const square = [
    'Summary:',
    '┌────────┬────────┬───────┐',
    '│ Target │ Status │ Count │',
    '├────────┼────────┼───────┤',
    '│ core   │ ok     │ 42    │',
    '│ ui     │ ready  │ 7     │',
    '└────────┴────────┴───────┘',
  ].join('\n');
  const blocks = splitMarkdownBlocks(square);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'markdown');
  assert.equal(blocks[1].type, 'table');
  assert.deepEqual(blocks[1].headers, ['Target', 'Status', 'Count']);
  assert.deepEqual(blocks[1].rows, [['core', 'ok', '42'], ['ui', 'ready', '7']]);

  const rounded = [
    '╭──────┬───────╮',
    '│ Name │ Value │',
    '├──────┼───────┤',
    '│ foo  │ bar   │',
    '╰──────┴───────╯',
  ].join('\n');
  const direct = parseBoxDrawingTable(rounded.split('\n'), 0);
  assert.ok(direct);
  assert.deepEqual(direct.block.headers, ['Name', 'Value']);
  assert.deepEqual(direct.block.rows, [['foo', 'bar']]);

  const [rendered] = parseRenderedBlocks(rounded);
  assert.equal(rendered.type, 'table');
  assert.ok(rendered.rawMarkdown.includes('| Name | Value |'));
  assert.ok(!rendered.rawMarkdown.includes('\u200B'));
});

test('splitMarkdownBlocks detects un-fenced directory trees and box diagrams as structure blocks', () => {
  const treeDoc = [
    'Project layout:',
    '',
    'apps/desktop/',
    '├── mods/',
    '│   ├── lib/',
    '│   │   └── markdown-structure.js',
    '│   └── ui/',
    '│       └── table-view.js',
    '└── tests/',
    '    └── markdown-blocks.test.mjs',
    '',
    'Done.',
  ].join('\n');
  const blocks = splitMarkdownBlocks(treeDoc);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, 'markdown');
  assert.equal(blocks[1].type, 'structure');
  assert.equal(blocks[1].lang, 'tree');
  assert.ok(blocks[1].code.startsWith('apps/desktop/\n├── mods/'));
  assert.equal(blocks[2].type, 'markdown');
  assert.equal(blocks[2].text, 'Done.');

  const diagramDoc = [
    '┌─────────┐',
    '│ Client  │',
    '└────┬────┘',
    '     ▼',
    '┌─────────┐',
    '│ Server  │',
    '└─────────┘',
  ].join('\n');
  const [diag] = splitMarkdownBlocks(diagramDoc);
  assert.equal(diag.type, 'structure');
  assert.equal(diag.lang, 'diagram');
  assert.ok(diag.code.includes('▼'));

  const proseWithDash = '항목 A ─ 설명 하나\n항목 B ─ 설명 둘';
  assert.equal(isStructureLine('항목 A ─ 설명 하나'), false);
  const proseBlocks = splitMarkdownBlocks(proseWithDash);
  assert.equal(proseBlocks.length, 1);
  assert.equal(proseBlocks[0].type, 'markdown');
});

test('splitMarkdownBlocks supports variable-length 4-backtick fences enclosing 3-backtick blocks', () => {
  const md = [
    '````markdown',
    'Outer example:',
    '```js',
    'const a = 1;',
    '```',
    '````',
    '',
    'After.',
  ].join('\n');
  const blocks = splitMarkdownBlocks(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'code');
  assert.equal(blocks[0].lang, 'markdown');
  assert.ok(blocks[0].code.includes('```js\nconst a = 1;\n```'));
  assert.equal(blocks[1].type, 'markdown');
  assert.equal(blocks[1].text, 'After.');
});

test('parseCellInlineLines and parseRenderedBlocks tokenize rich table cells without polluting rawMarkdown', () => {
  const longUrl = 'https://example.com/very/long/documentation/reference/path/item';
  const cell = `**Bold** and *italic* and ~~old~~<br>\`a | b\` [very_long_link_label_text_here](${longUrl})<br />foo_bar_baz`;
  const lines = parseCellInlineLines(cell, wrapLongTokens);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0].map((t) => t.kind), ['bold', 'text', 'italic', 'text', 'strike']);
  assert.equal(lines[1][0].kind, 'code');
  assert.equal(lines[1][0].text, 'a | b');
  const linkTok = lines[1].find((t) => t.kind === 'link');
  assert.ok(linkTok);
  assert.equal(linkTok.url, longUrl);
  assert.ok(!linkTok.url.includes('\u200B'));
  assert.ok(linkTok.text.includes('\u200B'));
  assert.deepEqual(lines[2], [{ kind: 'text', text: 'foo_bar_baz' }]);

  const md = `| Feature | Details |\n| --- | --- |\n| Inline | ${cell} |`;
  const [tbl] = parseRenderedBlocks(md);
  assert.equal(tbl.type, 'table');
  assert.equal(tbl.bodyTokens[0][1].length, 3);
  assert.ok(!tbl.rawMarkdown.includes('\u200B'));
  assert.ok(tbl.rawMarkdown.includes(longUrl));
});

test('stress: 50x10 ragged table + unclosed 4-backtick fence stays bounded and parses in <10ms', () => {
  const hdr = `| ${Array.from({ length: 10 }, (_, c) => `Col_${c}`).join(' | ')} ||`;
  const sep = `| ${Array.from({ length: 10 }, (_, c) => (c % 2 === 0 ? '-' : '---:')).join(' | ')} |`;
  const rows = Array.from({ length: 50 }, (_, r) => {
    const count = r % 3 === 0 ? 8 : 11;
    return `| ${Array.from({ length: count }, (_, c) => (c === 2 ? `\`x_${r} | y_${c}\`` : `**v${r}**_${c}`)).join(' | ')} |`;
  });
  const doc = `${hdr}\n${sep}\n${rows.join('\n')}\n\n\`\`\`\`ts\n\`\`\`\nconst unclosed = true;`;

  const t0 = performance.now();
  const parsed = parseRenderedBlocks(doc);
  const elapsedMs = performance.now() - t0;

  assert.ok(elapsedMs < 10, `expected <10ms parse time, got ${elapsedMs.toFixed(2)}ms`);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].type, 'table');
  assert.ok(parsed[0].bodyRows.length <= MAX_TABLE_ROWS);
  assert.ok(parsed[0].headerCells.length * (parsed[0].bodyRows.length + 1) <= MAX_TABLE_CELLS_PER_MSG + parsed[0].headerCells.length);
  assert.ok(parsed[0].omittedRows > 0);
  assert.ok(!parsed[0].rawMarkdown.includes('\u200B'));
  assert.equal(parsed[1].type, 'code');
  assert.equal(parsed[1].lang, 'ts');
  assert.ok(parsed[1].code.includes('const unclosed = true;'));
});
