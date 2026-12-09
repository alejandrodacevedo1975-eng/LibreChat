type CreativeKind = 'image' | 'image_edit' | 'video' | 'story_video' | 'film' | 'series' | 'audio';

interface CreativeRequest {
  kind: CreativeKind;
  prompt: string;
  seconds?: number;
  referenceId?: string;
}

interface CreativePolicy {
  enabled: boolean;
  kinds: readonly CreativeKind[];
  maxSeconds: number;
  clipSeconds: readonly number[];
  maxScenes: number;
  allowMultiScene: boolean;
}

interface CreativePlan {
  status: 'requires_quote';
  kind: CreativeKind;
  prompt: string;
  seconds?: number;
  referenceId?: string;
  scenes: { number: number; seconds: number }[];
  requiresOwnershipCheck: boolean;
  requiresAssembly: boolean;
  requiresConfirmation: true;
}

type PlanningStatus =
  | 'unavailable'
  | 'needs_duration'
  | 'duration_not_allowed'
  | 'needs_reference'
  | 'unsupported_duration';

interface StudioPrincipal {
  user: string;
  tenant: string;
  blocked: boolean;
}

interface StudioOptions {
  policy: CreativePolicy;
  planCreativeRequest: (
    input: CreativeRequest,
    policy: CreativePolicy,
  ) => CreativePlan | { status: PlanningStatus };
  canUseReference?: (
    principal: StudioPrincipal,
    referenceId: string,
    signal: AbortSignal,
  ) => Promise<boolean>;
}

type StudioResult =
  | { status: PlanningStatus | 'forbidden' | 'reference_unavailable'; execution: 'disabled' }
  | { status: 'requires_quote'; execution: 'disabled'; plan: CreativePlan };

/** Preflight for structured chat intent using a trusted server principal and operator policy. */
export function createStudioPlanner({ policy, planCreativeRequest, canUseReference }: StudioOptions) {
  const policySnapshot = Object.freeze({
    ...policy,
    kinds: Object.freeze([...policy.kinds]),
    clipSeconds: Object.freeze([...policy.clipSeconds]),
  });

  return async function plan(
    request: CreativeRequest,
    principal: StudioPrincipal,
    signal: AbortSignal,
  ): Promise<StudioResult> {
    signal.throwIfAborted();
    if (!principal.user || !principal.tenant || principal.blocked !== false) {
      return { status: 'forbidden', execution: 'disabled' };
    }

    const result = planCreativeRequest(request, policySnapshot);
    if (result.status !== 'requires_quote') {
      return { status: result.status, execution: 'disabled' };
    }

    if (
      result.requiresOwnershipCheck &&
      (!result.referenceId ||
        (await canUseReference?.(principal, result.referenceId, signal)) !== true)
    ) {
      signal.throwIfAborted();
      return { status: 'reference_unavailable', execution: 'disabled' };
    }

    signal.throwIfAborted();
    return { status: 'requires_quote', execution: 'disabled', plan: result };
  };
}
