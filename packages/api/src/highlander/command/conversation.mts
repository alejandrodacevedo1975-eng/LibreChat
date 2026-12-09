const agents = {
  builder: 'builder', constructor: 'builder',
  engineering: 'engineering', 'ingeniería': 'engineering',
  research: 'research', 'investigación': 'research',
  marketing: 'marketing',
} as const;

const proposalDomains = new Set([
  'users', 'subscriptions', 'credits', 'storage', 'models', 'apis', 'affiliates',
  'security', 'support', 'marketing', 'infrastructure', 'missions', 'transfers',
  'investments', 'procurement',
]);

export function interpretCommand(input: string) {
  if (typeof input !== 'string' || Buffer.byteLength(input) > 650 || /[\x00-\x1f\x7f]/.test(input)) {
    throw new Error('command_invalid');
  }
  const mission = /^(?:asigna(?: una misión)? a|assign(?: a mission)? to) (.+?):\s*(.+)$/iu.exec(input.trim());
  if (mission) {
    const selected = mission[1].toLowerCase().split(/\s*(?:,|\by\b|\band\b)\s*/u);
    if (!selected.length || new Set(selected).size !== selected.length || !selected.every((agent) =>
      Object.hasOwn(agents, agent))) throw new Error('command_invalid');
    const targets = selected.map((agent) => agents[agent as keyof typeof agents]);
    if (new Set(targets).size !== targets.length || Buffer.byteLength(mission[2]) > 500) {
      throw new Error('command_invalid');
    }
    return { action: 'mission' as const, agents: targets, instruction: mission[2] };
  }
  const proposal = /^(?:propón|propose) (\w+):\s*(.+)$/iu.exec(input.trim());
  if (!proposal || !proposalDomains.has(proposal[1].toLowerCase()) || Buffer.byteLength(proposal[2]) > 500) {
    throw new Error('command_invalid');
  }
  return { action: 'propose' as const, domain: proposal[1].toLowerCase(), summary: proposal[2], quoteMicroUsd: 0 };
}
