const test = require('node:test');
const assert = require('node:assert/strict');
const { spendPaused } = require('../spendPause');
const store = (blocked) => () => ({ spendControl: { spendBlocked: async () => ({ blocked }) } });
test('spend gate: off by flag, follows kill switch, fails closed', async () => {
  assert.equal(await spendPaused({}, store(true)), false);
  assert.equal(await spendPaused({ HIGHLANDER_SPEND_GATE_ENABLED: 'true' }, store(true)), true);
  assert.equal(await spendPaused({ HIGHLANDER_SPEND_GATE_ENABLED: 'true' }, store(false)), false);
  assert.equal(await spendPaused({ HIGHLANDER_SPEND_GATE_ENABLED: 'true' }, () => { throw new Error('db'); }), true);
});
