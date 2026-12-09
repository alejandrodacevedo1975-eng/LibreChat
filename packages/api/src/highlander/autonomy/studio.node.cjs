const test = require('node:test');
const assert = require('node:assert/strict');
const { createStudioPlanner } = require('./studio.mts');
const {
  planCreativeRequest,
} = require('../../../../../api/server/services/Highlander/creativeRequest');

const principal = { user: 'owner', tenant: 'sandbox', blocked: false };
const signal = new AbortController().signal;
const policy = {
  enabled: true,
  kinds: ['image_edit', 'video'],
  maxSeconds: 10,
  clipSeconds: [5],
  maxScenes: 2,
  allowMultiScene: true,
};

test('plans a video with server-approved durations and leaves execution disabled', async () => {
  const plan = createStudioPlanner({ policy, planCreativeRequest });
  const result = await plan({ kind: 'video', prompt: 'Un paisaje', seconds: 10 }, principal, signal);

  assert.equal(result.status, 'requires_quote');
  assert.equal(result.execution, 'disabled');
  assert.deepEqual(result.plan.scenes, [
    { number: 1, seconds: 5 },
    { number: 2, seconds: 5 },
  ]);
  assert.equal(result.plan.requiresConfirmation, true);
  assert.deepEqual(await plan({ kind: 'video', prompt: 'Un paisaje', seconds: 7 }, principal, signal), {
    status: 'unsupported_duration',
    execution: 'disabled',
  });
});

test('requires server-verified ownership before returning an attachment plan', async (t) => {
  const canUseReference = t.mock.fn(async ({ user }, referenceId) =>
    user === 'owner' && referenceId === 'synthetic-image',
  );
  const plan = createStudioPlanner({ policy, planCreativeRequest, canUseReference });
  const request = {
    kind: 'image_edit',
    prompt: 'Cambiar el fondo',
    referenceId: 'synthetic-image',
  };

  assert.deepEqual(await plan(request, { ...principal, user: 'other' }, signal), {
    status: 'reference_unavailable',
    execution: 'disabled',
  });
  assert.equal((await plan(request, principal, signal)).status, 'requires_quote');
  assert.deepEqual(canUseReference.mock.calls[1].arguments, [
    principal,
    request.referenceId,
    signal,
  ]);
});

test('rejects blocked principals and an aborted job before calling the planner', async (t) => {
  const planner = t.mock.fn(planCreativeRequest);
  const plan = createStudioPlanner({ policy, planCreativeRequest: planner });
  const request = { kind: 'video', prompt: 'Un paisaje', seconds: 10 };

  assert.deepEqual(await plan(request, { ...principal, blocked: true }, signal), {
    status: 'forbidden',
    execution: 'disabled',
  });
  await assert.rejects(plan(request, principal, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(planner.mock.callCount(), 0);
});
