// The Creative Hub's named tiles: the weak list is Poor only and the top
// list is Average or better, so one creative is never on both.
const test = require('node:test');
const assert = require('node:assert');
const { summarize } = require('../server/hub');

const now = new Date('2026-10-23T12:00:00Z');
const c = (id, cqr, extra = {}) => ({ id, cqr, date: '2026-10-10', boostState: 'running', type: 'Brand Say', ...extra });

test('two running creatives: Average is top only, Poor is weak only', () => {
  const s = summarize([c('A', 'Average'), c('B', 'Poor')], now);
  assert.deepStrictEqual(s.top.map(x => x.id), ['A']);
  assert.deepStrictEqual(s.weak.map(x => x.id), ['B']);
  assert.strictEqual(s.weakIsLive, true);
});

test('nothing Poor: the weak list is empty, not the least good', () => {
  const s = summarize([c('A', 'Good'), c('B', 'Average')], now);
  assert.deepStrictEqual(s.weak, []);
  assert.strictEqual(s.rated, 2);
});

test('everything Poor this month: the top list is empty', () => {
  const s = summarize([c('A', 'Poor'), c('B', 'Poor')], now);
  assert.deepStrictEqual(s.top, []);
  assert.strictEqual(s.monthRated, 2);
  assert.strictEqual(s.weak.length, 2);
});

test('decisions: ready to boost, running and Poor, wearing out', () => {
  const now = new Date('2026-11-29T00:00:00Z');
  const mk = (id, o) => ({ id, type: 'Brand Say', date: '2026-11-10', boostState: 'never', ...o });
  const s = summarize([
    mk('A', { needsBoostWarning: true, igOrganic: { cqr: 'Good', views: 100 } }),
    mk('B', { needsBoostWarning: true, igOrganic: { cqr: 'Good', views: 900 } }),
    mk('C', { boostState: 'running', cqr: 'Poor', reach: 50 }),
    mk('D', { boostState: 'running', cqr: 'Average', fatiguing: true, reach: 25 }),
    mk('E', { boostState: 'ended', cqr: 'Poor', fatiguing: true }),
  ], now);
  assert.deepEqual(s.decisions.ready, { n: 2, ids: ['B', 'A'] });
  assert.deepEqual(s.decisions.recut, { n: 1, ids: ['C'] });
  assert.deepEqual(s.decisions.wearing, { n: 1, ids: ['D'] });
  assert.equal(s.paidReach, 75);
  assert.ok(s.items.some(d => d.id === 'B') && s.items.some(d => d.id === 'D'));
});
