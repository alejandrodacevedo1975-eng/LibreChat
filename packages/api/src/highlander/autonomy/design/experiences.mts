import type { DesignId } from './catalog.mts';

export const designDirections = ['editorial', 'visual'] as const;
export type DesignDirection = (typeof designDirections)[number];

export function selectDirection(text: string): DesignDirection | undefined {
  if (/\b(estilo|composicion) editorial\b/.test(text)) return 'editorial';
  if (/\b(estilo|composicion) (visual|inmersiv[oa])\b/.test(text)) return 'visual';
}

const menu = `<div class="tasting">
  <p class="section-note">Menú de ejemplo · tres momentos</p>
  <details open><summary>Para empezar</summary><p>Pan de masa madre, tomates asados y mantequilla de hierbas.</p></details>
  <details><summary>Del fuego</summary><p>Verduras de temporada a las brasas, crema de frijoles y limón.</p></details>
  <details><summary>El final dulce</summary><p>Chocolate oscuro, frutos de estación y crema ligera.</p></details>
</div>`;

const properties = `<div class="listing">
  <article><p class="eyebrow">Residencial</p><h3>Casa Patio</h3><p>Luz natural, jardín interior y espacios abiertos.</p>
    <details><summary>Ver ficha</summary><p>Ejemplo de ficha con patio central, sala abierta y tres habitaciones.</p></details></article>
  <article><p class="eyebrow">Uso flexible</p><h3>Estudio Norte</h3><p>Un espacio para trabajar, exhibir y recibir.</p>
    <details><summary>Ver ficha</summary><p>Ejemplo de ficha con planta libre y acceso a pie de calle.</p></details></article>
</div>`;

const store = `<p class="section-note">Explora el catálogo y prueba el carrito local con los productos de la demostración.</p>
<a class="action" href="#catalog">Abrir catálogo</a>`;

const product = `<div class="workflow-demo">
  <details open><summary>01 · Conecta</summary><p>Reúne eventos de tus herramientas en un flujo.</p></details>
  <details><summary>02 · Prioriza</summary><p>Define reglas y responsables para cada entrada.</p></details>
  <details><summary>03 · Revisa</summary><p>Consulta el historial antes de aprobar una acción.</p></details>
</div>`;

const portfolio = `<div class="case-list">
  <details><summary><span>Identidad</span> Archivo de barrio</summary><p>Un sistema editorial para organizar historias, imágenes y voces locales.</p></details>
  <details><summary><span>Editorial</span> Formas de habitar</summary><p>Una publicación que alterna fotografía, entrevistas y planos.</p></details>
  <details><summary><span>Digital</span> Cuaderno de ruta</summary><p>Un índice navegable de observaciones y proyectos de campo.</p></details>
</div>`;

export const sectorExperiences: Partial<Record<DesignId, string>> = {
  restaurant: menu, realty: properties, commerce: store, technology: product, portfolio,
};

export const technologyArtwork = `<div class="hero-media system-art" aria-hidden="true">
  <div class="system-stack"><span>Entrada</span><span>Reglas</span><span>Revisión</span></div>
</div>`;

export const experienceStyles = `
.sector .hero-media img{inset:0}
.sector .collection h2{margin-bottom:1.5rem}.sector [hidden]{display:none}.sector h3{font:700 1.55rem/1.1 var(--display);margin:.6rem 0}
.sector summary{cursor:pointer;min-height:44px;padding:.7rem .3rem;font-weight:700}.sector summary:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.sector .section-note{max-width:48ch}.sector .action,.sector details{transition:background-color .22s ease,box-shadow .22s ease}
.sector details:open{background:var(--canvas)}.sector details p{padding:0 .7rem .75rem;margin:.3rem 0 0}
.tasting,.case-list,.workflow-demo{display:grid;gap:.5rem}.tasting details,.case-list details,.workflow-demo details{border-top:1px solid var(--accent)}
[data-design=restaurant] .hero{position:relative;min-height:min(62rem,78svh);align-items:end}
[data-design=restaurant] .hero-media{position:absolute;inset:0;z-index:0}
[data-design=restaurant] .hero-copy{position:relative;z-index:1;justify-self:center;align-self:end;background:var(--canvas);width:min(53rem,94%);padding:clamp(1.4rem,4vw,4rem);margin-bottom:clamp(1rem,4vw,4rem)}
[data-design=restaurant] .collection{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:1rem 4vw}
[data-design=realty] .hero-media{min-height:clamp(260px,50vw,740px);margin:1rem 1rem 1rem 0}
.listing{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}
.listing article{background:var(--canvas);padding:clamp(1rem,3vw,2.4rem);border-top:3px solid var(--accent)}
.listing .eyebrow{margin:0}
[data-design=commerce] .hero-media{min-height:clamp(220px,39vw,600px)}
[data-design=commerce] #catalog ul{padding:0;list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(13rem,100%),1fr));gap:1rem}
[data-design=commerce] #catalog li{border:1px solid var(--accent);padding:1rem;display:grid;gap:.75rem}
[data-design=commerce] .details button{padding:.55rem .85rem;color:var(--ink);background:var(--surface);border:1px solid var(--accent);min-height:44px}
.system-art{display:grid;place-items:center;perspective:750px;background:radial-gradient(ellipse at 50% 42%,var(--surface),var(--canvas) 75%)}
.system-stack{display:grid;gap:1rem;width:min(24rem,77%);transform:rotateX(13deg) rotateY(-17deg);transform-style:preserve-3d}
.system-stack span{background:var(--surface);border:1px solid var(--accent);color:var(--ink);padding:1.12rem 1.45rem;box-shadow:.8rem .8rem 0 var(--canvas);font-size:clamp(.95rem,2vw,1.6rem);font-weight:700}
.system-stack span:nth-child(2){transform:translateZ(36px)}.system-stack span:nth-child(3){transform:translateZ(72px)}
[data-design=technology] .hero{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
[data-design=portfolio] .hero-media{aspect-ratio:4/3;align-self:center}.case-list summary span{color:var(--accent);font-size:.82rem;margin-inline-end:1ch}
.direction-visual .hero{grid-template-columns:minmax(0,2fr) minmax(0,3fr)}.direction-visual.atelier .hero-copy{grid-column:1}.direction-visual.atelier .hero-media{grid-column:2}
.direction-editorial .hero-copy{max-width:52rem;border-block-start:1px solid var(--accent);margin-inline:auto}
.direction-editorial .hero h1{font-size:clamp(2.2rem,5vw,5rem)}
@media(prefers-reduced-motion:no-preference){
  @supports(animation-timeline:view()){
    .sector .collection,.sector .details{animation:design-enter linear both;animation-timeline:view();animation-range:entry 0% cover 28%}
    @keyframes design-enter{from{transform:translateY(12px);opacity:.85}to{transform:none;opacity:1}}
  }
}
@media(max-width:650px){
  [data-design=restaurant] .hero{min-height:0}.sector .collection,.listing,[data-design=restaurant] .collection,[data-design=technology] .hero,.direction-visual .hero{grid-template-columns:minmax(0,1fr)}
  [data-design=restaurant] .hero-media{position:relative;grid-row:1;min-height:230px}
  [data-design=restaurant] .hero-copy{margin:0;width:100%}
  [data-design=realty] .hero-media{margin:.75rem;min-height:255px}
  .direction-visual.atelier .hero-copy,.direction-visual.atelier .hero-media{grid-column:1}
  .system-art{min-height:260px}.system-stack{transform:rotateX(8deg) rotateY(-10deg)}
}
@media(prefers-reduced-motion:reduce){.sector .action,.sector details{transition:none}}
`;
