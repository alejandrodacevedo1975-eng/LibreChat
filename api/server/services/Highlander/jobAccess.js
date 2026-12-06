/**
 * A generation job is private to its authenticated owner.
 * Older jobs without a tenant remain readable by their owner only.
 * Missing owner metadata must never grant access.
 */
function canAccessGenerationJob(job, user) {
  const owner = job?.metadata?.userId;
  const userId = user?.id;
  if (typeof owner !== 'string' || !owner || typeof userId !== 'string' || !userId || owner !== userId) {
    return false;
  }
  const tenant = job.metadata.tenantId;
  return tenant == null || tenant === user.tenantId;
}

module.exports = { canAccessGenerationJob };
