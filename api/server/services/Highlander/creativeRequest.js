// Internal preflight for chat-native creative requests. Not a provider client.
// The authenticated chat tool supplies structured intent; policy is operator-owned.
// Never authorize a generation from this preview catalog or from model output alone.
const kinds = Object.freeze(['image','image_edit','video','story_video','film','series','audio']);
const id = v => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(v);
function planCreativeRequest(input, policy) {
  if (!input || !kinds.includes(input.kind) || typeof input.prompt !== 'string' ||
      !input.prompt.trim() || input.prompt.length > 12000) throw Error('invalid_creative_request');
  if (!policy || policy.enabled !== true || !Array.isArray(policy.kinds) || !policy.kinds.includes(input.kind)) {
    return {status:'unavailable'};
  }
  const video = ['video','story_video','film','series'].includes(input.kind);
  const timed = video || input.kind === 'audio';
  const seconds = input.seconds;
  if (timed && seconds == null) return {status:'needs_duration'};
  if (timed && (!Number.isSafeInteger(seconds) || seconds < 1 ||
      !Number.isSafeInteger(policy.maxSeconds) || seconds > policy.maxSeconds)) {
    return {status:'duration_not_allowed'};
  }
  if (!timed && seconds != null) throw Error('unexpected_duration');
  if (input.kind === 'image_edit' && !id(input.referenceId)) return {status:'needs_reference'};
  if (input.referenceId != null && !id(input.referenceId)) throw Error('invalid_reference');
  // Each supported model duration must be explicitly verified by the server.
  // No padding, truncation, arbitrary durations or guessed capability.
  let scenes = [];
  if (video) {
    const lengths = [...new Set(policy.clipSeconds || [])];
    if (!lengths.length || lengths.length > 60 || lengths.some(n => !Number.isSafeInteger(n) || n < 1 || n > 120) ||
        !Number.isSafeInteger(policy.maxScenes) || policy.maxScenes < 1 || policy.maxScenes > 300 ||
        seconds > 36000) return {status:'unavailable'};
    const best = Array(seconds+1).fill(null);
    best[0] = [];
    for (let n=1;n<=seconds;n++) {
      for (const len of lengths) {
        const previous = n >= len ? best[n-len] : null;
        if (previous && previous.length < policy.maxScenes &&
            (!best[n] || previous.length+1 < best[n].length)) best[n] = [...previous,len];
      }
    }
    if (!best[seconds]) return {status:'unsupported_duration'};
    scenes=best[seconds].map((duration,index)=>({number:index+1,seconds:duration}));
    if (input.kind === 'video' && scenes.length > 1 && policy.allowMultiScene !== true) {
      return {status:'unsupported_duration'};
    }
  }
  return {status:'requires_quote',kind:input.kind,prompt:input.prompt.trim(),
    ...(timed?{seconds}:{}),...(input.referenceId?{referenceId:input.referenceId}:{}),
    scenes,requiresOwnershipCheck:input.referenceId!=null,
    requiresAssembly:scenes.length>1,requiresConfirmation:true};
}
module.exports={planCreativeRequest};
