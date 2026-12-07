import { loadItems, loadWorlds, loadMarketWorlds, itemComparison } from './api.js';
import { TIBIA_COIN_ID, evaluateWorld, transferCheck } from './calc.js';

const $ = (id) => document.getElementById(id);
const PRICE_LABEL = { instant: 'Maior buy offer', undercut: 'Sua sell offer', average: 'Média do mês' };
const STALE_MS = 7 * 24 * 60 * 60 * 1000; // dados com mais de 7 dias não entram no ranking principal
const el = {
  home: $('home'), homeInfo: $('home-info'), search: $('item-search'), sugg: $('suggestions'),
  list: $('item-list'), empty: $('items-empty'), saleMode: $('sale-mode'), coinMode: $('coin-mode'),
  transferCost: $('transfer-cost'), needReturn: $('need-return'), showBlocked: $('show-blocked'), battleye: $('battleye'),
  run: $('run'), status: $('status'), results: $('results'), best: $('best'), ranking: $('ranking'),
};

const state = {
  items: [],          // catálogo [{id,name,category}]
  worlds: [],         // [{name, pvp_type, ...}]
  worldByName: new Map(),
  worldsHaveRules: true,
  chosen: [],         // [{id, name, qty}]
};

// ---------- formatação ----------
const nf = new Intl.NumberFormat('pt-BR');
const fmt = (n) => (n === null || n === undefined ? '—' : nf.format(Math.round(n)).replace('-', '−'));
function gp(n) {
  if (n === null || n === undefined) return '—';
  const a = Math.abs(n);
  const s = n < 0 ? '−' : '';
  if (a >= 1e9) return `${s}${(a / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}kkk`;
  if (a >= 1e6) return `${s}${(a / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}kk`;
  if (a >= 1e4) return `${s}${(a / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k`;
  return s + nf.format(Math.round(a));
}
const signed = (n) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '0');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

function toDate(t) {
  if (t === null || t === undefined) return null;
  if (typeof t === 'number') return new Date(t > 1e12 ? t : t * 1000);
  const d = new Date(t);
  return isNaN(d) ? null : d;
}
function ago(d) {
  if (!d) return 'data desconhecida';
  const m = Math.round((Date.now() - d.getTime()) / 60000);
  if (m < 60) return `há ${Math.max(1, m)} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `há ${h} h`;
  return `há ${Math.round(h / 24)} dias`;
}

// Verde: protegido pelo BattlEye desde a criação. Amarelo: protegido depois.
function beColor(w) {
  if (!w || !w.battleye_protected) return null;
  return w.battleye_date === 'release' ? 'green' : 'yellow';
}

function setStatus(msg, kind = '') {
  el.status.textContent = msg;
  el.status.className = `status ${kind}`;
}

// ---------- persistência ----------
function save() {
  try {
    localStorage.setItem('tmt:form:v1', JSON.stringify({
      home: el.home.value, chosen: state.chosen, saleMode: el.saleMode.value, coinMode: el.coinMode.value,
      transferCost: el.transferCost.value, needReturn: el.needReturn.checked, showBlocked: el.showBlocked.checked, battleye: el.battleye.value,
    }));
  } catch { /* ignora */ }
}
function restore() {
  try {
    const s = JSON.parse(localStorage.getItem('tmt:form:v1') || 'null');
    if (!s) return null;
    if (s.saleMode) el.saleMode.value = s.saleMode;
    if (s.coinMode) el.coinMode.value = s.coinMode;
    if (s.transferCost !== undefined) el.transferCost.value = s.transferCost;
    el.needReturn.checked = !!s.needReturn;
    el.showBlocked.checked = !!s.showBlocked;
    if (s.battleye) el.battleye.value = s.battleye;
    if (Array.isArray(s.chosen)) state.chosen = s.chosen.filter((c) => c && c.id && c.qty > 0);
    return s;
  } catch { return null; }
}

// ---------- mundos ----------
function renderHomeInfo() {
  const w = state.worldByName.get(el.home.value);
  if (!w || !state.worldsHaveRules) { el.homeInfo.textContent = ''; return; }
  const c = beColor(w); const be = c === 'green' ? 'BattlEye verde' : c === 'yellow' ? 'BattlEye amarelo' : 'sem BattlEye';
  el.homeInfo.textContent = `${w.pvp_type} · ${w.location} · ${be}${w.transfer_type !== 'regular' ? ` · ${w.transfer_type}` : ''}`;
}

function fillWorlds(saved) {
  const opts = state.worlds.map((w) => `<option value="${esc(w.name)}">${esc(w.name)}${w.pvp_type ? ` — ${esc(w.pvp_type)}` : ''}</option>`);
  el.home.innerHTML = `<option value="">Escolha…</option>${opts.join('')}`;
  if (saved?.home && state.worldByName.has(saved.home)) el.home.value = saved.home;
  el.home.disabled = false;
  renderHomeInfo();
}

// ---------- itens ----------
function renderChosen() {
  el.list.innerHTML = state.chosen.map((c, i) => `
    <li>
      <span class="name">${esc(cap(c.name))}</span>
      <input type="number" min="1" step="1" inputmode="numeric" value="${c.qty}" data-i="${i}" aria-label="Quantidade de ${esc(c.name)}" />
      <button class="icon" data-remove="${i}" aria-label="Remover ${esc(c.name)}">✕</button>
    </li>`).join('');
  el.empty.hidden = state.chosen.length > 0;
  updateRunButton();
}

function addItem(item) {
  const found = state.chosen.find((c) => c.id === item.id);
  if (found) found.qty += 1;
  else state.chosen.push({ id: item.id, name: item.name, qty: 1 });
  renderChosen();
  save();
  const input = el.list.querySelector(`input[data-i="${state.chosen.findIndex((c) => c.id === item.id)}"]`);
  input?.focus();
  input?.select();
}

let activeSugg = -1;
let currentSugg = [];
function showSuggestions() {
  const q = el.search.value.trim().toLowerCase();
  if (q.length < 2) { el.sugg.hidden = true; currentSugg = []; return; }
  const starts = [], contains = [];
  for (const it of state.items) {
    if (it.id === TIBIA_COIN_ID) continue;
    const n = it.name.toLowerCase();
    if (n.startsWith(q)) starts.push(it);
    else if (n.includes(q)) contains.push(it);
    if (starts.length >= 12) break;
  }
  currentSugg = [...starts, ...contains].slice(0, 12);
  activeSugg = currentSugg.length ? 0 : -1;
  el.sugg.innerHTML = currentSugg.length
    ? currentSugg.map((it, i) => `<li role="option" data-k="${i}" class="${i === activeSugg ? 'active' : ''}">${esc(cap(it.name))}<small>${esc(it.category)}</small></li>`).join('')
    : '<li class="none">Nenhum item encontrado</li>';
  el.sugg.hidden = false;
}
function pickSuggestion(i) {
  const it = currentSugg[i];
  if (!it) return;
  el.search.value = '';
  el.sugg.hidden = true;
  addItem(it);
}

function updateRunButton() {
  el.run.disabled = !(el.home.value && state.chosen.length && state.items.length);
}

// ---------- cálculo ----------
async function run() {
  const home = el.home.value;
  const items = state.chosen.filter((c) => c.qty > 0);
  if (!home || !items.length) return;
  el.run.disabled = true;
  el.results.hidden = true;
  const ids = [TIBIA_COIN_ID, ...items.map((i) => i.id)];
  const byItem = new Map();
  try {
    for (let k = 0; k < ids.length; k++) {
      setStatus(`Buscando preços em todos os mundos… (${k + 1}/${ids.length}, a API libera uma consulta a cada 5 s)`);
      byItem.set(ids[k], await itemComparison(ids[k]));
    }
  } catch (e) {
    console.error(e);
    setStatus('Não consegui buscar os preços agora (o tibiamarket.top pode estar fora do ar ou limitando acessos). Tente de novo em alguns minutos.', 'error');
    updateRunButton();
    return;
  }
  setStatus('');

  const coinByWorld = byItem.get(TIBIA_COIN_ID);
  const needReturn = el.needReturn.checked;
  const oneWay = Math.max(0, Number(el.transferCost.value) || 0);
  const transferCost = oneWay * (needReturn ? 2 : 1);
  const homeWorld = state.worldByName.get(home);

  const worldNames = new Set([...coinByWorld.keys()]);
  const rows = [];
  for (const name of worldNames) {
    // O tibiamarket ainda guarda mundos que já fecharam ou foram fundidos: só entram os que existem hoje.
    if (state.worldsHaveRules && !state.worldByName.has(name)) continue;
    const itemValues = new Map(items.map((it) => [it.id, byItem.get(it.id)?.get(name)]));
    const coinValues = coinByWorld.get(name);
    const isHome = name === home;
    const world = state.worldByName.get(name);
    const rule = isHome ? { ok: true } : state.worldsHaveRules ? transferCheck(homeWorld, world, { needReturn }) : { ok: true, warning: 'Regras de transferência não verificadas.' };
    const r = evaluateWorld(items, itemValues, coinValues, {
      saleMode: el.saleMode.value, coinMode: el.coinMode.value, transferCost: isHome ? 0 : transferCost,
    });
    const times = [coinValues?.time, ...[...itemValues.values()].map((v) => v?.time)].map(toDate).filter(Boolean);
    const oldest = times.length ? new Date(Math.min(...times.map((d) => d.getTime()))) : null;
    const stale = !oldest || Date.now() - oldest.getTime() > STALE_MS;
    rows.push({ name, world, isHome, rule, r, oldest, stale });
  }

  const homeRow = rows.find((x) => x.isHome);
  const homeNet = homeRow?.r.netCoins ?? null;
  const homeCoinPrice = homeRow?.r.coinPrice ?? null;

  const usable = (x) => x.r.netCoins !== null && x.r.missing === 0;
  rows.sort((a, b) => {
    const ua = usable(a) && a.rule.ok, ub = usable(b) && b.rule.ok;
    if (ua !== ub) return ua ? -1 : 1;
    return (b.r.netCoins ?? -Infinity) - (a.r.netCoins ?? -Infinity);
  });

  const beFilter = el.battleye.value;
  const beOk = (x) => beFilter === 'all' || !state.worldsHaveRules || beColor(x.world) === beFilter;
  const visible = rows.filter((x) => x.isHome || ((x.rule.ok || el.showBlocked.checked) && beOk(x)));
  renderBest(rows.filter((x) => usable(x) && x.rule.ok && (x.isHome || beOk(x))), homeRow, homeNet, homeCoinPrice, transferCost);
  renderRanking(visible, homeNet, homeCoinPrice);
  const fresh = visible.filter((x) => !x.stale).length;
  if (fresh < visible.length) setStatus(`Atenção: só ${fresh} de ${visible.length} mundos têm preços da última semana. O tibiamarket.top está atualizando poucos mundos; trate o ranking como estimativa.`, 'warn');
  el.results.hidden = false;
  el.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  updateRunButton();
}

function renderBest(candidates, homeRow, homeNet, homeCoinPrice, transferCost) {
  const top = candidates[0];
  if (!top) {
    el.best.innerHTML = '<p>Nenhum mundo tem ofertas para todos os itens com as opções atuais. Tente outro modo de venda (ex.: média do mês).</p>';
    return;
  }
  if (top.isHome || homeNet === null || top.r.netCoins <= homeNet) {
    const homeOk = homeRow && homeRow.r.missing === 0 && homeRow.r.netCoins !== null;
    el.best.innerHTML = `
      <p class="eyebrow">Veredito</p>
      <h2>${homeOk ? 'Venda no seu mundo mesmo' : 'Nenhuma transferência compensa'}</h2>
      <p>${homeOk ? `Em <strong>${esc(homeRow.name)}</strong> você fica com <strong>${fmt(homeNet)} TC</strong>. Nenhum outro mundo supera isso depois de pagar ${fmt(transferCost)} TC de transferência.` : 'Seu mundo não tem ofertas para todos os itens, e nenhum outro mundo cobre o custo da transferência.'}</p>`;
    return;
  }
  const diff = top.r.netCoins - homeNet;
  const diffGold = homeCoinPrice ? diff * homeCoinPrice : null;
  el.best.innerHTML = `
    <p class="eyebrow">Melhor mundo para vender</p>
    <h2>${esc(top.name)} <span class="gain">${signed(diff)} TC</span></h2>
    <p>Você termina com <strong>${fmt(top.r.netCoins)} TC</strong> líquidas, contra <strong>${fmt(homeNet)} TC</strong> vendendo em ${esc(homeRow.name)}${diffGold ? ` — uns <strong>${gp(diffGold)}</strong> a mais no preço da TC do seu mundo` : ''}.</p>
    ${top.stale ? `<p class="warn">⚠ Os preços de ${esc(top.name)} foram lidos ${esc(ago(top.oldest))}. Confira no jogo antes de transferir.</p>` : ''}
    ${top.rule.warning ? `<p class="warn">⚠ ${esc(top.rule.warning)}</p>` : ''}
    ${top.r.lowLiquidity ? `<p class="warn">⚠ Em ${esc(top.name)}, ${top.r.lowLiquidity} item(ns) venderam menos no mês do que a quantidade que você quer vender.</p>` : ''}`;
}

function tags(row) {
  const w = row.world;
  const t = [];
  if (row.isHome) t.push('<span class="tag home">seu mundo</span>');
  if (w?.pvp_type) t.push(`<span class="tag">${esc(w.pvp_type)}</span>`);
  if (w?.location) t.push(`<span class="tag">${esc(w.location)}</span>`);
  const be = beColor(w);
  if (be) t.push(`<span class="tag be-${be}" title="BattlEye ${be === 'green' ? 'desde a criação do mundo' : 'ativado depois da criação'}">BattlEye ${be === 'green' ? 'verde' : 'amarelo'}</span>`);
  if (w?.transfer_type && w.transfer_type !== 'regular') t.push(`<span class="tag alert">${esc(w.transfer_type)}</span>`);
  return t.join('');
}

function renderRanking(rows, homeNet, homeCoinPrice) {
  el.ranking.innerHTML = rows.map((row, i) => {
    const { r } = row;
    const blocked = !row.rule.ok;
    const incomplete = r.missing > 0 || r.netCoins === null;
    const diff = homeNet !== null && r.netCoins !== null ? r.netCoins - homeNet : null;
    const cls = ['world', row.isHome ? 'is-home' : '', blocked ? 'is-blocked' : '', incomplete ? 'is-incomplete' : ''].join(' ');
    const notes = [];
    if (blocked) notes.push(`<p class="bad">⛔ ${esc(row.rule.reason)}</p>`);
    if (row.rule.warning) notes.push(`<p class="warn">⚠ ${esc(row.rule.warning)}</p>`);
    if (row.stale) notes.push(`<p class="warn">⚠ Preços desatualizados (${esc(ago(row.oldest))}) — confira no jogo.</p>`);
    if (r.coinPrice === null) notes.push('<p class="warn">⚠ Sem ofertas de Tibia Coin neste mundo.</p>');
    if (r.missing) notes.push(`<p class="warn">⚠ ${r.missing} item(ns) sem oferta neste mundo — não entram na conta.</p>`);
    if (r.lowLiquidity) notes.push(`<p class="warn">⚠ ${r.lowLiquidity} item(ns) com pouco volume no mês.</p>`);
    const lines = r.lines.map((l) => `
      <tr class="${l.price === null ? 'na' : ''}">
        <td>${esc(cap(l.name))}${l.thin ? ' <span title="Vendeu menos que sua quantidade no mês">⚠</span>' : ''}</td>
        <td class="n">${fmt(l.qty)}</td>
        <td class="n">${l.price === null ? 'sem oferta' : gp(l.price)}</td>
        <td class="n">${l.price === null ? '—' : gp(l.total)}</td>
        <td class="n">${l.monthSold ?? '—'}</td>
      </tr>`).join('');
    return `
      <li class="${cls}">
        <details>
          <summary>
            <span class="pos">${i + 1}</span>
            <span class="who"><strong>${esc(row.name)}</strong><span class="tags">${tags(row)}</span></span>
            <span class="net"><strong>${r.netCoins === null ? '—' : fmt(r.netCoins)}</strong><small>TC líquidas</small></span>
            <span class="diff ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${row.isHome || diff === null ? '' : `${signed(diff)} TC`}</span>
          </summary>
          <div class="body">
            <dl class="stats">
              <div><dt>Preço da TC</dt><dd>${gp(r.coinPrice)}</dd></div>
              <div><dt>Gold dos itens</dt><dd>${gp(r.gross)}</dd></div>
              <div><dt>Taxas do Market</dt><dd>${gp(r.fees)}</dd></div>
              <div><dt>TC compradas</dt><dd>${fmt(r.coins)}</dd></div>
              <div><dt>Transferência</dt><dd>${row.isHome ? '0' : `−${fmt(r.transferCost)}`} TC</dd></div>
              <div><dt>Dados</dt><dd>${ago(row.oldest)}</dd></div>
            </dl>
            ${notes.join('')}
            <div class="table-wrap"><table>
              <thead><tr><th>Item</th><th class="n">Qtd</th><th class="n">${PRICE_LABEL[el.saleMode.value] || 'Preço'}</th><th class="n">Total</th><th class="n">Vend./mês</th></tr></thead>
              <tbody>${lines}</tbody>
            </table></div>
          </div>
        </details>
      </li>`;
  }).join('');
}

// ---------- eventos ----------
el.search.addEventListener('input', showSuggestions);
el.search.addEventListener('focus', showSuggestions);
el.search.addEventListener('keydown', (e) => {
  if (el.sugg.hidden || !currentSugg.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    activeSugg = (activeSugg + (e.key === 'ArrowDown' ? 1 : -1) + currentSugg.length) % currentSugg.length;
    [...el.sugg.children].forEach((li, i) => li.classList.toggle('active', i === activeSugg));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    pickSuggestion(activeSugg);
  } else if (e.key === 'Escape') {
    el.sugg.hidden = true;
  }
});
el.sugg.addEventListener('mousedown', (e) => {
  const li = e.target.closest('li[data-k]');
  if (li) { e.preventDefault(); pickSuggestion(Number(li.dataset.k)); }
});
document.addEventListener('click', (e) => { if (!e.target.closest('.search')) el.sugg.hidden = true; });

el.list.addEventListener('input', (e) => {
  const i = e.target.dataset.i;
  if (i === undefined) return;
  state.chosen[i].qty = Math.max(0, Math.floor(Number(e.target.value) || 0));
  save();
});
el.list.addEventListener('click', (e) => {
  const i = e.target.closest('[data-remove]')?.dataset.remove;
  if (i === undefined) return;
  state.chosen.splice(Number(i), 1);
  renderChosen();
  save();
});
el.home.addEventListener('change', () => { renderHomeInfo(); updateRunButton(); save(); });
for (const x of [el.saleMode, el.coinMode, el.transferCost, el.needReturn, el.showBlocked, el.battleye]) x.addEventListener('change', save);
el.run.addEventListener('click', run);

// ---------- início ----------
(async function init() {
  const saved = restore();
  renderChosen();
  const worldsP = loadWorlds().catch(async (e) => {
    console.warn('TibiaData falhou, usando lista do tibiamarket', e);
    state.worldsHaveRules = false;
    return loadMarketWorlds();
  });
  const itemsP = loadItems();
  try {
    const worlds = await worldsP;
    state.worlds = worlds.sort((a, b) => a.name.localeCompare(b.name));
    state.worldByName = new Map(state.worlds.map((w) => [w.name, w]));
    fillWorlds(saved);
  } catch (e) {
    console.error(e);
    setStatus('Não consegui carregar a lista de mundos. Recarregue a página em instantes.', 'error');
  }
  try {
    state.items = await itemsP;
    el.search.disabled = false;
    el.search.placeholder = 'Buscar item (ex.: gold token)';
  } catch (e) {
    console.error(e);
    setStatus('Não consegui carregar a lista de itens do tibiamarket.top. Recarregue a página em instantes.', 'error');
  }
  if (!state.worldsHaveRules) setStatus('Aviso: TibiaData indisponível — as regras de transferência não serão verificadas.', 'warn');
  updateRunButton();
})();
