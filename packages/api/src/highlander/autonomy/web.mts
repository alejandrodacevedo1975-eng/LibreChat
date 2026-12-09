import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';

const css = 'body{font:1rem system-ui,sans-serif;max-width:36rem;margin:2rem auto;padding:1rem}button{padding:.5rem 1rem}';
const script = "let count=0;document.querySelector('button').addEventListener('click',()=>{document.querySelector('output').textContent=String(++count);});";
const hash = (content: string) => "'sha256-" + createHash('sha256').update(content).digest('base64') + "'";
const csp = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  'style-src ' + hash(css),
  'script-src ' + hash(script),
].join('; ');

export function planWeb(instruction: string) {
  const title = instruction.trim().replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120);
  if (!title) throw new Error('invalid_instruction');
  return { title };
}

export function buildWeb({ title }: ReturnType<typeof planWeb>) {
  const entities: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  };
  const escaped = title.replace(/[&<>"']/g, (char) => entities[char]);
  return [
    '<!doctype html><html lang="en"><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escaped}</title><style>${css}</style>`,
    `<main><h1>${escaped}</h1><button type="button">+1</button> <output>0</output></main>`,
    `<script>${script}</script></html>`,
  ].join('\n');
}

export function verifyWeb(plan: ReturnType<typeof planWeb>, html: string) {
  if (html !== buildWeb(plan)) return false;
  // Execute the checked-in script only, with a synthetic DOM and a bounded runtime.
  const harness = `
    const output = { textContent: '0' };
    let click;
    const document = { querySelector: (selector) => selector === 'output' ? output : {
      addEventListener: (event, listener) => { if (event === 'click') click = listener; }
    } };
    ${script}
    click(); click(); output.textContent;
  `;
  return runInNewContext(harness, Object.create(null), {
    timeout: 100,
    contextCodeGeneration: { strings: false, wasm: false },
  }) === '2';
}
