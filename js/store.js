// Persistent state in localStorage. Every read/write is guarded so the app
// still works (in-memory only) in private windows or with storage blocked.
const KEY = 'leonida-wanderer:v1';

const defaults = () => ({
  done: {},        // taskId -> timestamp
  visited: {},     // locationId -> timestamp
  found: {},       // map marker id (collectible / activity) -> timestamp
  run: null,       // current exploration run
  history: [],     // finished / abandoned runs (most recent first)
  settings: {
    character: 'any',        // any | jason | lucia
    objectives: 3,           // tasks per run (excluding travel + ambient)
    includeMissions: true,
    boostCellerica: true,
    preferUnvisited: true,
    nearbyMarkers: 2,        // collectibles / activities near the waypoint added to each run
    hideFound: false,        // hide ticked-off map markers
  },
  createdAt: Date.now(),
});

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults();
    const parsed = JSON.parse(raw);
    const d = defaults();
    return { ...d, ...parsed, settings: { ...d.settings, ...(parsed.settings || {}) } };
  } catch {
    return defaults();
  }
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function reset() {
  try { localStorage.removeItem(KEY); } catch {}
  return defaults();
}

export function exportState(state) {
  return JSON.stringify({ app: 'leonida-wanderer', version: 1, exportedAt: new Date().toISOString(), state }, null, 2);
}

export function importState(text) {
  const parsed = JSON.parse(text);
  if (!parsed || parsed.app !== 'leonida-wanderer' || !parsed.state) {
    throw new Error('That file is not a Leonida Wanderer backup.');
  }
  const d = defaults();
  return { ...d, ...parsed.state, settings: { ...d.settings, ...(parsed.state.settings || {}) } };
}
