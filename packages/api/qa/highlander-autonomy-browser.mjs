import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { buildWeb } from '../src/highlander/autonomy/web.mts';

const run = promisify(execFile);

test('Chrome enforces the same iframe isolation and rejects unapproved inline script', async (t) => {
  const chrome = process.env.HIGHLANDER_TEST_CHROME;
  assert.ok(chrome, 'HIGHLANDER_TEST_CHROME must point to Chrome');
  const directory = await mkdtemp('/tmp/highlander-browser-');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const parent = join(directory, 'parent.html');
  const component = await readFile(
    new URL('../../../client/src/components/Chat/Input/HighlanderAutonomy.tsx', import.meta.url), 'utf8',
  );
  assert.match(component, /sandbox="allow-scripts"/);
  assert.doesNotMatch(component, /allow-same-origin/);
  assert.match(component, /referrerPolicy="no-referrer"/);
  const html = buildWeb({ title: 'Counter' }).replace(
    '</html>', '<script>parent.postMessage("unsafe-script-executed","*")</script></html>',
  );
  const quoted = JSON.stringify(html).replace(/</g, '\\u003c');
  await writeFile(parent, `<!doctype html><body><script>
    window.addEventListener('message', () => document.body.dataset.unsafe = 'yes');
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.addEventListener('load', () => {
      try { void frame.contentWindow.document; document.body.dataset.isolation = 'failed'; }
      catch { document.body.dataset.isolation = 'passed'; }
    });
    frame.srcdoc = ${quoted};
    document.body.append(frame);
  </script></body>`);
  const { stdout } = await run(chrome, [
    '--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking',
    '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND', '--no-first-run',
    '--user-data-dir=' + join(directory, 'profile'), '--virtual-time-budget=2000',
    '--dump-dom', pathToFileURL(parent).href,
  ], { timeout: 20_000, maxBuffer: 128_000 });
  assert.match(stdout, /<body data-isolation="passed">/);
  assert.doesNotMatch(stdout, /<body[^>]*data-unsafe/);
});
