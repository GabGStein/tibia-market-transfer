import test from 'node:test';
import assert from 'node:assert/strict';
import { marketFee, coinsForGold, evaluateWorld, transferCheck, itemSalePrice } from '../src/calc.js';

test('taxa do market: 2,5%, mínimo 20, teto 2,5kk', () => {
  assert.equal(marketFee(100), 20);
  assert.equal(marketFee(1_000_000), 25_000);
  assert.equal(marketFee(500_000_000), 2_500_000);
});

test('coinsForGold sem taxa e com taxa', () => {
  assert.equal(coinsForGold(1_000_000, 40_000, false), 25);
  const tc = coinsForGold(1_000_000, 40_000, true);
  assert.equal(tc, 24); // 24*40k=960k + 24k taxa = 984k <= 1kk; 25 não cabe
  assert.ok(tc * 40_000 + marketFee(tc * 40_000) <= 1_000_000);
});

test('preço de venda por modo; ofertas ausentes viram null', () => {
  const v = { buy_offer: 100, sell_offer: 120, month_average_sell: 110 };
  assert.equal(itemSalePrice(v, 'instant'), 100);
  assert.equal(itemSalePrice(v, 'undercut'), 119);
  assert.equal(itemSalePrice(v, 'average'), 110);
  assert.equal(itemSalePrice({ buy_offer: -1 }, 'instant'), null);
  assert.equal(itemSalePrice({ buy_offer: 0 }, 'instant'), null);
});

test('evaluateWorld soma itens, taxa e transferência', () => {
  const items = [{ id: 1, name: 'a', qty: 10 }, { id: 2, name: 'b', qty: 2 }];
  const vals = new Map([[1, { buy_offer: 100_000, sell_offer: 110_000, month_sold: 50 }], [2, { buy_offer: 500_000, month_sold: 1 }]]);
  const r = evaluateWorld(items, vals, { sell_offer: 40_000, buy_offer: 38_000 }, { saleMode: 'instant', coinMode: 'instant', transferCost: 750 });
  assert.equal(r.gross, 2_000_000);
  assert.equal(r.fees, 0);
  assert.equal(r.coins, 50);
  assert.equal(r.netCoins, -700);
  assert.equal(r.lowLiquidity, 1);
  assert.equal(r.missing, 0);
});

test('regras de transferência', () => {
  const w = (name, pvp_type, extra = {}) => ({ name, pvp_type, transfer_type: 'regular', battleye_date: '2017-08-29', game_world_type: 'regular', ...extra });
  assert.equal(transferCheck(w('A', 'Optional PvP'), w('B', 'Open PvP')).ok, false);
  assert.equal(transferCheck(w('A', 'Open PvP'), w('B', 'Optional PvP')).ok, true);
  assert.equal(transferCheck(w('A', 'Retro Hardcore PvP'), w('B', 'Optional PvP')).ok, true);
  assert.equal(transferCheck(w('A', 'Open PvP'), w('B', 'Open PvP', { transfer_type: 'blocked' })).ok, false);
  assert.equal(transferCheck(w('A', 'Open PvP'), w('B', 'Open PvP', { battleye_date: 'release' })).ok, false);
  assert.equal(transferCheck(w('A', 'Open PvP'), w('Z', 'Open PvP', { transfer_type: 'locked', game_world_type: 'experimental' })).ok, true);
  assert.equal(transferCheck(w('A', 'Open PvP'), w('Z', 'Open PvP', { transfer_type: 'locked' }), { needReturn: true }).ok, false);
});
