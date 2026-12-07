// Lógica pura de cálculo (sem DOM), testável em Node.

export const TIBIA_COIN_ID = 22118;

// Taxa do Market desde 06/10/2026: 2,5% do total da oferta, mín. 20, máx. 2.500.000 gold.
export const DEFAULT_FEE = { rate: 0.025, min: 20, cap: 2_500_000 };

export function marketFee(total, fee = DEFAULT_FEE) {
  if (total <= 0) return 0;
  return Math.min(fee.cap, Math.max(fee.min, Math.floor(total * fee.rate)));
}

const valid = (v) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : null);

/**
 * Preço unitário de venda de um item num mundo, conforme o modo.
 * - instant: vende direto para a maior buy offer (sem taxa)
 * - undercut: cria sell offer 1 gp abaixo da menor sell offer (paga taxa)
 * - average: cria sell offer no preço médio de venda do mês (paga taxa)
 */
export function itemSalePrice(values, mode) {
  if (!values) return null;
  switch (mode) {
    case 'instant':
      return valid(values.buy_offer);
    case 'undercut': {
      const s = valid(values.sell_offer);
      return s ? Math.max(1, s - 1) : null;
    }
    case 'average':
      return valid(values.month_average_sell) ?? valid(values.day_average_sell);
    default:
      return null;
  }
}

export const saleModePaysFee = (mode) => mode !== 'instant';

/**
 * Preço unitário da Tibia Coin num mundo.
 * - instant: compra das sell offers (menor preço, sem taxa)
 * - offer: cria buy offer 1 gp acima da maior buy offer (paga taxa)
 */
export function coinBuyPrice(values, mode) {
  if (!values) return null;
  if (mode === 'instant') return valid(values.sell_offer);
  if (mode === 'offer') {
    const b = valid(values.buy_offer);
    return b ? b + 1 : null;
  }
  return null;
}

/** Quantas TC dá para comprar com `gold`, considerando taxa da buy offer se houver. */
export function coinsForGold(gold, price, payFee, fee = DEFAULT_FEE) {
  if (!price || gold <= 0) return 0;
  let tc = Math.floor(gold / price);
  if (!payFee) return tc;
  for (let i = 0; i < 5; i++) {
    const f = marketFee(tc * price, fee);
    const next = Math.floor((gold - f) / price);
    if (next === tc) break;
    tc = Math.max(0, next);
  }
  while (tc > 0 && tc * price + marketFee(tc * price, fee) > gold) tc--;
  return tc;
}

// Regras de transferência entre tipos de PvP.
const PVP_RANK = {
  'Optional PvP': 0,
  'Open PvP': 1,
  'Retro Open PvP': 1,
  'Hardcore PvP': 2,
  'Retro Hardcore PvP': 2,
};

/**
 * Pode transferir de `from` para `to`? Retorna { ok, reason, warning }.
 * Regras: só para mundos de PvP igual ou mais restrito; mundos "blocked" não recebem;
 * mundos "locked" recebem mas o personagem não sai mais; mundos protegidos pelo BattlEye
 * desde a criação só recebem personagens de mundos também protegidos desde a criação.
 */
export function transferCheck(from, to, { needReturn = false } = {}) {
  if (!from || !to) return { ok: true, warning: 'Sem dados do mundo para checar as regras.' };
  if (from.name === to.name) return { ok: true };
  if (from.transfer_type === 'locked')
    return { ok: false, reason: 'Seu mundo é "locked": personagens não saem dele.' };
  if (to.transfer_type === 'blocked')
    return { ok: false, reason: 'Mundo fechado para transferências (blocked).' };
  if (to.game_world_type && to.game_world_type !== 'regular' && to.transfer_type !== 'locked')
    return { ok: false, reason: 'Mundo especial (torneio/experimental).' };
  const rf = PVP_RANK[from.pvp_type];
  const rt = PVP_RANK[to.pvp_type];
  if (rf !== undefined && rt !== undefined && rt > rf)
    return { ok: false, reason: `De ${from.pvp_type} não pode ir para ${to.pvp_type}.` };
  if (to.battleye_date === 'release' && from.battleye_date !== 'release')
    return {
      ok: false,
      reason: 'Mundo protegido pelo BattlEye desde a criação (só aceita personagens de mundos iguais).',
    };
  if (to.transfer_type === 'locked') {
    if (needReturn) return { ok: false, reason: 'Mundo "locked": o personagem não poderia voltar.' };
    return { ok: true, warning: 'Mundo "locked": o personagem não sai mais de lá.' };
  }
  return { ok: true };
}

/**
 * Calcula o resultado de um mundo.
 * @param items [{id, name, qty}]
 * @param itemValues Map itemId -> values (MarketValues) neste mundo
 * @param coinValues MarketValues da Tibia Coin neste mundo
 * @param opts { saleMode, coinMode, fee, transferCost }
 */
export function evaluateWorld(items, itemValues, coinValues, opts) {
  const fee = opts.fee ?? DEFAULT_FEE;
  const lines = [];
  let gross = 0;
  let fees = 0;
  let missing = 0;
  let lowLiquidity = 0;
  for (const it of items) {
    const v = itemValues.get(it.id);
    const price = itemSalePrice(v, opts.saleMode);
    if (!price) {
      missing++;
      lines.push({ ...it, price: null, total: 0, fee: 0 });
      continue;
    }
    const total = price * it.qty;
    const f = saleModePaysFee(opts.saleMode) ? marketFee(total, fee) : 0;
    const sold = v?.month_sold ?? null;
    const thin = sold !== null && sold < it.qty;
    if (thin) lowLiquidity++;
    gross += total;
    fees += f;
    lines.push({ ...it, price, total, fee: f, monthSold: sold, thin });
  }
  const gold = Math.max(0, gross - fees);
  const coinPrice = coinBuyPrice(coinValues, opts.coinMode);
  const coins = coinPrice ? coinsForGold(gold, coinPrice, opts.coinMode === 'offer', fee) : null;
  const transferCost = opts.transferCost ?? 0;
  const netCoins = coins === null ? null : coins - transferCost;
  return { lines, gross, fees, gold, coinPrice, coins, transferCost, netCoins, missing, lowLiquidity };
}
