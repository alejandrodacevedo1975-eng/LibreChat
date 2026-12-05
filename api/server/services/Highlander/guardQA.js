'use strict';

/**
 * Deterministic triage and structural checks, not a fact checker.
 * Does not invoke a model or send data externally.
 */
function triageQuestion(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 20000) {
    throw Error('invalid_qa_question');
  }
  const q = text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  const sensitive = /\b(medicamento|medicamentos|dosis|diagnostico|tratamiento|odontologia|dentinogenesis|embarazo|sintomas|inversion|inversiones|impuestos|tributario|demanda judicial|legal|ley|leyes|cirugia|suicidio)\b/u.test(q);
  const current = /\b(hoy|actualmente|actualizado|actualizada|ultimas noticias|ultimo precio|vigente|vigentes|en tiempo real|este mes|esta semana|cotizacion|precio actual)\b/u.test(q);
  const requested = /\b(investiga|investigue|busca en internet|busque en internet|consulta fuentes|verifica las fuentes|fuentes verificables|busqueda web|fuentes oficiales|cita fuentes)\b/u.test(q);
  return Object.freeze({ sensitive, current, requested, needsEvidence: sensitive || current || requested,
    needsReview: sensitive || current,
    // A second LLM call is NOT authorized by this classifier.
    additionalInferenceAuthorized: false });
}

function inspectAnswer({ question, answer, evidence = [], researchCompleted = false }) {
  const triage = triageQuestion(question);
  if (typeof answer !== 'string' || !answer.trim() || answer.length > 100000 ||
      !Array.isArray(evidence)) throw Error('invalid_qa_answer');
  const ids = new Set(evidence.map(s => s?.id).filter(id => /^S[1-5]$/.test(id ?? '')));
  const cited = [...answer.matchAll(/\[(S\d+)\]/g)].map(m => m[1]);
  const issues = [];
  if (cited.some(id => !ids.has(id))) issues.push('unknown_citation');
  if (triage.needsEvidence && (!researchCompleted || ids.size === 0 || !cited.some(id => ids.has(id)))) {
    issues.push('evidence_missing');
  }
  // Gestation measured in many months is a useful regression signal, not
  // a universal medical assertion. Human/animal context requires review.
  if (/\b(?:1[2-9]|[2-9]\d|\d{3,})\s+meses\s+(?:gestacionales|de gestacion|de embarazo)\b/iu.test(
      answer.normalize('NFD').replace(/\p{M}/gu,''))) issues.push('gestation_duration_review');
  return Object.freeze({
    status: issues.length ? 'review_required' : triage.needsReview ? 'human_review_recommended' : 'structural_checks_passed',
    issues:Object.freeze(issues), cited:Object.freeze([...new Set(cited)]),
    factualAccuracyVerified:false, additionalInferenceAuthorized:false,
  });
}
module.exports={triageQuestion,inspectAnswer};
