import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildWeb } from '../src/highlander/autonomy/web.mts';
import { dumpOfflineDom } from './highlander-autonomy-chromium.mjs';

test('the BUILDER preview renders an isolated iframe inside its dialog', async () => {
  const input = new URL('../../../client/src/components/Chat/Input/', import.meta.url);
  const [autonomy, preview] = await Promise.all([
    readFile(new URL('HighlanderAutonomy.tsx', input), 'utf8'),
    readFile(new URL('HighlanderBuilderPreview.tsx', input), 'utf8'),
  ]);
  assert.match(autonomy, /<HighlanderBuilderPreview\b/);
  const iframe = preview.match(/<iframe\b[\s\S]*?\/>/)?.[0] ?? '';
  assert.match(iframe, /sandbox="allow-scripts"/);
  assert.doesNotMatch(iframe, /allow-same-origin/);
  assert.match(iframe, /referrerPolicy="no-referrer"/);
  assert.match(iframe, /srcDoc=\{html\}/);
});

test('Chromium enforces the iframe isolation and rejects unapproved inline script', async () => {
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
