import test from 'node:test';
import assert from 'node:assert/strict';
import { advance, flap, newFlight } from '../src/flight-engine.js';

function fly(game, frames, dt = 1 / 120) {
  for (let i = 0; i < frames; i++) advance(game, dt, () => 0.5);
}

test('the book waits for input, crashes into a stack and can start a fresh flight', () => {
  const game = newFlight();
  fly(game, 200);
  assert.deepEqual(game, newFlight());
  flap(game);
  fly(game, 200);
  assert.equal(game.state, 'over');
  const distance = game.distance;
  fly(game, 100);
  assert.equal(game.distance, distance);
  flap(game);
  const fresh = newFlight();
  flap(fresh);
  assert.deepEqual(game, fresh);
});

test('stars score only once, including at lower frame rates', () => {
  for (const hz of [30, 60, 120]) {
    const game = newFlight();
    for (let i = 0; i < 2; i++) {
      flap(game);
      fly(game, hz * 0.6, 1 / hz);
    }
    assert.equal(game.score, 1);
    assert.equal(game.route[0].collected, true);
    flap(game);
    fly(game, hz * 0.4, 1 / hz);
    assert.equal(game.state, 'playing');
    assert.equal(game.score, 1);
  }
});

test('slow rendering during a load caps the physics step', () => {
  const blocked = newFlight(), normal = newFlight();
  flap(blocked);
  flap(normal);
  fly(blocked, 1, 5);
  fly(normal, 1, 0.1);
  assert.deepEqual(blocked, normal);
});
