/** Normalizes AGY + OmO orchestration graph snapshots and matches live active roles. */

export const normalizeConcurrencyCap = (raw) => {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
};

export const collectActiveRoleSet = (insp = null) => {
  const active = new Set();
  if (!insp || typeof insp !== 'object') return active;
  const push = (val) => {
    const s = String(val || '').trim().toLowerCase();
    if (s) active.add(s);
  };
  for (const sub of [...(insp.subagents || []), ...(insp.hcLanes || [])]) {
    if (!sub || (sub.status && sub.status !== 'working' && sub.status !== 'running' && sub.status !== 'live')) continue;
    push(sub.role);
    push(sub.category);
    push(sub.typeName);
    push(sub.name);
  }
  for (const dag of (insp.dags || [])) {
    for (const nd of (dag?.nodes || [])) {
      if (nd?.status === 'running') { push(nd.route); push(nd.id); }
    }
  }
  return active;
};

export const normalizeOrchestrationGraph = (raw, insp = null) => {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.branches) || raw.branches.length === 0) return null;
  const policy = raw.policy && typeof raw.policy === 'object' ? raw.policy : {};
  const concurrency = policy.model_concurrency && typeof policy.model_concurrency === 'object' ? policy.model_concurrency : {};
  const disabledHarnesses = Array.isArray(policy.disabled_harnesses)
    ? policy.disabled_harnesses.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
    : [];
  const activeRoles = collectActiveRoleSet(insp);

  const lookupCap = (tier) => {
    const direct = normalizeConcurrencyCap(tier?.cap);
    if (direct != null) return direct;
    const m = String(tier?.model || '').trim();
    if (!m) return null;
    for (const [k, v] of Object.entries(concurrency)) {
      if (k === m || k.endsWith(`/${m}`) || m.endsWith(`/${k}`)) {
        return normalizeConcurrencyCap(v);
      }
    }
    return null;
  };

  const branches = raw.branches.slice(0, 8).map((br, bi) => {
    const provider = String(br?.provider || 'agy').trim().toLowerCase();
    const disabled = Boolean(br?.disabled) || disabledHarnesses.includes(provider);
    const tiers = (Array.isArray(br?.tiers) ? br.tiers : []).slice(0, 6).map((tr, ti) => {
      const roles = (Array.isArray(tr?.roles) ? tr.roles : []).slice(0, 12).map((r) => {
        const name = String(r || '').trim();
        return { name, active: activeRoles.has(name.toLowerCase()) };
      }).filter((r) => r.name);
      return {
        id: String(tr?.id || `tier-${bi}-${ti}`),
        model: String(tr?.model || ''),
        cap: lookupCap(tr),
        roles,
        fallback: tr?.fallback && typeof tr.fallback === 'object'
          ? { model: String(tr.fallback.model || ''), dashed: tr.fallback.dashed !== false, reason: String(tr.fallback.reason || '') }
          : null,
      };
    });
    return {
      id: String(br?.id || `branch-${bi}`),
      label: String(br?.label || `Branch ${bi + 1}`),
      provider,
      tone: String(br?.tone || provider),
      disabled,
      tiers,
      activeCount: tiers.reduce((acc, tr) => acc + tr.roles.filter((r) => r.active).length, 0),
    };
  });

  const root = raw.root && typeof raw.root === 'object' ? raw.root : {};
  return {
    schemaVersion: Number(raw.schema_version) || 1,
    source: String(raw.source || 'config'),
    policy: {
      sessionMode: String(policy.session_mode || root.mode || 'direct'),
      routingStrategy: String(policy.routing_strategy || 'omo-hybrid'),
      reasoningFloor: String(policy.reasoning_floor || 'neon'),
      disabledHarnesses,
      modelConcurrency: concurrency,
    },
    root: {
      id: String(root.id || 'root'),
      label: String(root.label || 'Main Orchestrator'),
      mode: String(root.mode || policy.session_mode || 'direct'),
      model: String(root.model || 'Gemini Neon (High)'),
      planner: String(root.planner || ''),
      executor: String(root.executor || ''),
    },
    branches,
    totalActive: branches.reduce((acc, b) => acc + b.activeCount, 0),
  };
};
