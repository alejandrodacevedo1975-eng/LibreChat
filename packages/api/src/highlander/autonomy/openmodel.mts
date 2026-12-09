import type { ProjectPlan } from './project.mjs';

type Options<T> = {
  enabled?: boolean;
  model?: string;
  validate: (input: unknown) => input is T;
  authorize?: () => boolean;
  transport?: typeof fetch;
};

const endpoint = 'http://127.0.0.1:11434/api/chat';
const maxBytes = 32_768;

export function createOllamaJsonAdapter<T>({
  enabled = false, model, authorize, validate, transport = fetch, system,
}: Options<T> & { system: string }) {
  return {
    async plan(instruction: string, signal?: AbortSignal): Promise<T> {
      if (!enabled || !model || !authorize?.()) throw new Error('open_model_disabled');
      if (instruction.length > 500) throw new Error('project_instruction_limit');
      const timeout = AbortSignal.timeout(5000);
      const response = await transport(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, stream: false, format: 'json', options: { num_predict: 512 },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: instruction },
          ],
        }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok || !response.body) throw new Error('open_model_unavailable');
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > maxBytes) throw new Error('open_model_response_limit');
          chunks.push(value);
        }
      } finally {
        await reader.cancel();
        reader.releaseLock();
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (typeof body.message?.content !== 'string') throw new Error('invalid_project_plan');
      const plan: unknown = JSON.parse(body.message.content);
      if (!validate(plan)) throw new Error('invalid_project_plan');
      return plan;
    },
  };
}

export function createOllamaProjectAdapter(options: Options<ProjectPlan>) {
  return createOllamaJsonAdapter({
    ...options,
    system: 'Return a JSON project plan with title, theme (ocean, forest or plum), sections from intro/catalog/cart/calculator/services/contact, products [{name,price}], and services [string]. Return data only.',
  });
}
