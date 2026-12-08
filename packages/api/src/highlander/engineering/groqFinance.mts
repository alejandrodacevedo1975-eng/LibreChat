export const groqPilotLimits = Object.freeze({
  model: 'openai/gpt-oss-20b',
  maxCalls: 5,
  maxMicroUsd: 10_000,
  inputPerCall: 4000,
  outputPerCall: 1000,
  maxTokens: 20_000,
  minimumInputRate: 170_000,
  minimumOutputRate: 360_000,
});

// Local admission bound, including serialized framing and a fixed allowance for provider framing.
// Groq does not attest that this bound encloses all billable input tokens.
export function groqInputAllowance(messages: readonly { role: string; content: string }[]) {
  return Buffer.byteLength(JSON.stringify(messages), 'utf8') + 1024;
}

export function validateGroqPilotPricing(permit: {
  model: string; inputRate: number; outputRate: number; dedicatedKeyConfirmed?: boolean;
}) {
  if (permit.model !== groqPilotLimits.model || permit.dedicatedKeyConfirmed !== true ||
      !Number.isSafeInteger(permit.inputRate) || permit.inputRate < groqPilotLimits.minimumInputRate ||
      !Number.isSafeInteger(permit.outputRate) || permit.outputRate < groqPilotLimits.minimumOutputRate) {
    throw new Error('groq_pilot_pricing_or_key_unconfirmed');
  }
}
