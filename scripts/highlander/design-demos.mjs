import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { bundle, compile, interpret } from '../../packages/api/src/highlander/autonomy/project.mts';

export const demos = [
  ['hotel', 'Sitio para un hotel de lujo llamado Casa Albor'],
  ['jewelry', 'Sitio para una joyería elegante llamada Atelier Orla'],
  ['services', 'Web de servicios profesionales llamada Meridiano Estudio; servicios: Estrategia operativa,Transformación y cambio,Dirección de proyectos'],
];

export const sectorDemos = [
  ['restaurant', 'Restaurante llamado Brasa Serena'],
  ['realty', 'Inmobiliaria llamada Umbral Propiedades'],
  ['commerce', 'Comercio electrónico con carrito llamado Línea Norte; productos: Bolsa Lino=28,Camisa Alba=64,Cuaderno Niebla=16'],
  ['technology', 'Empresa tecnológica llamada Órbita Flujo'],
  ['portfolio', 'Portafolio profesional llamado Estudio Pliego'],
];

export function instrumentDesign(html, width) {
  const probe = `addEventListener('load', () => {
    const skip = document.querySelector('.skip');
    skip.focus();
    const destination = document.querySelector(skip.getAttribute('href'));
    const image = document.querySelector('.hero-media img');
    const details = document.querySelector('.collection details:not([open]) summary');
    details?.click();
    const cart = document.querySelector('[data-price]');
    cart?.click();
    const metrics = {
      width: innerWidth,
      noOverflow: document.documentElement.scrollWidth <= innerWidth,
      focus: document.activeElement === skip && skip.getBoundingClientRect().top >= 0,
      destination: destination === document.querySelector('main'),
      image: image ? image.complete && image.naturalWidth > 0 && Boolean(image.alt) :
        Boolean(document.querySelector('.system-art[aria-hidden]')),
      interaction: (!details || details.parentElement.open) &&
        (!cart || document.querySelector('#cart-total').textContent === cart.dataset.price),
      seo: document.title.length > 0 && Boolean(document.querySelector('meta[name=description]').content),
    };
    document.body.dataset.designCheck = metrics.width === ${width} &&
      Object.entries(metrics).every(([name, value]) => name === 'width' || value) ? 'pass' : 'fail';
    document.body.dataset.designMetrics = JSON.stringify(metrics);
  });`;
  const hash = createHash('sha256').update(probe).digest('base64');
  return html.replace(/script-src '[^']+'/, (directive) => directive + " 'sha256-" + hash + "'")
    .replace('</body>', () => '<script>' + probe + '</script></body>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('Specify an output directory');
  const directory = resolve(process.argv[2]);
  await mkdir(directory, { recursive: true });
  for (const [sector, instruction] of [...demos, ...sectorDemos]) {
    const plan = interpret(instruction);
    const html = bundle(plan, compile(plan));
    await writeFile(join(directory, sector + '.html'), html);
    if (process.argv.includes('--probes')) {
      for (const width of [360, 768, 1440]) {
        await writeFile(join(directory, sector + '-' + width + '-probe.html'), instrumentDesign(html, width));
      }
    }
  }
}
