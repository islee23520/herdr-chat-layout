const HC_ENVELOPE_RE = /^\s*<hc\s+from=["']([^"']+)["'][^>]*>([\s\S]*?)<\/hc>\s*$/i;
const HOT_RELOAD_RE = /^\s*(?:\[참고\s*반영만[^\]]*\]\s*)?\[omo-native\s+(?:hot-reload|config-hot-reload|dispatch|memory-lifecycle)[^\]]*\]([\s\S]*)$/i;
const SYS_MSG_RE = /^\s*<(?:SYSTEM_MESSAGE|hindsight_memories)\b[^>]*>([\s\S]*?)<\/(?:SYSTEM_MESSAGE|hindsight_memories)>\s*$/i;

const summarizeLine = (raw, maxLen = 110) => {
  const flat = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > maxLen ? `${flat.slice(0, maxLen - 1).trimEnd()}…` : flat;
};

export const classifySystemNoticeTurn = (rawText) => {
  const src = String(rawText || '').trim();
  if (!src) return null;

  const hcMatch = HC_ENVELOPE_RE.exec(src);
  if (hcMatch) {
    const sender = hcMatch[1].trim();
    const body = hcMatch[2].trim();
    const isHotReload = /\[omo-native\s+hot-reload\]/i.test(body);
    return {
      isNotice: true,
      kind: isHotReload ? 'system' : 'relay',
      sender,
      summary: summarizeLine(body.replace(/^\[참고\s*반영만[^\]]*\]\s*/i, '')),
      fullText: body || src,
    };
  }

  const hrMatch = HOT_RELOAD_RE.exec(src);
  if (hrMatch) {
    const clean = src.replace(/^\[참고\s*반영만[^\]]*\]\s*/i, '').trim();
    return {
      isNotice: true,
      kind: 'system',
      sender: 'omo-native',
      summary: summarizeLine(clean),
      fullText: src,
    };
  }

  const sysMatch = SYS_MSG_RE.exec(src);
  if (sysMatch) {
    return {
      isNotice: true,
      kind: 'system',
      sender: 'system',
      summary: summarizeLine(sysMatch[1]),
      fullText: sysMatch[1].trim() || src,
    };
  }

  return null;
};

export const compactModelFooterLabel = (raw) => {
  const s = String(raw || '').trim();
  if (!s) return '';
  const gem = /^gemini-(?:\d+(?:\.\d+)?-)?(carbon|neon|helium|hydrogen)(?:-(xhigh|high|medium|low))?$/i.exec(s);
  if (gem) {
    const fam = gem[1][0].toUpperCase() + gem[1].slice(1).toLowerCase();
    const eff = gem[2] ? ` (${gem[2].toLowerCase() === 'xhigh' ? 'XHigh' : gem[2][0].toUpperCase() + gem[2].slice(1).toLowerCase()})` : '';
    return `${fam}${eff}`;
  }
  return s.length > 28 ? `${s.slice(0, 27)}…` : s;
};
