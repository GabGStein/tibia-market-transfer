// Acesso às APIs públicas (chamadas direto do navegador).
// - tibiamarket.top: preços do Market por mundo (coletados da Market dentro do jogo)
// - TibiaData: lista de mundos com tipo de PvP, tipo de transferência e BattlEye

const MARKET = 'https://api.tibiamarket.top';
const TIBIADATA = 'https://api.tibiadata.com/v4';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Fila simples: uma requisição por vez ao tibiamarket, com intervalo, para respeitar o limite.
let queue = Promise.resolve();
const GAP_MS = 5200; // a API aceita 1 requisição a cada 5 segundos

async function fetchJson(url, { retries = 3, timeout = 20000 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (res.status === 429 || res.status >= 500) throw Object.assign(new Error(`HTTP ${res.status}`), { retry: true });
      if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
      return await res.json();
    } catch (e) {
      const retryable = e.retry || e.name === 'AbortError' || e instanceof TypeError;
      if (!retryable || attempt >= retries) throw e;
      await sleep(5500 * (attempt + 1));
    } finally {
      clearTimeout(t);
    }
  }
}

function marketGet(path) {
  const run = queue.then(async () => {
    const data = await fetchJson(MARKET + path);
    await sleep(GAP_MS);
    return data;
  });
  queue = run.catch(() => {});
  return run;
}

// ---- cache local (opcional; falha em silêncio) ----
function cacheGet(key, maxAgeMs) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { t, v } = JSON.parse(raw);
    if (Date.now() - t > maxAgeMs) return null;
    return v;
  } catch {
    return null;
  }
}
function cacheSet(key, v) {
  try {
    localStorage.setItem(key, JSON.stringify({ t: Date.now(), v }));
  } catch {
    /* sem espaço ou bloqueado */
  }
}

const DAY = 24 * 60 * 60 * 1000;

/** Lista de itens negociáveis: [{id, name, category}] */
export async function loadItems() {
  const cached = cacheGet('tmt:items:v1', DAY);
  if (cached) return cached;
  const data = await marketGet('/item_metadata');
  const items = (Array.isArray(data) ? data : [])
    .filter((d) => d && d.id && d.name)
    .map((d) => ({ id: d.id, name: d.name, category: d.category || '' }))
    .sort((a, b) => a.name.localeCompare(b.name));
  cacheSet('tmt:items:v1', items);
  return items;
}

/** Mundos do TibiaData: [{name, pvp_type, transfer_type, battleye_date, location, game_world_type, ...}] */
export async function loadWorlds() {
  const cached = cacheGet('tmt:worlds:v1', DAY / 4);
  if (cached) return cached;
  const data = await fetchJson(`${TIBIADATA}/worlds`);
  const worlds = data?.worlds?.regular_worlds ?? [];
  const slim = worlds.map((w) => ({
    name: w.name,
    pvp_type: w.pvp_type,
    transfer_type: w.transfer_type,
    battleye_protected: w.battleye_protected,
    battleye_date: w.battleye_date,
    location: w.location,
    game_world_type: w.game_world_type,
    players_online: w.players_online,
  }));
  cacheSet('tmt:worlds:v1', slim);
  return slim;
}

/** Nomes dos mundos que o tibiamarket acompanha (fallback se o TibiaData falhar). */
export async function loadMarketWorlds() {
  const data = await marketGet('/world_data');
  return (Array.isArray(data) ? data : []).map((w) => ({ name: w.name, last_update: w.last_update }));
}

const comparisonCache = new Map();

/** Valores de um item em todos os mundos: Map worldName -> MarketValues */
export async function itemComparison(itemId) {
  const hit = comparisonCache.get(itemId);
  if (hit && Date.now() - hit.t < 10 * 60 * 1000) return hit.v;
  const data = await marketGet(`/item_comparison?item_id=${encodeURIComponent(itemId)}`);
  const map = new Map();
  for (const row of Array.isArray(data) ? data : []) {
    if (row?.name && row.values) map.set(row.name, row.values);
  }
  comparisonCache.set(itemId, { t: Date.now(), v: map });
  return map;
}
