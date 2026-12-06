const { findBalanceByUser } = require('~/models');

async function balanceController(req, res) {
  const userId = req.user?.id;
  if (typeof userId !== 'string' || !userId) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const balanceData = await findBalanceByUser(userId);

  if (!balanceData || balanceData.user?.toString() !== userId ||
      (balanceData.tenantId != null && balanceData.tenantId.toString() !== req.user.tenantId?.toString())) {
    return res.status(404).json({ error: 'Balance not found' });
  }

  const { _id: _, ...result } = balanceData;

  if (!result.autoRefillEnabled) {
    delete result.refillIntervalValue;
    delete result.refillIntervalUnit;
    delete result.lastRefill;
    delete result.refillAmount;
  }

  res.status(200).json(result);
}

module.exports = balanceController;
