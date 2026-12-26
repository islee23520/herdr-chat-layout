const MAX_QUOTE_PREVIEW = 110;
const MAX_QUOTE_CHARS = 360;
const MAX_QUOTE_LINES = 4;

const collapseOneLine = (raw) => String(raw || '').replace(/\s+/g, ' ').trim();

const clipQuoteBody = (raw) => {
  const lines = String(raw || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((ln) => ln.replace(/^>\s*/, '').trimEnd())
    .filter((ln, i, arr) => ln.trim().length > 0 || (i > 0 && i < arr.length - 1));
  const picked = [];
  let total = 0;
  let truncated = false;
  for (const ln of lines) {
    if (picked.length >= MAX_QUOTE_LINES) { truncated = true; break; }
    const clean = ln.trim();
    if (!clean) continue;
    if (total + clean.length > MAX_QUOTE_CHARS) {
      const rem = Math.max(24, MAX_QUOTE_CHARS - total);
      picked.push(`${clean.slice(0, rem).trimEnd()}…`);
      truncated = true;
      break;
    }
    picked.push(clean);
    total += clean.length;
  }
  if (truncated && picked.length > 0 && !picked[picked.length - 1].endsWith('…')) {
    picked[picked.length - 1] = `${picked[picked.length - 1]}…`;
  }
  return picked.join('\n');
};

export const makeQuotePayload = ({ sender = '', role = '', text = '', address = '', msgKey = '' } = {}) => {
  const snippet = clipQuoteBody(text);
  if (!snippet) return null;
  const flat = collapseOneLine(snippet);
  const preview = flat.length > MAX_QUOTE_PREVIEW ? `${flat.slice(0, MAX_QUOTE_PREVIEW - 1).trimEnd()}…` : flat;
  return {
    sender: collapseOneLine(sender) || 'Agent',
    role: collapseOneLine(role),
    preview,
    snippet,
    address: String(address || ''),
    msgKey: String(msgKey || ''),
  };
};

export const formatQuotedOutbound = (quote, replyText) => {
  const reply = String(replyText || '').trim();
  if (!quote?.snippet) return reply;
  if (reply.startsWith('/')) return reply;
  const lines = String(quote.snippet).split('\n').filter(Boolean);
  if (lines.length === 0) return reply;
  const sender = collapseOneLine(quote.sender);
  const head = sender ? `> **${sender}**: ${lines[0]}` : `> ${lines[0]}`;
  const tail = lines.slice(1).map((ln) => `> ${ln}`);
  const block = [head, ...tail].join('\n');
  return reply ? `${block}\n\n${reply}` : block;
};

const ensureQuoteMap = (view) => {
  if (!(view.quotesByAddr instanceof Map)) view.quotesByAddr = new Map();
  return view.quotesByAddr;
};

export const getComposerQuote = (view, addr) => {
  if (!view || !addr || !(view.quotesByAddr instanceof Map)) return null;
  return view.quotesByAddr.get(addr) || null;
};

export const setComposerQuote = (view, addr, rawPayload, cx = null) => {
  if (!view || !addr) return null;
  const payload = rawPayload?.snippet ? rawPayload : makeQuotePayload(rawPayload || {});
  if (!payload) return null;
  ensureQuoteMap(view).set(addr, payload);
  view.focusComposer?.(cx, true);
  cx?.notify?.();
  return payload;
};

export const clearComposerQuote = (view, addr, cx = null) => {
  if (!view || !addr || !(view.quotesByAddr instanceof Map)) return false;
  const had = view.quotesByAddr.delete(addr);
  if (had) cx?.notify?.();
  return had;
};

export const consumeComposerQuote = (view, addr, replyText) => {
  const quote = getComposerQuote(view, addr);
  if (!quote) return { quote: null, text: String(replyText || '').trim() };
  clearComposerQuote(view, addr);
  return { quote, text: formatQuotedOutbound(quote, replyText) };
};
