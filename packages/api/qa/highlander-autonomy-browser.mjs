import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildWeb } from '../src/highlander/autonomy/web.mts';
import { dumpOfflineDom } from './highlander-autonomy-chromium.mjs';

test('Chromium enforces the iframe isolation and rejects unapproved inline script', async () => {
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
  const stdout = await dumpOfflineDom( `<!doctype html><body><script>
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
  assert.match(stdout, /<body data-isolation="passed">/);
  assert.doesNotMatch(stdout, /<body[^>]*data-unsafe/);

  // Observe a synchronous DOM write as well, independent of postMessage delivery timing.
  const cspFixture = buildWeb({ title: 'Counter' }).replace(
    '</html>', '<script>document.body.dataset.unsafe = "yes"</script></html>',
  );
  const cspDom = await dumpOfflineDom(cspFixture);
  assert.match(cspDom, /<h1>Counter<\/h1>/);
  assert.doesNotMatch(cspDom, /<body[^>]*data-unsafe/);
});
