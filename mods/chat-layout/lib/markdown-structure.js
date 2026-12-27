const SEP_CELL_RE = /^:?-{1,}:?$/;
const FENCE_OPEN_RE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const BOX_TOP_RE = /^\s*[┌╭┏╔][─━═┬┳╦┯╤]+[┐╮┓╗]\s*$/;
const BOX_MID_RE = /^\s*[├┣╠┠╞][─━═┼╋╬┿╪╂╫]+[┤┫╣┨╡]\s*$/;
const BOX_BOT_RE = /^\s*[└╰┗╚][─━═┴┻╩┷╧]+[┘╯┛╝]\s*$/;
const BOX_TEE_RE = /[┬┳╦┯╤┼╋╬┿╪╂╫┴┻╩┷╧]/;
const BOX_ROW_RE = /^\s*[│┃║].*[│┃║]\s*$/;
const BOX_VERT_RE = /[│┃║]/;
const TREE_LINE_RE = /^\s*(?:[│┃]\s*)*[├└┣┗][─━]+/;
const TREE_STEM_RE = /^\s*[│┃](?:\s+[│┃])*\s*$/;
const BOX_STRUCT_RE = /[┌┐└┘├┤┬┴┼╭╮╰╯╔╗╚╝╠╣╦╩╬┏┓┗┛┣┫┳┻╋│┃║]|[─━═]{2,}/;
const ASCII_BOX_EDGE_RE = /^\s*\+[-=+]+\+\s*$/;
const ASCII_BOX_ROW_RE = /^\s*\|.*\|\s*$/;
const FLOW_CONN_RE = /^\s*[│┃║▼▲↓↑→←▶◀v^|+\\/-]+\s*$/;
const ROOT_DIR_RE = /^\s*(?:\.|[\w.@~-]+\/[\w./@~-]*)\s*$/;
const BR_SPLIT_RE = /<br\s*\/?>/gi;
const INLINE_HINT_RE = /[`[*~_]/;
const INLINE_TOK_RE = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+?)\*\*|~~([^~\n]+?)~~|\*([^*\n]+?)\*|(^|\s)_([^_\n]+?)_(?=\s|[.,;:!?]|$)/g;

export const HAS_SPECIAL_BLOCK_RE = /```|~~~|\+-{2,}|[|┌│├└╭╰═─╔║╠╚┏┃┣┗]/;

const isEscaped = (str, idx) => {
  let bs = 0;
  for (let k = idx - 1; k >= 0 && str[k] === '\\'; k -= 1) bs += 1;
  return bs % 2 === 1;
};

const hasClosingTicks = (str, from, len) => {
  let i = from;
  while (i < str.length) {
    if (str[i] === '`') {
      let j = i;
      while (j < str.length && str[j] === '`') j += 1;
      if (j - i === len) return true;
      i = j;
    } else i += 1;
  }
  return false;
};

const splitDelimitedCells = (inner, isSep, unescapePipe) => {
  const cells = [];
  let cur = '';
  let codeTicks = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '`') {
      let j = i;
      while (j < inner.length && inner[j] === '`') j += 1;
      const runLen = j - i;
      if (codeTicks === 0) {
        if (hasClosingTicks(inner, j, runLen)) codeTicks = runLen;
      } else if (runLen === codeTicks) codeTicks = 0;
      cur += inner.slice(i, j);
      i = j - 1;
    } else if (unescapePipe && ch === '\\' && inner[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (codeTicks === 0 && isSep(ch)) {
      cells.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
};

export const splitTableCells = (line) => {
  let s = String(line || '').trim();
  if (!s.includes('|')) return [];
  while (s.endsWith('||') && !isEscaped(s, s.length - 2)) s = s.slice(0, -1);
  let inner = s.startsWith('|') ? s.slice(1) : s;
  if (inner.endsWith('|') && !isEscaped(inner, inner.length - 1)) inner = inner.slice(0, -1);
  return splitDelimitedCells(inner, (ch) => ch === '|', true);
};

export const isTableSeparator = (line) => {
  const cells = splitTableCells(line);
  if (cells.length < 2) return null;
  const aligns = [];
  for (const c of cells) {
    if (!SEP_CELL_RE.test(c)) return null;
    aligns.push(c.startsWith(':') && c.endsWith(':') ? 'center' : (c.endsWith(':') ? 'right' : 'left'));
  }
  return aligns;
};

export const parseFenceOpen = (line) => {
  const m = FENCE_OPEN_RE.exec(line);
  if (!m) return null;
  const ch = m[2][0];
  const info = m[3] || '';
  if (ch === '`' && info.includes('`')) return null;
  return { ch, len: m[2].length, lang: info.trim().split(/\s+/)[0] || '' };
};

export const isFenceClose = (line, ch, len) => {
  const t = String(line || '').trim();
  if (t.length < len) return false;
  for (let i = 0; i < t.length; i += 1) if (t[i] !== ch) return false;
  return true;
};

export const parseGfmTable = (lines, startIdx) => {
  if (startIdx + 1 >= lines.length) return null;
  const rawAligns = isTableSeparator(lines[startIdx + 1]);
  if (!rawAligns) return null;
  let headers = splitTableCells(lines[startIdx]);
  if (headers.length < 2) return null;
  let aligns = rawAligns.slice();
  if (headers.length !== aligns.length) {
    if (headers.length === aligns.length + 1 && headers[headers.length - 1] === '') {
      headers = headers.slice(0, aligns.length);
    } else if (Math.abs(headers.length - aligns.length) === 1) {
      const cols = Math.max(headers.length, aligns.length);
      while (headers.length < cols) headers.push('');
      while (aligns.length < cols) aligns.push('left');
    } else return null;
  }
  const cols = headers.length;
  const rows = [];
  let j = startIdx + 2;
  while (j < lines.length && lines[j].trim() && lines[j].includes('|') && !parseFenceOpen(lines[j])) {
    const cells = splitTableCells(lines[j]);
    while (cells.length < cols) cells.push('');
    rows.push(cells.slice(0, cols));
    j += 1;
  }
  return { block: { type: 'table', headers, aligns, rows }, endIdx: j - 1 };
};

const splitBoxRow = (line) => {
  const t = String(line || '').trim();
  if (t.length < 3 || !BOX_VERT_RE.test(t[0]) || !BOX_VERT_RE.test(t[t.length - 1])) return null;
  return splitDelimitedCells(t.slice(1, -1), (ch) => BOX_VERT_RE.test(ch), false);
};

export const parseBoxDrawingTable = (lines, startIdx) => {
  const first = lines[startIdx] || '';
  const hasTop = BOX_TOP_RE.test(first) && BOX_TEE_RE.test(first);
  const hasBareHdr = !hasTop && BOX_ROW_RE.test(first)
    && startIdx + 1 < lines.length && BOX_MID_RE.test(lines[startIdx + 1]) && BOX_TEE_RE.test(lines[startIdx + 1]);
  if (!hasTop && !hasBareHdr) return null;
  let headers = null;
  const rows = [];
  let sawMid = false;
  let sawBot = false;
  let j = hasTop ? startIdx + 1 : startIdx;
  while (j < lines.length) {
    const ln = lines[j];
    if (BOX_BOT_RE.test(ln) && BOX_TEE_RE.test(ln)) { sawBot = true; j += 1; break; }
    if (BOX_MID_RE.test(ln) && BOX_TEE_RE.test(ln)) { sawMid = true; j += 1; continue; }
    if (BOX_ROW_RE.test(ln)) {
      const cells = splitBoxRow(ln);
      if (!cells || cells.length < 2) break;
      if (!headers) headers = cells;
      else if (!sawMid && hasTop && rows.length === 0 && j + 1 < lines.length && BOX_MID_RE.test(lines[j + 1])) {
        headers = headers.map((h, idx) => `${h} ${cells[idx] || ''}`.trim());
      } else {
        const norm = cells.slice(0, headers.length);
        while (norm.length < headers.length) norm.push('');
        rows.push(norm);
      }
      j += 1;
      continue;
    }
    break;
  }
  if (!headers || headers.length < 2 || (!sawBot && !sawMid && rows.length === 0)) return null;
  return {
    block: { type: 'table', headers, aligns: headers.map(() => 'left'), rows },
    endIdx: j - 1,
  };
};

export const isStructureLine = (line) => {
  const s = String(line || '');
  return TREE_LINE_RE.test(s) || BOX_STRUCT_RE.test(s) || ASCII_BOX_EDGE_RE.test(s);
};

export const isTreeRootLine = (line) => ROOT_DIR_RE.test(String(line || ''));

const startsTableAt = (lines, idx) => {
  const ln = lines[idx] || '';
  if (ln.includes('|') && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])) return true;
  if (BOX_TOP_RE.test(ln) && BOX_TEE_RE.test(ln)) return true;
  return BOX_ROW_RE.test(ln) && idx + 1 < lines.length && BOX_MID_RE.test(lines[idx + 1]) && BOX_TEE_RE.test(lines[idx + 1]);
};

const canContinueStructure = (lines, idx, asciiMode) => {
  const ln = lines[idx];
  if (!ln || !ln.trim() || parseFenceOpen(ln)) return false;
  if (startsTableAt(lines, idx)) return false;
  if (asciiMode) {
    if (ASCII_BOX_EDGE_RE.test(ln) || ASCII_BOX_ROW_RE.test(ln)) return true;
    return FLOW_CONN_RE.test(ln) && idx + 1 < lines.length
      && (ASCII_BOX_EDGE_RE.test(lines[idx + 1]) || ASCII_BOX_ROW_RE.test(lines[idx + 1]));
  }
  if (TREE_LINE_RE.test(ln) || TREE_STEM_RE.test(ln) || BOX_STRUCT_RE.test(ln)) return true;
  return FLOW_CONN_RE.test(ln) && idx + 1 < lines.length && isStructureLine(lines[idx + 1]);
};

export const parseStructureBlock = (lines, startIdx) => {
  const first = lines[startIdx];
  if (!isStructureLine(first)) return null;
  const asciiMode = ASCII_BOX_EDGE_RE.test(first) && !BOX_STRUCT_RE.test(first);
  const collected = [first];
  let j = startIdx + 1;
  while (j < lines.length && canContinueStructure(lines, j, asciiMode)) {
    collected.push(lines[j]);
    j += 1;
  }
  if (collected.length < 2) return null;
  const hasTree = collected.some((ln) => TREE_LINE_RE.test(ln));
  const hasBoxCorner = collected.some((ln) => /[┌╭╔┏]/.test(ln));
  const lang = hasTree && !hasBoxCorner ? 'tree' : 'diagram';
  return { block: { type: 'structure', lang, code: collected.join('\n') }, endIdx: j - 1 };
};

const tokenizeInlineLine = (line, wrapFn) => {
  if (!line) return [{ kind: 'text', text: '' }];
  if (!INLINE_HINT_RE.test(line)) return [{ kind: 'text', text: wrapFn(line) }];
  const tokens = [];
  let last = 0;
  INLINE_TOK_RE.lastIndex = 0;
  for (const m of line.matchAll(INLINE_TOK_RE)) {
    const idx = m.index ?? 0;
    let plainEnd = idx;
    if (m[7]) plainEnd += m[7].length;
    if (plainEnd > last) tokens.push({ kind: 'text', text: wrapFn(line.slice(last, plainEnd)) });
    if (m[1] !== undefined) tokens.push({ kind: 'code', text: wrapFn(m[1]) });
    else if (m[2] !== undefined) tokens.push({ kind: 'link', text: wrapFn(m[2]), url: m[3] });
    else if (m[4] !== undefined) tokens.push({ kind: 'bold', text: wrapFn(m[4]) });
    else if (m[5] !== undefined) tokens.push({ kind: 'strike', text: wrapFn(m[5]) });
    else if (m[6] !== undefined) tokens.push({ kind: 'italic', text: wrapFn(m[6]) });
    else if (m[8] !== undefined) tokens.push({ kind: 'italic', text: wrapFn(m[8]) });
    last = idx + m[0].length;
  }
  if (last < line.length) tokens.push({ kind: 'text', text: wrapFn(line.slice(last)) });
  return tokens.length > 0 ? tokens : [{ kind: 'text', text: '' }];
};

export const parseCellInlineLines = (raw, wrapFn = (s) => s) =>
  String(raw ?? '').split(BR_SPLIT_RE).map((part) => tokenizeInlineLine(part.trim(), wrapFn));

const sepToken = (a) => (a === 'center' ? ':---:' : (a === 'right' ? '---:' : '---'));
const escPipe = (v) => String(v ?? '').replace(/\|/g, '\\|');
export const formatGfmTable = (headers, aligns, rows) => [
  `| ${headers.map(escPipe).join(' | ')} |`,
  `| ${headers.map((_, i) => sepToken(aligns[i])).join(' | ')} |`,
  ...rows.map((r) => `| ${headers.map((_, i) => escPipe(r[i] ?? '')).join(' | ')} |`),
].join('\n');
