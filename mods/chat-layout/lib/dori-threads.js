const PREFIX_RE = /^\[외부메신저 (?:참고|회신요청) \| ([^·\]]+?)\s*·\s*([^·\]]+?)(?:\s*·\s*([^\]]+?))?\]\n/;

export const doriThreadKey = (ref) => {
  const src = String(ref?.source || '').trim();
  const ch = String(ref?.channel || '').trim();
  if (!src || src === 'direct' || !ch) return '';
  const th = String(ref?.thread || 'root').trim() || 'root';
  return `${src}|${ch}|${th}`;
};

export const parseBoundThreadFromPrefix = (text) => {
  const m = PREFIX_RE.exec(String(text || ''));
  if (!m) return null;
  const source = m[1].trim();
  const channel = m[2].trim();
  const thread = (m[3] || 'root').trim() || 'root';
  const threadKey = doriThreadKey({ source, channel, thread });
  return threadKey ? { source, channel, thread, threadKey } : null;
};

export const doriTurnThreadKey = (turn) =>
  String(turn?.boundThreadKey || (turn?.external ? doriThreadKey(turn) : '') || '');

export const cleanThreadTopic = (rawText, maxLen = 34) => {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  let pick = '';
  for (const raw of lines) {
    const s = raw
      .replace(/<#[A-Z0-9]+\|([^>]+)>/gi, '#$1')
      .replace(/<@[A-Z0-9]+>/gi, '')
      .replace(/^[\s>*\-•#]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (s) { pick = s; break; }
  }
  if (!pick) return '대화 스레드';
  return pick.length > maxLen ? `${pick.slice(0, maxLen - 1).trimEnd()}…` : pick;
};

export const collectDoriThreads = (turns = [], labelFn = null) => {
  const map = new Map();
  const list = Array.isArray(turns) ? turns : [];
  for (let i = 0; i < list.length; i += 1) {
    const tn = list[i];
    const key = doriTurnThreadKey(tn);
    if (!key) continue;
    const isExt = Boolean(tn?.external);
    let rec = map.get(key);
    if (!rec) {
      const parts = key.split('|');
      const source = String(tn?.source && tn.source !== 'direct' ? tn.source : parts[0]);
      const channel = String(tn?.channel || parts[1] || '');
      const thread = String(tn?.thread || parts[2] || 'root');
      const sourceKind = String(tn?.sourceKind || '');
      rec = {
        key,
        source,
        sourceKind,
        channel,
        channelName: String(tn?.channelName || channel),
        thread,
        threadTime: String(tn?.threadTime || ''),
        rootAuthor: String(tn?.threadRootAuthor || ''),
        sourceLabel: labelFn ? labelFn(source, sourceKind) : source,
        topic: tn?.threadRootText ? cleanThreadTopic(tn.threadRootText) : '',
        count: 0,
        externalCount: 0,
        followupCount: 0,
        lastAt: '',
        lastOrd: i,
        sender: String(tn?.sender || ''),
        senderName: String(tn?.senderName || tn?.sender || ''),
      };
      map.set(key, rec);
    }
    rec.count += 1;
    if (isExt) {
      rec.externalCount += 1;
      if (tn?.channelName && (!rec.channelName || rec.channelName === rec.channel)) rec.channelName = String(tn.channelName);
      if (!rec.threadTime && tn?.threadTime) rec.threadTime = String(tn.threadTime);
      if (!rec.rootAuthor && tn?.threadRootAuthor) rec.rootAuthor = String(tn.threadRootAuthor);
      if (tn?.senderName && tn?.role === 'user') rec.senderName = String(tn.senderName);
      if (!rec.sourceKind && tn?.sourceKind) {
        rec.sourceKind = String(tn.sourceKind);
        rec.sourceLabel = labelFn ? labelFn(rec.source, rec.sourceKind) : rec.source;
      }
      if (!rec.topic && tn?.threadRootText) rec.topic = cleanThreadTopic(tn.threadRootText);
      if (!rec.topic && tn?.role === 'user') rec.topic = cleanThreadTopic(tn.text);
    } else {
      rec.followupCount += 1;
    }
    if (tn?.at && (!rec.lastAt || Date.parse(tn.at) >= Date.parse(rec.lastAt))) rec.lastAt = String(tn.at);
    rec.lastOrd = i;
  }
  const out = [...map.values()].map((rec) => {
    const chDisp = rec.channelName || rec.channel;
    const thDisp = rec.threadTime || (rec.thread && rec.thread !== 'root' ? `#${rec.thread.slice(-6)}` : '');
    const who = rec.rootAuthor || rec.senderName || '';
    const locationLabel = [chDisp, thDisp ? `${thDisp} 스레드` : '', who ? `@${who}` : ''].filter(Boolean).join(' · ');
    return {
      ...rec,
      channelDisplay: chDisp,
      threadDisplay: thDisp,
      locationLabel,
      topic: rec.topic || `${chDisp}${thDisp ? ` (${thDisp})` : ''}`,
      replyRef: {
        source: rec.source,
        sourceKind: rec.sourceKind,
        channel: rec.channel,
        channelName: chDisp,
        thread: rec.thread === 'root' ? '' : rec.thread,
        threadTime: rec.threadTime,
        sender: rec.sender,
        senderName: rec.senderName,
        preview: rec.topic || `${chDisp}`,
      },
    };
  });
  out.sort((a, b) => {
    const ma = a.lastAt ? Date.parse(a.lastAt) : Number.NaN;
    const mb = b.lastAt ? Date.parse(b.lastAt) : Number.NaN;
    if (Number.isFinite(ma) && Number.isFinite(mb) && ma !== mb) return mb - ma;
    return b.lastOrd - a.lastOrd;
  });
  return out;
};

export const filterDoriChannelView = (turns = [], view = {}) => {
  const list = Array.isArray(turns) ? turns : [];
  const filter = view?.doriSourceFilter || 'direct';
  const threadKey = String(view?.doriThreadKey || '').trim();
  if (threadKey) return list.filter((tn) => doriTurnThreadKey(tn) === threadKey);
  if (filter === 'all') return list;
  if (filter === 'direct') return list.filter((tn) => (!tn?.source || tn.source === 'direct') && !tn?.boundThreadKey);
  return list.filter((tn) => tn?.source === filter || String(tn?.boundThreadKey || '').startsWith(`${filter}|`));
};

export const resolveEffectiveDoriReplyTarget = (view, turns = [], labelFn = null) => {
  if (view?.doriReplyTarget?.source) return view.doriReplyTarget;
  const threadKey = String(view?.doriThreadKey || '').trim();
  if (!threadKey) return null;
  const th = collectDoriThreads(turns, labelFn).find((x) => x.key === threadKey);
  if (!th) return null;
  return { ...th.replyRef, mode: view?.doriThreadReplyMode || 'discuss', lockedToThread: true };
};

export const extractDoriMediaArtifacts = (turns = []) => {
  const seen = new Set();
  const out = [];
  for (const tn of Array.isArray(turns) ? turns : []) {
    for (const img of Array.isArray(tn?.images) ? tn.images : []) {
      const path = String(img?.src || '').trim();
      if (!path || seen.has(path)) continue;
      seen.add(path);
      out.push({ path, name: img?.label || path.split(/[\\/]/).pop() || 'image', kind: 'image', source: tn?.source || 'direct' });
    }
  }
  return out;
};

export const buildDoriSlackPanelState = ({
  turns = [], query = '', sourceFilter = 'external', selectedThreadKey = '', labelFn = null,
} = {}) => {
  const list = Array.isArray(turns) ? turns : [];
  const q = String(query || '').trim().toLowerCase();
  const allThreads = collectDoriThreads(list, labelFn);
  const srcSet = new Map();
  for (const th of allThreads) {
    srcSet.set(th.source, {
      id: th.source,
      label: th.sourceLabel || th.source,
      threadCount: (srcSet.get(th.source)?.threadCount || 0) + 1,
    });
  }
  const matchesTurn = (tn) => {
    if (!q) return true;
    const srcLabel = labelFn ? labelFn(tn?.source, tn?.sourceKind) : (tn?.source || '');
    return [tn?.text, tn?.channel, tn?.channelName, tn?.sender, tn?.senderName, tn?.model, tn?.thread, tn?.threadRootText, srcLabel]
      .filter(Boolean).join(' ').toLowerCase().includes(q);
  };
  const threadMatches = new Set();
  if (q) {
    for (const tn of list) {
      const tk = doriTurnThreadKey(tn);
      if (tk && matchesTurn(tn)) threadMatches.add(tk);
    }
  }
  const threads = allThreads.filter((th) => {
    if (sourceFilter && sourceFilter !== 'external' && th.source !== sourceFilter) return false;
    if (!q) return true;
    if (threadMatches.has(th.key)) return true;
    return [th.topic, th.channel, th.channelDisplay, th.locationLabel, th.sender, th.senderName, th.sourceLabel, th.thread].filter(Boolean).join(' ').toLowerCase().includes(q);
  });
  const activeThread = selectedThreadKey ? (allThreads.find((th) => th.key === selectedThreadKey) || null) : null;
  const extTurns = list.filter((tn) => {
    const tk = doriTurnThreadKey(tn);
    const isExt = Boolean(tk || (tn?.source && tn.source !== 'direct'));
    if (!isExt) return false;
    if (activeThread) return tk === activeThread.key && matchesTurn(tn);
    const turnSrc = tn?.source && tn.source !== 'direct' ? tn.source : (tk.split('|')[0] || '');
    if (sourceFilter && sourceFilter !== 'external' && turnSrc !== sourceFilter) return false;
    return matchesTurn(tn);
  });
  const directTurns = list.filter((tn) => (!tn?.source || tn.source === 'direct') && !tn?.boundThreadKey && matchesTurn(tn));
  return {
    searching: Boolean(q),
    sources: [...srcSet.values()],
    threads,
    allThreadCount: allThreads.length,
    activeThread,
    messages: extTurns,
    recentMessages: [...extTurns].slice(-12).reverse(),
    directCount: directTurns.length,
    artifacts: extractDoriMediaArtifacts(list),
  };
};

export const applyPendingDoriAction = (view, cx, activeTarget, action) => {
  if (!activeTarget?.isDori || !action?.seq || action.seq === view.lastDoriActionSeq) return false;
  view.lastDoriActionSeq = action.seq;
  if (action.kind === 'open-thread') {
    view.doriSourceFilter = action.source || 'all';
    view.doriThreadKey = action.threadKey || '';
    view.doriReplyTarget = null;
    view.doriHcTarget = null;
  } else if (action.kind === 'open-direct') {
    view.doriSourceFilter = 'direct';
    view.doriThreadKey = '';
    view.doriReplyTarget = null;
    view.doriHcTarget = null;
  } else if (action.kind === 'open-all') {
    view.doriSourceFilter = 'all';
    view.doriThreadKey = '';
    view.doriReplyTarget = null;
    view.doriHcTarget = null;
  } else if (action.kind === 'reply' && action.replyTarget) {
    view.doriHcTarget = null;
    view.doriReplyTarget = { ...action.replyTarget };
    if (cx?.timer?.after) cx.timer.after(0, (cx2) => view.focusComposer?.(cx2, true));
    else view.focusComposer?.(cx, true);
  } else if (action.kind === 'target-hc' && action.session?.address) {
    view.doriReplyTarget = null;
    view.doriSourceFilter = 'direct';
    view.doriThreadKey = '';
    view.doriHcTarget = {
      address: String(action.session.address),
      key: String(action.session.key || ''),
      title: String(action.session.title || action.session.name || action.session.address),
      status: String(action.session.effectiveStatus || 'idle'),
    };
    if (cx?.timer?.after) cx.timer.after(0, (cx2) => view.focusComposer?.(cx2, true));
    else view.focusComposer?.(cx, true);
  } else if (action.kind === 'quote-text' && action.text) {
    const nextDraft = `${String(action.text)}${view.draft ? String(view.draft) : ''}`;
    view.draft = nextDraft; view.syncingDraft = true; view.ta?.set_value?.(nextDraft); view.syncingDraft = false;
    if (cx?.timer?.after) cx.timer.after(0, (cx2) => view.focusComposer?.(cx2, true));
    else view.focusComposer?.(cx, true);
  }
  return true;
};
