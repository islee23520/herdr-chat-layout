import { slashed } from './format.js';
import {
  COMPOSER_ONLY_IDS, FIELD_OWNED_CHORDS, MANAGED_IDS, SHORTCUTS_KEY, SHORTCUT_DEFS,
  defaultShortcutMap, formatKeystroke, isBareModifierKey, normChordList, normalizeKeystroke, parseChordList,
} from './shortcut-defs.js';

export { SHORTCUTS_KEY, SHORTCUT_DEFS, defaultShortcutMap, formatKeystroke, isBareModifierKey, normalizeKeystroke, parseChordList };

let globalBindGen = 0;

export const keysFilePath = (home = '') => `${slashed(home).replace(/\/+$/, '')}/keys.json`;
export const composerKeysFilePath = (home = '') => `${slashed(home).replace(/\/+$/, '')}/data/chat-layout/composer-keys.json`;
export const composerContextName = (view, hasMenu = false) => {
  const gen = Number(view?.keysBindGen) || 0;
  const base = hasMenu ? 'ChatLayoutSlashMenu' : 'ChatLayoutComposer';
  return gen > 0 ? `${base}_${gen}` : base;
};

export const extractChatShortcuts = (keysDoc, composerDoc = null) => {
  const sec = keysDoc && typeof keysDoc === 'object' ? keysDoc['layout:chat'] : null;
  const hasSec = Boolean(sec && typeof sec === 'object' && !Array.isArray(sec));
  const comp = composerDoc && typeof composerDoc === 'object' && !Array.isArray(composerDoc) ? composerDoc : null;
  const out = {};
  for (const def of SHORTCUT_DEFS) out[def.id] = hasSec && !def.composerOnly ? [] : [...def.defaults];
  const legacySeen = new Set();
  if (hasSec) {
    for (const [chord, action] of Object.entries(sec)) {
      if (!MANAGED_IDS.has(action)) continue;
      const norm = normalizeKeystroke(chord);
      if (!norm) continue;
      if (COMPOSER_ONLY_IDS.has(action) && !legacySeen.has(action)) { out[action] = []; legacySeen.add(action); }
      if (!out[action].includes(norm)) out[action].push(norm);
    }
  }
  if (comp) {
    for (const def of SHORTCUT_DEFS) {
      if (def.composerOnly && Object.prototype.hasOwnProperty.call(comp, def.id)) out[def.id] = normChordList(comp[def.id]);
    }
  }
  return out;
};

export const applyChatShortcutsToDoc = (keysDoc, map) => {
  const base = keysDoc && typeof keysDoc === 'object' && !Array.isArray(keysDoc) ? JSON.parse(JSON.stringify(keysDoc)) : {};
  const prevSec = base['layout:chat'] && typeof base['layout:chat'] === 'object' && !Array.isArray(base['layout:chat']) ? base['layout:chat'] : {};
  const nextSec = {}, owner = new Map(), conflicts = [], composerDoc = {};
  for (const [k, v] of Object.entries(prevSec)) {
    if (MANAGED_IDS.has(v)) continue;
    nextSec[k] = v;
    const normK = normalizeKeystroke(k);
    if (normK) owner.set(normK, String(v || 'unmanaged'));
  }
  for (const def of SHORTCUT_DEFS) {
    const list = Array.isArray(map?.[def.id]) ? map[def.id] : [];
    const kept = [];
    for (const raw of list) {
      const chord = normalizeKeystroke(raw);
      if (!chord) continue;
      if (owner.has(chord) && owner.get(chord) !== def.id) { conflicts.push({ chord, first: owner.get(chord), second: def.id }); continue; }
      owner.set(chord, def.id);
      if (!kept.includes(chord)) kept.push(chord);
      if (!def.composerOnly) nextSec[chord] = def.id;
    }
    if (def.composerOnly) composerDoc[def.id] = kept.length ? kept : null;
  }
  base['layout:chat'] = nextSec;
  return { doc: base, composerDoc, conflicts };
};

export const buildComposerBindings = (map = defaultShortcutMap(), { isMac = false, gen = 0 } = {}) => {
  const nav = [], sendChords = [];
  for (const def of SHORTCUT_DEFS) {
    if (!def.composerAction) continue;
    const hasKey = map && Object.prototype.hasOwnProperty.call(map, def.id);
    const list = hasKey ? (Array.isArray(map[def.id]) ? map[def.id] : []) : def.defaults;
    for (const raw of list) {
      const chord = normalizeKeystroke(raw);
      if (!chord || (!isMac && FIELD_OWNED_CHORDS.has(chord))) continue;
      (def.sendAction ? sendChords : nav).push([chord, def.composerAction]);
    }
  }
  const paste = isMac ? [] : [['ctrl-shift-v', 'chat_layout_paste'], ['shift-insert', 'chat_layout_paste']];
  const tabNums = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`alt-${n}`, `chat_layout_tab_${n}`]);
  const compCtx = gen > 0 ? `ChatLayoutComposer_${gen}` : 'ChatLayoutComposer';
  const menuCtx = gen > 0 ? `ChatLayoutSlashMenu_${gen}` : 'ChatLayoutSlashMenu';
  const menuSend = sendChords.filter(([k]) => k !== 'enter');
  return [
    ...[...sendChords, ['escape', 'chat_layout_blur'], ...paste, ...tabNums, ...nav]
      .flatMap(([keystroke, action]) => [{ keystroke, action, context: `${compCtx} > Input` }, { keystroke, action, context: compCtx }]),
    ...[['up', 'chat_layout_slash_up'], ['down', 'chat_layout_slash_down'], ['tab', 'chat_layout_slash_tab'], ['enter', 'chat_layout_slash_enter'], ['escape', 'chat_layout_slash_esc'], ...menuSend, ...paste, ...tabNums, ...nav]
      .flatMap(([keystroke, action]) => [{ keystroke, action, context: `${menuCtx} > Input` }, { keystroke, action, context: menuCtx }]),
  ];
};

const readOptFile = async (readTextFile, fp) => {
  try {
    const raw = await readTextFile(fp);
    return typeof raw === 'string' ? raw : null;
  } catch { return null; }
};

export const readKeysState = async (deps = {}) => {
  const home = deps.home ?? deps.appHome?.() ?? '';
  const raw = await readOptFile(deps.readTextFile, keysFilePath(home));
  const compRaw = await readOptFile(deps.readTextFile, composerKeysFilePath(home));
  let doc = {}, broken = false, compDoc = null;
  if (raw && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) broken = true;
      else doc = parsed;
    } catch (err) { if (err instanceof SyntaxError) broken = true; else throw err; }
  }
  if (compRaw && compRaw.trim()) {
    try { const parsed = JSON.parse(compRaw); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) compDoc = parsed; }
    catch { compDoc = null; }
  }
  return { raw, compRaw, doc, compDoc, map: broken ? defaultShortcutMap() : extractChatShortcuts(doc, compDoc), broken };
};

export const saveChatShortcutsCAS = async (nextMap, deps = {}) => {
  if (deps.checking?.()) return { ok: false, error: 'checking' };
  const home = deps.home ?? deps.appHome?.() ?? '';
  const fp = keysFilePath(home), compFp = composerKeysFilePath(home);
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    let snap, applied;
    try {
      snap = await readKeysState(deps);
      if (snap.broken) return { ok: false, error: 'keys.json 구문 오류' };
      applied = applyChatShortcutsToDoc(snap.doc, nextMap);
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
    try {
      if (deps.fs?.mkdir) await deps.fs.mkdir(compFp.replace(/\/[^/]+$/, ''), { recursive: true }).catch(() => {});
      await deps.writeTextFile(compFp, JSON.stringify(applied.composerDoc, null, 2) + '\n', snap.compRaw);
      await deps.writeTextFile(fp, JSON.stringify(applied.doc, null, 2) + '\n', snap.raw);
      const savedMap = extractChatShortcuts(applied.doc, applied.composerDoc);
      deps.setShared?.(SHORTCUTS_KEY, { ver: Date.now(), map: savedMap });
      return { ok: true, map: savedMap, conflicts: applied.conflicts };
    } catch (err) { lastErr = err; }
  }
  return { ok: false, error: String(lastErr?.message || lastErr || 'write failed') };
};

export const applyComposerKeyBindings = (view, cx, map, ver = 0, { isMac = false } = {}) => {
  const resolvedMac = typeof isMac === 'function' ? Boolean(isMac()) : Boolean(isMac);
  const gen = ++globalBindGen;
  if (view) view.keysBindGen = gen;
  const bindOnce = () => {
    if (view && view.keysBindGen !== gen) return;
    for (const b of buildComposerBindings(map, { isMac: resolvedMac, gen })) {
      try { cx.bind_keys([b]); } catch (err) { if (!err) throw err; }
    }
  };
  bindOnce();
  if (ver && view) view.appliedKeysVer = ver;
  cx?.notify?.();
  cx?.timer?.after?.(350, bindOnce);
  cx?.timer?.after?.(1300, bindOnce);
};

export const syncComposerShortcuts = (view, cx, sharedFn, opts = {}) => {
  const st = sharedFn?.(SHORTCUTS_KEY);
  if (st?.ver && st.ver !== view.appliedKeysVer && st.map) applyComposerKeyBindings(view, cx, st.map, st.ver, opts);
};

export const keepComposerKeyBindings = (view, cx, deps = {}) => {
  if (deps.checking?.() || !deps.watchFolder || view._watchingKeysFile) return;
  view._watchingKeysFile = true;
  cx.spawn(async (loopCx) => {
    const rawDir = String(deps.home ?? deps.appHome?.() ?? '').replace(/[\\/]+$/, '');
    if (!rawDir) return;
    let dir = rawDir;
    if (deps.exec && !/^[A-Za-z]:/.test(rawDir)) {
      const r = await deps.exec('/bin/pwd', ['-P'], { cwd: rawDir }).catch(() => null);
      if (r?.code === 0 && r.stdout?.trim()) dir = r.stdout.trim();
    }
    for (;;) {
      let changed;
      try { changed = await deps.watchFolder(dir); }
      catch { if (loopCx.sleep) await loopCx.sleep(5000); else break; continue; }
      if (!Array.isArray(changed)) continue;
      if (changed.some((p) => p === dir || /(?:^|[\\/])(?:keys|composer-keys)\.json$/i.test(String(p || '')))) {
        const st = await readKeysState(deps).catch(() => null);
        const map = (!st || st.broken) ? (deps.shared?.(SHORTCUTS_KEY)?.map || defaultShortcutMap()) : st.map;
        const ver = Date.now();
        deps.setShared?.(SHORTCUTS_KEY, { ver, map });
        applyComposerKeyBindings(view, loopCx, map, ver, { isMac: deps.isMac });
      }
    }
  });
};

export const hydrateChatShortcuts = (view, cx, deps = {}) => {
  if (deps.checking?.()) return;
  keepComposerKeyBindings(view, cx, deps);
  cx.spawn(async (nextCx) => {
    const st = await readKeysState(deps).catch(() => null);
    const map = (!st || st.broken) ? defaultShortcutMap() : st.map;
    const ver = Date.now();
    deps.setShared?.(SHORTCUTS_KEY, { ver, map });
    applyComposerKeyBindings(view, nextCx, map, ver, { isMac: deps.isMac });
  });
};
