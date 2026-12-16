import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const W = require('../js/game.js');
const S = require('../js/save.js');

function table(hands, specials, top = 3) {
  const s = W.newGame(15, { players: hands.length, specials });
  s.hands = hands.map((hand) => hand.map(W.cardById));
  s.discardPile = [W.cardById(top)];
  s.activeSuit = s.discardPile[0].suit;
  const used = new Set([top, ...hands.flat()]);
  s.stock = Array.from({ length: 52 }, (_, i) => i).filter((id) => !used.has(id)).map(W.cardById);
  return s;
}

test('Queen and Ace effects are independent and classic seats keep their normal order', () => {
  const hands = [[10, 12, 5], [18], [31], [44]];
  const classic = table(hands);
  assert.equal(W.applyCommand(classic, { type: 'play', cardId: 10 }).error, undefined);
  assert.equal(classic.current, 1);
  assert.ok(!('specials' in W.serialize(classic)));
  const queen = table(hands, { skip: true });
  assert.deepEqual(W.applyCommand(queen, { type: 'play', cardId: 10 }).events.at(-1), { type: 'skip', player: 1 });
  assert.equal(queen.current, 2);
  assert.equal(queen.direction, 1);
  const ace = table(hands, { reverse: true });
  W.applyCommand(ace, { type: 'play', cardId: 12 });
  assert.equal(ace.direction, -1);
  assert.equal(ace.current, 3);
  const twoSeats = table([[10, 5], [18]], { skip: true });
  W.applyCommand(twoSeats, { type: 'play', cardId: 10 });
  assert.equal(twoSeats.current, 0);
});

test('draw stacks survive saves, permit only twos, and use all remaining penalty cards', () => {
  let s = table([[0, 4], [13, 16, 19], [28, 32]], { drawTwo: true });
  W.applyCommand(s, { type: 'play', cardId: 0 });
  assert.deepEqual(W.legalActions(s).plays, [13]);
  assert.equal(W.applyCommand(s, { type: 'play', cardId: 19 }).error, 'illegal-card');
  W.applyCommand(s, { type: 'play', cardId: 13 });
  s = W.deserialize(W.serialize(s));
  assert.equal(s.drawDebt, 4);
  const taken = W.applyCommand(s, { type: 'draw' });
  assert.equal(s.hands[2].length, 6);
  assert.equal(taken.events[0].count, 4);
  assert.equal(s.drawDebt, 0);
  assert.equal(s.current, 0);
});

test('finishing on a two applies the debt before counting unchanged card points', () => {
  const s = table([[0], [13, 16]], { drawTwo: true });
  W.applyCommand(s, { type: 'play', cardId: 0 });
  assert.equal(s.winner, 0);
  assert.equal(s.hands[1].length, 4);
  assert.equal(s.score.total, s.hands[1].reduce((sum, card) => sum + W.cardPoints(card), 0));
});

test('Beginner spends a wild eight while Regular and Expert keep theirs', () => {
  const s = table([[6, 5, 7, 14], [18]], {});
  assert.equal(W.aiCommand(s, 3).cardId, 6);
  assert.notEqual(W.aiCommand(s, 1).cardId, 6);
  assert.notEqual(W.aiCommand(s, 2).cardId, 6);
});

test('two matches merge independently and the completed table cannot reappear', () => {
  const a = S.fresh(), b = S.fresh();
  const m = (id, scores, hand = 1) => ({
    id, hand, at: 19, tick: hand, target: 250, scores, difficulty: 3, state: W.serialize(W.newGame(15, { players: 2 })),
  });
  S.putMatch(a, m('m-alpha', [0, 0]));
  S.putMatch(b, m('m-beta', [45, 30], 2));
  S.putMatch(b, m('m-alpha', [32, 0], 2));
  const merged = S.merge(a, b);
  assert.deepEqual(merged.matches['m-alpha'].scores, [32, 0]);
  assert.deepEqual(merged.matches['m-beta'].scores, [45, 30]);
  S.putMatch(merged, { id: 'm-alpha', hand: 4, tick: 28, at: 50, closed: true });
  const reopened = S.merge(b, merged);
  assert.equal(reopened.matches['m-alpha'].closed, true);
  assert.equal(reopened.matches['m-beta'].closed, false);
});

test('history deduplicates a finished seat ledger and exports a bounded recent list', () => {
  const a = S.fresh(), b = S.fresh();
  const seats = [{ id: 'you', name: '' }, { id: 'rival-1', name: '' }];
  for (let i = 0; i < 15; i++) S.recordSeats(a, 'l-' + i, { at: i, mode: 'match', winner: i % 2, points: 20, seats });
  assert.equal(S.recordSeats(a, 'l-0', { at: 0, mode: 'match', winner: 0, points: 20, seats }), false);
  S.recordSeats(b, 'l-0', { at: 0, mode: 'match', winner: 0, points: 20, seats });
  const [you, rival] = S.seatStats(S.merge(a, b));
  assert.deepEqual([you.games, you.wins, you.points, you.recent.length], [15, 8, 160, 12]);
  assert.deepEqual([rival.games, rival.wins, rival.points], [15, 7, 140]);
});
