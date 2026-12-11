import { createHash } from 'node:crypto';
import { isDesignId, selectDesign } from './design/catalog.mts';
import { designDirections, selectDirection } from './design/experiences.mts';
import type { DesignDirection } from './design/experiences.mts';
import { designProject } from './design/render.mts';
import type { DesignId } from './design/catalog.mts';

const sections = ['intro', 'catalog', 'cart', 'calculator', 'services', 'contact'] as const;
export type Section = (typeof sections)[number];
export type ProjectPlan = {
  title: string;
  design?: DesignId;
  designDirection?: DesignDirection;
  theme: 'ocean' | 'forest' | 'plum';
  sections: Section[];
  products: { name: string; price: number }[];
  services: string[];
};
export type ProjectFiles = { 'index.html': string; 'style.css': string; 'app.js': string };
export type Diagnostic = 'manifest_mismatch' | 'missing_required_section' | 'build_error';

const stylesheet = '<link rel="stylesheet" href="./style.css">';
const scriptTag = '<script src="./app.js" defer></script>';

const colors = { ocean: '#164b83', forest: '#17624a', plum: '#67246f' };
const escape = (value: string) => {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, (char) => entities[char]);
};

const MAX_PRICE = 100_000_000;
/** Products typed in the chat stay at 12; a stored project catalog may supply up to 60. */
export const MAX_CATALOG_PRODUCTS = 60;

/** Colombian peso style thousands separator, independent of the server locale data. */
const formatPrice = (price: number): string => String(price).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function validatePlan(candidate: unknown): candidate is ProjectPlan {
  if (!candidate || typeof candidate !== 'object') return false;
  const plan = candidate as ProjectPlan;
  return typeof plan.title === 'string' && plan.title.trim().length > 0 && plan.title.length <= 100 &&
    (plan.design === undefined || isDesignId(plan.design)) &&
    (plan.designDirection === undefined || (!!plan.design && designDirections.includes(plan.designDirection))) && Object.keys(colors).includes(plan.theme) && Array.isArray(plan.sections) &&
    plan.sections.length > 0 && plan.sections.length <= sections.length &&
    new Set(plan.sections).size === plan.sections.length &&
    plan.sections.every((section) => sections.includes(section)) &&
    (!plan.sections.includes('cart') || plan.sections.includes('catalog')) &&
    Array.isArray(plan.products) && plan.products.length <= MAX_CATALOG_PRODUCTS &&
    plan.products.every((product) => product && typeof product.name === 'string' &&
      product.name.trim().length > 0 && product.name.length <= 60 &&
      Number.isInteger(product.price) && product.price > 0 && product.price <= MAX_PRICE) &&
    Array.isArray(plan.services) && plan.services.length <= 12 &&
    plan.services.every((service) => typeof service === 'string' && service.trim().length > 0 && service.length <= 60);

}

export function interpret(instruction: string, previous?: ProjectPlan): ProjectPlan {
  const text = instruction.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const title = /(?:llamad[ao]|t[ií]tulo|named)\s*[: ]\s*["«]?([^"»\n.,;]+)/iu.exec(instruction)?.[1]?.trim();
  const design = selectDesign(text) ?? previous?.design;
  const designDirection = design ? selectDirection(text) ?? previous?.designDirection : undefined;
  const selected = new Set<Section>(previous?.sections ?? ['intro']);
  if (design === 'commerce' || /tienda|catalogo|shop|store/.test(text)) selected.add('catalog');
  if (/carrito|cart/.test(text)) { selected.add('catalog'); selected.add('cart'); }
  if (/calculadora|calculator|cientifica/.test(text)) selected.add('calculator');
  if (design === 'services' || /servicios/.test(text) || (!design && /empresa|empresarial|business/.test(text))) {
    selected.add('services');
  }
  if (/contacto|contact/.test(text)) selected.add('contact');
  const theme = /verde|green/.test(text) ? 'forest' :
    /morado|purple/.test(text) ? 'plum' : /azul|blue/.test(text) ? 'ocean' : previous?.theme ?? 'ocean';
  const products = /(?:productos|products)\s*:\s*([^;\n]+)/iu.exec(instruction)?.[1]
    .split(',').slice(0, 12).flatMap((item) => {
      const match = /^\s*([^=]{1,60})=\s*\$?\s*(\d{1,3}(?:\.\d{3})+|\d{1,9})\s*$/.exec(item);
      const price = match ? Number(match[2].replace(/\./g, '')) : 0;
      if (!match || !match[1].trim() || price < 1 || price > MAX_PRICE) return [];
      return [{ name: match[1].trim(), price }];
    });
  const services = /(?:servicios|services)\s*:\s*([^;\n]+)/iu.exec(instruction)?.[1]
    .split(',').slice(0, 12).map((item) => item.trim().slice(0, 60)).filter(Boolean);
  return {
    ...(design ? { design } : {}),
    ...(designDirection ? { designDirection } : {}),
    products: products?.length ? products : previous?.products ?? [
      { name: 'Cuaderno', price: 12 }, { name: 'Lámpara', price: 25 },
    ],
    services: services?.length ? services : previous?.services ?? ['Consultoría', 'Soporte'],
    title: (title || previous?.title || instruction).trim().slice(0, 100),
    theme,
    sections: [...selected],
  };
}

const markup: Record<Section, string> = {
  intro: '<section><h2>Bienvenido</h2><p>Explora la aplicación.</p></section>',
  catalog: '',
  cart: '<section><h2>Carrito</h2><p>Total: $<output id="cart-total">0</output></p><button id="clear-cart" type="button">Vaciar</button></section>',
  calculator: '<section><h2>Calculadora científica</h2><label>Valor <input id="operand" type="number" value="9"></label><label>Operación <select id="operation"><option value="sqrt">Raíz cuadrada</option><option value="square">Cuadrado</option><option value="sin">Seno (radianes)</option><option value="log">Logaritmo natural</option></select></label><button id="calculate" type="button">Calcular</button><output id="answer" aria-live="polite"></output></section>',
  services: '',
  contact: '<section id="contact"><h2>Contacto</h2><button id="show-contact" type="button">Mostrar información</button><p id="contact-info" hidden>Escribe a contacto@example.invalid.</p></section>',
};

const behavior: Partial<Record<Section, string>> = {
  cart: `{
    const total = document.getElementById('cart-total');
    let amount = 0;
    document.querySelectorAll('[data-price]').forEach((button) => {
      button.addEventListener('click', () => {
        amount += Number(button.dataset.price);
        total.textContent = String(amount).replace(/\\B(?=(\\d{3})+(?!\\d))/g, '.');
      });
    });
    document.getElementById('clear-cart').addEventListener('click', () => {
      amount = 0;
      total.textContent = '0';
    });
  }`,
  calculator: `{
    const operations = { sqrt: Math.sqrt, square: (value) => value * value, sin: Math.sin, log: Math.log };
    document.getElementById('calculate').addEventListener('click', () => {
      const input = document.getElementById('operand').value;
      const operation = operations[document.getElementById('operation').value];
      const value = input.trim() === '' || !operation ? NaN : operation(Number(input));
      document.getElementById('answer').textContent = Number.isFinite(value) ? String(value) : 'Valor inválido';
    });
  }`,
  contact: `{
    document.getElementById('show-contact').addEventListener('click', () => {
      const text = document.getElementById('contact-info');
      text.hidden = !text.hidden;
    });
  }`,
};

export function compile(plan: ProjectPlan): ProjectFiles {
  if (!validatePlan(plan)) throw new Error('invalid_project_plan');
  const title = escape(plan.title);
  const products = plan.products.map(({ name, price }) => {
    const label = escape(name);
    const button = plan.sections.includes('cart')
      ? ` <button type="button" data-price="${price}">Agregar ${label}</button>` : '';
    return `<li>${label} · $${formatPrice(price)}${button}</li>`;
  }).join('');
  const services = plan.services.map((service) => `<li>${escape(service)}</li>`).join('');
  const content = {
    ...markup,
    catalog: `<section${plan.design === 'commerce' ? ' id="catalog"' : ''}><h2>Catálogo</h2><ul>${products}</ul></section>`,
    services: `<section id="services"><h2>Servicios</h2><ul>${services}</ul></section>`,
  };
  const parts = plan.sections.filter((section) => !plan.design || section !== 'intro')
    .map((section) => content[section]).join('\n');
  const design = plan.design ? designProject(plan.design, title, parts, plan.designDirection) : undefined;
  return {
    'index.html': [
      '<!doctype html><html lang="es"><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1">',
      `<title>${title}</title>${design ? `<meta name="description" content="${escape(design.description)}">` : ''}${stylesheet}`,
      design ? `${design.body}${scriptTag}</body></html>` :
        `<header><h1>${title}</h1></header><main>${parts}</main>${scriptTag}</html>`,
    ].join('\n'),
    'style.css': design?.css ?? `body{margin:0;font:1rem system-ui,sans-serif;color:#17202a;background:#f7f9fc}header{background:${colors[plan.theme]};color:white;padding:1.25rem}main{max-width:52rem;margin:auto;display:grid;gap:1rem;padding:1rem}section{background:white;border:1px solid #ccd6df;border-radius:.5rem;padding:1rem}button,input,select{font:inherit;margin:.25rem;padding:.4rem}output{font-weight:bold}`,
    'app.js': ["'use strict';", ...plan.sections.flatMap((section) => behavior[section] ?? [])].join('\n'),
  };
}

export function inspect(plan: ProjectPlan, files: ProjectFiles, required: Section[]): Diagnostic[] {
  if (!required.every((section) => plan.sections.includes(section))) return ['missing_required_section'];
  const expected = compile(plan);
  return (Object.keys(expected) as (keyof ProjectFiles)[]).every((name) => expected[name] === files[name])
    ? [] : ['manifest_mismatch'];
}

export function bundle(plan: ProjectPlan, files: ProjectFiles) {
  if (inspect(plan, files, []).length > 0) throw new Error('project_verification_required');
  const js = files['app.js'];
  const css = files['style.css'];
  const hash = (value: string) => "'sha256-" + createHash('sha256').update(value).digest('base64') + "'";
  const csp = `default-src 'none'; base-uri 'none'; form-action 'none'; ${plan.design ? 'img-src data:; ' : ''}script-src ${hash(js)}; style-src ${hash(css)}`;
  return files['index.html']
    .replace(stylesheet, () => `<meta http-equiv="Content-Security-Policy" content="${csp}"><style>${css}</style>`)
    .replace(scriptTag, () => `<script>${js}</script>`);
}

/**
 * Returns a copy of the plan whose catalog comes from the project's stored products
 * (only available ones, at most MAX_CATALOG_PRODUCTS). Adds the catalog section if missing.
 * The result is validated; invalid input throws instead of silently using sample data.
 */
export function applyCatalog(plan: ProjectPlan, products: { name: string; price: number; available?: boolean }[]): ProjectPlan {
  const items = products.filter((product) => product.available !== false)
    .slice(0, MAX_CATALOG_PRODUCTS).map(({ name, price }) => ({ name: name.trim(), price }));
  if (items.length === 0) return plan;
  const sections: Section[] = plan.sections.includes('catalog') ? [...plan.sections] : [...plan.sections, 'catalog'];
  const next: ProjectPlan = { ...plan, sections, products: items };
  if (!validatePlan(next)) throw new Error('invalid_catalog');
  return next;
}

export function createProjectBuilder() {
  return {
    plan: interpret,
    build(plan: ProjectPlan, _diagnostics: Diagnostic[]) { return compile(plan); },
    inspect,
    bundle,
  };
}
