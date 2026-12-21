'use strict';

const test = require('node:test');
const assert = require('node:assert');

const logic = require('../html_ui/efb_ui/efb_apps/SimRateApp/SimRateApp.js');

test('LADDER is exactly 1x, 2x and 4x', () => {
  assert.deepStrictEqual(logic.LADDER, [1, 2, 4]);
  assert.strictEqual(logic.DEFAULT_INDEX, 0);
});

test('presetIndex finds a preset, tolerating float noise', () => {
  assert.strictEqual(logic.presetIndex(1), 0);
  assert.strictEqual(logic.presetIndex(2), 1);
  assert.strictEqual(logic.presetIndex(4.0000001), 2);
});

test('presetIndex never snaps a rate that is not a preset', () => {
  for (const rate of [0.25, 0.5, 3, 8, 16, 128]) {
    assert.strictEqual(logic.presetIndex(rate), -1);
  }
});

test('presetIndex reports -1 when there is no usable rate', () => {
  assert.strictEqual(logic.presetIndex(0), -1);
  assert.strictEqual(logic.presetIndex(-2), -1);
  assert.strictEqual(logic.presetIndex(NaN), -1);
  assert.strictEqual(logic.presetIndex(Infinity), -1);
  assert.strictEqual(logic.presetIndex(undefined), -1);
});

test('formatRate renders the multiplication sign and trims noise', () => {
  assert.strictEqual(logic.formatRate(0.25), '0.25×');
  assert.strictEqual(logic.formatRate(0.5), '0.5×');
  assert.strictEqual(logic.formatRate(1), '1×');
  assert.strictEqual(logic.formatRate(16), '16×');
  assert.strictEqual(logic.formatRate(1.0001), '1×');
});

test('formatRate renders an em dash when there is no usable rate', () => {
  assert.strictEqual(logic.formatRate(NaN), '—');
  assert.strictEqual(logic.formatRate(0), '—');
});

test('an idle state asks for nothing', () => {
  const result = logic.advance(logic.createState(), 1, 16);
  assert.strictEqual(result.action, null);
  assert.strictEqual(result.status, 'idle');
  assert.strictEqual(result.state.targetIndex, null);
});

test('requestRate ignores an index off the ladder', () => {
  const state = logic.createState();
  assert.strictEqual(logic.requestRate(state, -1), state);
  assert.strictEqual(logic.requestRate(state, 3), state);
});

test('requesting the rate already running finishes without an event', () => {
  const state = logic.requestRate(logic.createState(), 0); // 1x
  const result = logic.advance(state, 1, 16);
  assert.strictEqual(result.action, null);
  assert.strictEqual(result.status, 'idle');
  assert.strictEqual(result.state.targetIndex, null);
});

test('a request above the current rate fires INCR, below fires DECR', () => {
  const up = logic.advance(logic.requestRate(logic.createState(), 2), 1, 16);
  assert.strictEqual(up.action, 'INCR');
  assert.strictEqual(up.status, 'adjusting');

  const down = logic.advance(logic.requestRate(logic.createState(), 1), 4, 16);
  assert.strictEqual(down.action, 'DECR');
});

test('after firing, it waits for the sim instead of firing again', () => {
  let state = logic.requestRate(logic.createState(), 2); // 4x
  let result = logic.advance(state, 1, 16);
  assert.strictEqual(result.action, 'INCR');

  // Rate has not moved yet and the budget has not run out: stay quiet.
  result = logic.advance(result.state, 1, 100);
  assert.strictEqual(result.action, null);
  assert.strictEqual(result.status, 'adjusting');

  // The sim reacted: step again toward the target.
  result = logic.advance(result.state, 2, 16);
  assert.strictEqual(result.action, 'INCR');

  // Target reached.
  result = logic.advance(result.state, 4, 16);
  assert.strictEqual(result.action, null);
  assert.strictEqual(result.status, 'idle');
  assert.strictEqual(result.state.targetIndex, null);
});

test('a stalled sim gets one retry, then the request is abandoned', () => {
  let state = logic.requestRate(logic.createState(), 2); // 4x
  let result = logic.advance(state, 1, 16);
  assert.strictEqual(result.action, 'INCR');

  // First budget expires with no movement -> one retry.
  result = logic.advance(result.state, 1, logic.WAIT_BUDGET_MS);
  assert.strictEqual(result.action, 'INCR');
  assert.strictEqual(result.status, 'adjusting');

  // Second budget expires with no movement -> give up and report it.
  result = logic.advance(result.state, 1, logic.WAIT_BUDGET_MS);
  assert.strictEqual(result.action, null);
  assert.strictEqual(result.status, 'refused');
  assert.strictEqual(result.state.targetIndex, null);
});

test('a refusal stays on screen until the next request', () => {
  let state = logic.requestRate(logic.createState(), 2);
  let result = logic.advance(state, 1, 16);
  result = logic.advance(result.state, 1, logic.WAIT_BUDGET_MS);
  result = logic.advance(result.state, 1, logic.WAIT_BUDGET_MS);
  assert.strictEqual(result.status, 'refused');

  result = logic.advance(result.state, 1, 16);
  assert.strictEqual(result.status, 'refused');

  const retry = logic.advance(logic.requestRate(result.state, 1), 1, 16);
  assert.strictEqual(retry.status, 'adjusting');
});

test('movement resets the stall count', () => {
  let state = logic.requestRate(logic.createState(), 2); // 4x
  let result = logic.advance(state, 1, 16);
  result = logic.advance(result.state, 1, logic.WAIT_BUDGET_MS); // stall 1, retry
  result = logic.advance(result.state, 2, 16);                   // it moved
  assert.strictEqual(result.state.stalls, 0);
  result = logic.advance(result.state, 2, logic.WAIT_BUDGET_MS); // stall 1 again
  assert.strictEqual(result.action, 'INCR');
  assert.strictEqual(result.status, 'adjusting');
});

test('losing the rate entirely abandons the request quietly', () => {
  const state = logic.requestRate(logic.createState(), 2);
  const result = logic.advance(state, NaN, 16);
  assert.strictEqual(result.action, null);
  assert.strictEqual(result.status, 'idle');
  assert.strictEqual(result.state.targetIndex, null);
});

test('advance does not mutate the state it is given', () => {
  const state = logic.requestRate(logic.createState(), 2);
  const snapshot = JSON.stringify(state);
  logic.advance(state, 1, 16);
  assert.strictEqual(JSON.stringify(state), snapshot);
});

/** The sim's own rungs, wider than the presets the panel offers. */
const SIM_RATES = [0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128];

/**
 * A stand-in for the sim: key events move the rate along its rungs, but the
 * reported rate only catches up on the following tick, like the real SimVar.
 */
function fakeSim(startRate, options) {
  const opts = options || {};
  let reported = startRate;
  let pending = startRate;
  return {
    events: [],
    getRate() {
      const value = reported;
      reported = pending;
      return value;
    },
    fireEvent(name) {
      this.events.push(name);
      if (opts.ignoreEvents) {
        return;
      }
      const index = SIM_RATES.indexOf(pending);
      const next = name === 'K:SIM_RATE_INCR' ? index + 1 : index - 1;
      const clampIndex = SIM_RATES.indexOf(opts.maxRate || 128);
      pending = SIM_RATES[Math.max(0, Math.min(clampIndex, next))];
    }
  };
}

function run(controller, sim, ticks) {
  let last = null;
  for (let i = 0; i < ticks; i++) {
    last = controller.tick(16);
  }
  return last;
}

test('the controller walks the sim to the requested rate', () => {
  const sim = fakeSim(1);
  const controller = logic.createController(sim);
  controller.request(2); // 4x
  const snapshot = run(controller, sim, 12);
  assert.strictEqual(snapshot.rate, 4);
  assert.strictEqual(snapshot.index, 2);
  assert.strictEqual(snapshot.status, 'idle');
  assert.deepStrictEqual(sim.events, [
    'K:SIM_RATE_INCR', 'K:SIM_RATE_INCR'
  ]);
});

test('the controller walks downward too', () => {
  const sim = fakeSim(16);
  const controller = logic.createController(sim);
  controller.request(0); // 1x
  const snapshot = run(controller, sim, 16);
  assert.strictEqual(snapshot.rate, 1);
  assert.deepStrictEqual(sim.events, [
    'K:SIM_RATE_DECR', 'K:SIM_RATE_DECR', 'K:SIM_RATE_DECR', 'K:SIM_RATE_DECR'
  ]);
});

test('the controller climbs back from a rate below every preset', () => {
  const sim = fakeSim(0.25);
  const controller = logic.createController(sim);
  assert.strictEqual(controller.tick(16).index, -1);
  controller.request(0); // 1x
  const snapshot = run(controller, sim, 12);
  assert.strictEqual(snapshot.rate, 1);
  assert.strictEqual(snapshot.index, 0);
  assert.deepStrictEqual(sim.events, ['K:SIM_RATE_INCR', 'K:SIM_RATE_INCR']);
});

test('the controller stops at the sim cap and reports the refusal', () => {
  const sim = fakeSim(1, { maxRate: 2 }); // sim will not go above 2x
  const controller = logic.createController(sim);
  controller.request(2); // 4x
  let snapshot = null;
  for (let i = 0; i < 200; i++) {
    snapshot = controller.tick(16);
  }
  assert.strictEqual(snapshot.rate, 2);
  assert.strictEqual(snapshot.status, 'refused');
});

test('the controller fires nothing when the sim ignores everything', () => {
  const sim = fakeSim(1, { ignoreEvents: true });
  const controller = logic.createController(sim);
  controller.request(2);
  let snapshot = null;
  for (let i = 0; i < 100; i++) {
    snapshot = controller.tick(16);
  }
  assert.strictEqual(snapshot.status, 'refused');
  assert.strictEqual(sim.events.length, logic.MAX_STALLS);
});

test('the controller reports rate changes it did not cause', () => {
  const sim = fakeSim(1);
  const controller = logic.createController(sim);
  assert.strictEqual(controller.tick(16).rate, 1);

  sim.fireEvent('K:SIM_RATE_INCR'); // stands in for a keybind press
  sim.events.length = 0;
  controller.tick(16);
  const snapshot = controller.tick(16);
  assert.strictEqual(snapshot.rate, 2);
  assert.strictEqual(snapshot.index, 1);
  assert.deepStrictEqual(sim.events, []);
});
