import type { Change } from './repository.mjs';
import type { createOfficialCodexAdapter } from '../autonomy/adapters.mjs';
import type { createOllamaJsonAdapter } from '../autonomy/openmodel.mjs';

function isChange(value: unknown): value is Change {
  if (!value || typeof value !== 'object') return false;
  const change = value as Change;
  return ['path', 'before', 'after'].every((key) =>
    typeof change[key as keyof Change] === 'string' && change[key as keyof Change].length <= 120,
  );
}

const outputSchema = {
  type: 'object',
  properties: { path: { type: 'string' }, before: { type: 'string' }, after: { type: 'string' } },
  required: ['path', 'before', 'after'],
  additionalProperties: false,
};

type CodexOptions = Parameters<typeof createOfficialCodexAdapter<Change>>[0];
type OllamaOptions = Parameters<typeof createOllamaJsonAdapter<Change>>[0];

export function createEngineeringCodex(
  factory: typeof createOfficialCodexAdapter,
  options: Omit<NonNullable<CodexOptions>, 'outputSchema' | 'validateOutput'> = {},
) {
  return factory({ ...options, outputSchema, validateOutput: isChange });
}

export function createEngineeringOpenModel(
  factory: typeof createOllamaJsonAdapter,
  options: Omit<OllamaOptions, 'system' | 'validate'> = {},
) {
  return factory({
    ...options, validate: isChange,
    system: 'Propose one edit as JSON with path, before and after. Return data only. The supervisor validates edits independently.',
  });
}
