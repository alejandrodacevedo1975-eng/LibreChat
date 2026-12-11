// Prueba local de scripts/highlander/backup-mongo.sh y restore-mongo.sh con mongodump/mongorestore
// SIMULADOS (stubs en PATH). No se conecta a ninguna base real.
// Etiqueta: «real local sin IA» (ejecuta bash + node; requiere sha256sum).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../../../..');
const backup = path.join(root, 'scripts/highlander/backup-mongo.sh');
const restore = path.join(root, 'scripts/highlander/restore-mongo.sh');
const SECRET = 'clave-ultra-secreta-123';
const URI = `mongodb://usuario:${SECRET}@db.invalid:27017/LibreChat?authSource=admin`;

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-backup-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const common = `
const fs = require('fs');
const args = process.argv.slice(2);
const get = (k) => (args.find((a) => a.startsWith('--' + k + '=')) || '').split('=').slice(1).join('=');
fs.appendFileSync(process.env.STUB_ARGS, JSON.stringify(args) + '\\n');
const cfg = get('config');
const st = fs.statSync(cfg);
if ((st.mode & 0o077) !== 0) { console.error('config con permisos abiertos'); process.exit(9); }
if (!fs.readFileSync(cfg, 'utf8').includes('uri:')) process.exit(8);
console.error('connecting to ' + ${JSON.stringify(URI)});
if (process.env.STUB_FAIL) process.exit(4);
`;
  fs.writeFileSync(path.join(bin, 'mongodump'), `#!/usr/bin/env node
${common}
fs.writeFileSync(get('archive'), 'ARCHIVO-SIMULADO-' + get('db'));
console.error('done dumping ' + get('db') + '.users (3 documents)');
console.error('done dumping ' + get('db') + '.conversations (1 document)');
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'mongorestore'), `#!/usr/bin/env node
${common}
const to = get('nsTo').replace(/\\.\\*$/, '');
const n = process.env.STUB_MISMATCH ? 2 : 3;
console.error('finished restoring ' + to + '.users (' + n + ' documents, 0 failures)');
console.error('finished restoring ' + to + '.conversations (1 document, 0 failures)');
`, { mode: 0o755 });
  const env = { PATH: bin + ':' + process.env.PATH, STUB_ARGS: path.join(dir, 'args.log'), HOME: dir };
  return { dir, env };
}
const run = (script, args, env) => spawnSync('bash', [script, ...args], { env, encoding: 'utf8' });
const noSecret = (...texts) => texts.forEach((t) => assert.ok(!String(t).includes(SECRET), 'se filtró la credencial'));

test('sintaxis bash válida', () => {
  for (const s of [backup, restore]) assert.equal(spawnSync('bash', ['-n', s]).status, 0, s);
});

test('respaldo + restauración verificada en base nueva, sin filtrar la URI', () => {
  const { dir, env } = setup();
  const out = path.join(dir, 'respaldos');
  const status = path.join(dir, 'estado.json');
  const b = run(backup, ['--out', out], { ...env, MONGO_URI: URI, HIGHLANDER_BACKUP_STATUS_FILE: status });
  assert.equal(b.status, 0, b.stderr);
  noSecret(b.stdout, b.stderr);
  const archive = fs.readdirSync(out).find((f) => f.endsWith('.archive.gz'));
  assert.match(archive, /^LibreChat-\d{8}T\d{6}Z\.archive\.gz$/);
  const manifestPath = path.join(out, archive + '.manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  noSecret(JSON.stringify(manifest), fs.readFileSync(status, 'utf8'));
  assert.equal(manifest.database, 'LibreChat');
  assert.deepEqual(manifest.collections, [{ name: 'users', count: 3 }, { name: 'conversations', count: 1 }]);
  assert.match(manifest.sha256, /^[a-f0-9]{64}$/);
  assert.equal((fs.statSync(path.join(out, archive)).mode & 0o077), 0, 'archivo de respaldo privado');

  const r = run(restore, ['--archive', path.join(out, archive)], { ...env, RESTORE_MONGO_URI: URI, HIGHLANDER_BACKUP_STATUS_FILE: status });
  assert.equal(r.status, 0, r.stderr);
  noSecret(r.stdout, r.stderr);
  assert.match(r.stdout, /VERIFICADA en 'LibreChat_restore_\d{8}T\d{6}Z'/);
  const args = fs.readFileSync(env.STUB_ARGS, 'utf8');
  noSecret(args); // la URI nunca va en la línea de comandos
  assert.match(args, /--nsTo=LibreChat_restore_/);
  assert.ok(!args.includes('--drop'));
  assert.ok(JSON.parse(fs.readFileSync(status, 'utf8')).restoreVerifiedAt);
});

test('restaurar sobre la base original o con --drop exige --confirm exacto', () => {
  const { dir, env } = setup();
  const out = path.join(dir, 'r');
  assert.equal(run(backup, ['--out', out], { ...env, MONGO_URI: URI }).status, 0);
  const archive = path.join(out, fs.readdirSync(out).find((f) => f.endsWith('.archive.gz')));
  const e = { ...env, MONGO_URI: URI };
  let r = run(restore, ['--archive', archive, '--target-db', 'LibreChat'], e);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /SOBRESCRIBIR LibreChat/);
  r = run(restore, ['--archive', archive, '--drop'], e);
  assert.equal(r.status, 1);
  r = run(restore, ['--archive', archive, '--target-db', 'LibreChat', '--confirm', 'si'], e);
  assert.equal(r.status, 1);
  r = run(restore, ['--archive', archive, '--target-db', 'LibreChat', '--drop', '--confirm', 'SOBRESCRIBIR LibreChat'], e);
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(env.STUB_ARGS, 'utf8'), /--drop/);
});

test('archivo alterado: falla por sha256 antes de restaurar', () => {
  const { dir, env } = setup();
  const out = path.join(dir, 'r');
  run(backup, ['--out', out], { ...env, MONGO_URI: URI });
  const archive = path.join(out, fs.readdirSync(out).find((f) => f.endsWith('.archive.gz')));
  fs.appendFileSync(archive, 'X');
  const before = fs.readFileSync(env.STUB_ARGS, 'utf8').trim().split('\n').length;
  const r = run(restore, ['--archive', archive], { ...env, MONGO_URI: URI });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /sha256 no coincide/);
  assert.equal(fs.readFileSync(env.STUB_ARGS, 'utf8').trim().split('\n').length, before, 'no llamó a mongorestore');
});

test('conteos distintos: salida 3 e informe con ok=false', () => {
  const { dir, env } = setup();
  const out = path.join(dir, 'r');
  run(backup, ['--out', out], { ...env, MONGO_URI: URI });
  const archive = path.join(out, fs.readdirSync(out).find((f) => f.endsWith('.archive.gz')));
  const r = run(restore, ['--archive', archive], { ...env, MONGO_URI: URI, STUB_MISMATCH: '1' });
  assert.equal(r.status, 3);
  const report = fs.readdirSync(out).find((f) => f.includes('.restore-'));
  const body = JSON.parse(fs.readFileSync(path.join(out, report), 'utf8'));
  assert.equal(body.ok, false);
  assert.deepEqual(body.collections.find((c) => c.name === 'users'), { name: 'users', expected: 3, restored: 2, failures: 0, ok: false });
});

test('errores: sin MONGO_URI, mongodump falla (log redactado), base inválida', () => {
  const { dir, env } = setup();
  let r = run(backup, ['--out', dir], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /MONGO_URI/);
  r = run(backup, ['--out', path.join(dir, 'f')], { ...env, MONGO_URI: URI, STUB_FAIL: '1' });
  assert.equal(r.status, 2);
  noSecret(r.stdout, r.stderr);
  assert.match(r.stderr, /\[OCULTO\]/);
  assert.equal(fs.readdirSync(path.join(dir, 'f')).length, 0, 'no deja archivo parcial');
  r = run(backup, ['--out', dir, '--db', 'mala;base'], { ...env, MONGO_URI: URI });
  assert.equal(r.status, 1);
  r = run(backup, ['--out', dir], { ...env, MONGO_URI: 'mongodb://h:27017/' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /use --db/);
});
