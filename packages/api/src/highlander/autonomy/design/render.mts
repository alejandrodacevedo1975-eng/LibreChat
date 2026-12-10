import { readFileSync } from 'node:fs';
import { experienceStyles, sectorExperiences, technologyArtwork } from './experiences.mts';
import type { DesignDirection } from './experiences.mts';
import { designCatalog } from './catalog.mts';
import type { DesignId, DesignProfile } from './catalog.mts';

const images = new Map<string, string>();

function imageUri(file: string) {
  const cached = images.get(file);
  if (cached) return cached;
  const source = readFileSync(new URL('./media/' + file, import.meta.url));
  const uri = 'data:image/webp;base64,' + source.toString('base64');
  images.set(file, uri);
  return uri;
}

export function designProject(design: DesignId, escapedTitle: string, content: string, direction?: DesignDirection) {
  const profile: DesignProfile = designCatalog[design];
  const experience = sectorExperiences[design];
  const media = profile.image
    ? `<figure class="hero-media"><img src="${imageUri(profile.image.file)}" alt="${profile.image.alt}" fetchpriority="high" decoding="async"></figure>`
    : design === 'technology' ? technologyArtwork : '<div class="hero-media graphic" aria-hidden="true"></div>';
  const features = profile.features.map((label, index) =>
    `<li><span aria-hidden="true">0${index + 1}</span><strong>${label}</strong></li>`).join('');
  const body = `<body class="${profile.composition}${experience ? ' sector' : ''}${direction ? ' direction-' + direction : ''}" data-design="${design}">
<a class="skip" href="#main">Ir al contenido</a>
<header class="masthead"><strong>${escapedTitle}</strong><a href="#coleccion">${profile.action}</a></header>
<main id="main" tabindex="-1">
  <section class="hero" aria-labelledby="design-title">
    <div class="hero-copy"><p class="eyebrow">${profile.label}</p><h1 id="design-title">${profile.headline}</h1>
    <p class="lede">${profile.description}</p><a class="action" href="#coleccion">${profile.action}</a></div>
    ${media}
  </section>
  <section class="collection" id="coleccion" aria-labelledby="collection-title">
    <h2 id="collection-title">${profile.featureTitle}</h2>
    ${experience ?? '<ol>' + features + '</ol>'}
  </section>
  ${content ? `<div class="details">${content}</div>` : ''}
</main>
<footer><strong>${escapedTitle}</strong><a href="#main">Volver al inicio</a></footer>`;
  const [canvas, ink, accent, surface] = profile.palette;
  const display = profile.typography === 'serif' ? 'Georgia, ui-serif, serif' : 'system-ui, sans-serif';
  const hasImage = profile.image?.position ?? 'center';
  const css = `:root{--canvas:${canvas};--ink:${ink};--accent:${accent};--surface:${surface};--display:${display};--image-position:${hasImage}}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--canvas);color:var(--ink);font:1rem/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
a{color:inherit;text-underline-offset:.28em}a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--accent);outline-offset:5px}
.skip{position:absolute;z-index:3;left:1rem;top:1rem;padding:.75rem;background:var(--canvas);transform:translateY(-180%)}.skip:focus{transform:none}
.masthead,footer{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:1rem clamp(1rem,5vw,5rem);border-block-end:1px solid var(--accent)}
.masthead strong,footer strong{font:700 clamp(1.25rem,3vw,1.8rem)/1.1 var(--display);min-width:0}.masthead a,footer a{padding:.6rem 0}
.hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:stretch}.hero-copy{padding:clamp(2rem,7vw,7rem) clamp(1rem,5vw,5rem);align-self:center}
.eyebrow{font-size:.78rem;text-transform:uppercase;letter-spacing:.18em;font-weight:700;color:var(--accent);margin:0 0 1.2rem}
h1,h2{font-family:var(--display);text-wrap:balance;margin:0;letter-spacing:-.04em}h1{font-size:clamp(2.4rem,5.8vw,6.4rem);line-height:.99}h2{font-size:clamp(1.8rem,3.4vw,3.5rem);line-height:1.12}
.lede{max-width:42ch;margin:1.35rem 0 1.8rem}.action{display:inline-flex;align-items:center;min-height:44px;padding:.65rem 1.15rem;border:1px solid var(--accent);text-decoration:none;font-weight:700}.action:hover{background:var(--surface)}
.hero-media{margin:0;position:relative;min-height:clamp(230px,42vw,640px);overflow:hidden;background:var(--surface)}
.hero-media img{position:absolute;width:100%;height:100%;object-fit:cover;object-position:var(--image-position)}
.graphic{background:repeating-linear-gradient(125deg,transparent 0 2rem,var(--canvas) 2rem 2.1rem),linear-gradient(35deg,var(--accent),var(--surface))}
.collection,.details{padding:clamp(2rem,5vw,5rem) clamp(1rem,5vw,5rem)}.collection{background:var(--surface)}ol{list-style:none;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem;margin:1.5rem 0 0}
ol li{border-top:1px solid var(--accent);padding:1rem 0;display:grid;gap:.5rem}ol span{color:var(--accent);font-variant-numeric:tabular-nums}ol strong{font-size:clamp(1.1rem,2vw,1.65rem)}
.details{display:grid;gap:2rem}.details button,.details input,.details select{font:inherit;max-width:100%}footer{border-block:1px solid var(--accent) 0}
.panorama .hero{grid-template-columns:1fr}.panorama .hero-media{grid-row:1;min-height:clamp(220px,34vw,530px)}.panorama .hero-copy{max-width:85rem;margin:auto;text-align:center}.panorama .lede{margin-inline:auto}
.atelier .hero{grid-template-columns:minmax(0,5fr) minmax(0,4fr);padding:clamp(1rem,3vw,3rem);gap:1rem}.atelier .hero-media{grid-column:1;grid-row:1}.atelier .hero-copy{grid-column:2;grid-row:1;padding-inline:clamp(1rem,4vw,4rem)}.atelier .action{border-width:0 0 1px;padding-inline:0}
.grid .hero{grid-template-columns:minmax(0,3fr) minmax(0,2fr)}.grid .hero-copy{border-inline-end:1px solid var(--accent)}.grid .hero-media{margin:clamp(.8rem,3vw,3rem)}
.sidebar .hero{grid-template-columns:minmax(0,2fr) minmax(0,1fr)}.centered .hero{grid-template-columns:1fr;text-align:center}.centered .lede{margin-inline:auto}.centered .hero-media{min-height:clamp(120px,21vw,320px)}
@media(max-width:650px){.masthead{align-items:start}.masthead a{max-width:44%;text-align:right}.hero,.atelier .hero,.sidebar .hero,.grid .hero{grid-template-columns:1fr}.atelier .hero-copy,.atelier .hero-media{grid-column:1;grid-row:auto}.atelier .hero-copy{grid-row:1}.grid .hero-copy{border:0}ol{grid-template-columns:1fr}.panorama .hero-media{min-height:200px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}`;
  return { body, css: experience || direction ? css + experienceStyles : css, description: profile.description };
}
