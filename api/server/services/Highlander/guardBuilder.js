'use strict';

const THEMES = Object.freeze({
  classic: Object.freeze({background:'#ffffff',foreground:'#172033',accent:'#214c80'}),
  midnight: Object.freeze({background:'#101114',foreground:'#f7f7f5',accent:'#d4af37'}),
  natural: Object.freeze({background:'#f7f5ed',foreground:'#223329',accent:'#32634b'}),
});
const escapeHtml = value => value.replace(/[&<>"']/g,ch=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
})[ch]);
function field(value,max,name) {
  if(typeof value!=='string'||!value.trim()||value.length>max||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
    throw Error('invalid_builder_'+name);
  }
  return escapeHtml(value.trim());
}

/**
 * Deterministic basic landing page generator. No LLM, external APIs, scripts,
 * arbitrary user HTML/CSS, database, hosting, or publication.
 * Treat any input as text even if it came from a model.
 */
function buildLandingPage(input) {
  if (!input || !Object.hasOwn(THEMES,input.theme) ||
    !Array.isArray(input.services) || input.services.length<1 || input.services.length>6 ||
    !['es','en'].includes(input.language)) throw Error('invalid_builder_page');
  const name=field(input.name,100,'name');
  const headline=field(input.headline,180,'headline');
  const description=field(input.description,600,'description');
  const contact=field(input.contact,120,'contact');
  const services=input.services.map(s=>'<li><h3>'+field(s?.title,90,'service_title')+
    '</h3><p>'+field(s?.description,350,'service_description')+'</p></li>').join('');
  const t=THEMES[input.theme];
  const labels=input.language==='es'?{services:'Nuestros servicios',contact:'Contacto'}:
    {services:'Our services',contact:'Contact'};
  const html='<!doctype html><html lang="'+input.language+'"><head>'+
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
    '<title>'+name+'</title><style>'+
    '*{box-sizing:border-box}body{margin:0;background:'+t.background+';color:'+t.foreground+
    ';font:16px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}header,main,footer{max-width:1050px;margin:auto;padding:24px}'+
    'header{font-weight:700;border-bottom:1px solid currentColor}section{padding:48px 0}h1{font-size:clamp(2rem,6vw,4rem);line-height:1.12;margin:0 0 20px}'+
    'h2{font-size:1.7rem}h3{margin:0}p{max-width:68ch}ul{list-style:none;padding:0;display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))}'+
    'li{padding:24px;border:1px solid currentColor;border-radius:16px}.hero{border-bottom:4px solid '+t.accent+'}footer{border-top:1px solid currentColor}'+
    '</style></head><body><header>'+name+'</header><main><section class="hero"><h1>'+headline+'</h1><p>'+description+
    '</p></section><section><h2>'+labels.services+'</h2><ul>'+services+'</ul></section>'+
    '<section><h2>'+labels.contact+'</h2><p>'+contact+'</p></section></main><footer>'+name+'</footer></body></html>';
  return Object.freeze({filename:'index.html',mimeType:'text/html',html,published:false,apiCostMicros:0});
}

/**
 * Admission for a free basic page. The trusted storage adapter must enforce
 * a unique account/project slot atomically, and store only validated output.
 * Never publish automatically; no access to the production filesystem.
 */
function createBasicBuilder({loadAccount,storeOneDraft,env=process.env}) {
  return async function build({userId,input}) {
    if(env.HIGHLANDER_BUILDER_ENABLED!=='true')throw Error('builder_disabled');
    if(typeof userId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(userId))throw Error('invalid_builder_user');
    const account=await loadAccount(userId);
    if(!account||account.id!==userId||account.verified!==true||account.active!==true||
      account.basicBuilderAllowed!==true)throw Error('builder_not_authorized');
    const artifact=buildLandingPage(input);
    const saved=await storeOneDraft({userId,slot:'basic-landing',artifact});
    if(!saved||saved.ownerId!==userId||typeof saved.id!=='string'||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(saved.id)||saved.published!==false)throw Error('builder_storage_unverified');
    return Object.freeze({draftId:saved.id,...artifact});
  };
}
module.exports={THEMES,buildLandingPage,createBasicBuilder};
