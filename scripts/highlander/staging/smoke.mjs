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

const otherEmail = 'highlander-outsider@synthetic.test';
const otherPassword = randomBytes(24).toString('hex');
requireStatus(await request('/api/auth/register', {
  method: 'POST',
  body: { email: otherEmail, name: 'Synthetic Outsider', password: otherPassword, confirm_password: otherPassword },
}), [200, 201], 'outsider registration');
const outsiderLogin = await request('/api/auth/login', {
  method: 'POST', body: { email: otherEmail, password: otherPassword },
});
requireStatus(outsiderLogin, [200], 'outsider login');
const { token: outsider } = await outsiderLogin.json();
assert.ok(typeof outsider === 'string' && outsider !== token);
const commandPath = '/api/admin/highlander-guard/command';
requireStatus(await request(commandPath, { token: outsider }), [403], 'outsider COMMAND');
requireStatus(await request(commandPath + '/interpret', {
  token: outsider, method: 'POST', body: { instruction: 'Asigna a BUILDER: Crea una página' },
}), [403], 'outsider interpretation');
requireStatus(await request(commandPath, {
  token: outsider, method: 'POST',
  body: { action: 'decide', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', approved: true },
}), [403], 'outsider approval');
requireStatus(await request(commandPath + '/missions', { token: outsider }), [403], 'outsider missions');
requireStatus(await request(commandPath + '/reports/2026-12-10', { token: outsider }), [403], 'outsider report');

const ownerConfig = await request('/api/config', { token });
const outsiderConfig = await request('/api/config', { token: outsider });
requireStatus(ownerConfig, [200], 'owner startup config');
requireStatus(outsiderConfig, [200], 'outsider startup config');
assert.equal((await ownerConfig.json()).highlanderCommand, true);
assert.equal((await outsiderConfig.json()).highlanderCommand, false);
const missions = await request(commandPath + '/missions', { token });
requireStatus(missions, [200], 'owner missions while queue disabled');
assert.equal((await missions.json()).missions, null);
requireStatus(await request(commandPath + '/missions', {
  token, method: 'POST',
  body: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', agents: ['builder'], instruction: 'Fixture' },
}), [503], 'owner queue disabled');

const isolation = `
  test "$(stat -c %a /var/lib/highlander/command)" = 700
  test "$(stat -c %a /var/lib/highlander/queue)" = 700
  test ! -e /var/run/docker.sock
  test "$MONGO_URI" = "mongodb://mongo:27017/highlander_command_staging"
  test "$HIGHLANDER_ENGINEERING_QUEUE_ENABLED" = false
  test ! -e "$HIGHLANDER_COMMAND_SUPERVISOR_GRANT"
  test -z "\${OPENAI_API_KEY:-}"
  test -z "\${GROQ_API_KEY:-}"
  test -z "\${OPENROUTER_KEY:-}"
  test -z "\${MUAPI_API_KEY:-}"
`;
execFileSync('docker', [...compose, 'exec', '-T', '--user', 'node', 'app', 'sh', '-ec', isolation]);
console.log('Owner-only CITY flag, closed queue and private staging directories verified.');
