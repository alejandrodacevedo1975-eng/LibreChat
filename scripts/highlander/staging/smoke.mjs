import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const origin = 'http://127.0.0.1:13080';
const internal = process.env.HIGHLANDER_STAGING_INTERNAL_SMOKE === 'true';
const compose = ['compose', '-f', 'scripts/highlander/staging/compose.yaml'];
const internalRequest = `
  import { readFileSync } from 'node:fs';
  const { path, options } = JSON.parse(readFileSync(0, 'utf8'));
  const response = await fetch('http://127.0.0.1:3080' + path, {
    ...options, signal: AbortSignal.timeout(8000),
  });
  process.stdout.write(JSON.stringify({ status: response.status, body: await response.text() }));
`;
const password = randomBytes(24).toString('hex');
const email = 'highlander-staging@synthetic.test';
async function request(path, { method = 'GET', token, body } = {}) {
  const options = {
    method, redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Origin: origin, ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  };
  if (!internal) return fetch(origin + path, options);
  const output = execFileSync('docker', [...compose, 'exec', '-T', 'app', 'node', '--input-type=module', '-e', internalRequest],
    { input: JSON.stringify({ path, options }), encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
  const result = JSON.parse(output);
  return { status: result.status, json: () => JSON.parse(result.body) };
}
function requireStatus(response, expected, label) {
  assert.ok(expected.includes(response.status), label + ' returned HTTP ' + response.status);
}
async function waitFor(path, options) {
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      const response = await request(path, options);
      if (response.status === 200) return response;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error('Staging did not return HTTP 200 for ' + path);
}
await waitFor('/health');
const registration = await request('/api/auth/register', {
  method: 'POST', body: { email, name: 'Synthetic Staging', password, confirm_password: password },
});
requireStatus(registration, [200, 201], 'registration');
const login = await request('/api/auth/login', { method: 'POST', body: { email, password } });
requireStatus(login, [200], 'login');
const { token, user } = await login.json();
assert.ok(typeof token === 'string' && token.length > 40, 'missing JWT');
const id = user?.id ?? user?._id;
assert.match(id, /^[a-f0-9]{24}$/i, 'missing synthetic owner ID');
requireStatus(await request('/api/user', { token }), [200], 'authenticated identity');
requireStatus(await request('/api/user'), [401], 'unauthenticated identity');

const env = process.env.HIGHLANDER_STAGING_ENV;
assert.ok(env?.startsWith('/'));
await appendFile(env, '\nHIGHLANDER_COMMAND_ENABLED=true\nHIGHLANDER_COMMAND_OWNER_ID=' + id + '\n');
execFileSync('docker', [...compose, 'up', '-d', '--no-deps', 'app']);
const command = await waitFor('/api/admin/highlander-guard/command', { token });
assert.equal((await command.json()).budgetMicroUsd, 0);
console.log('Synthetic registration, login, session continuity and owner COMMAND verified.');
