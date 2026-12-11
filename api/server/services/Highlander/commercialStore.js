'use strict';
/**
 * HIGHLANDER: persistencia comercial.
 * - createMemoryCommercialStore: para pruebas (node --test) y desarrollo. No usar en producción.
 * - createMongoCommercialStore: usa la conexión mongoose ya abierta por LibreChat y los
 *   modelos nativos Transaction, Balance y File. Colecciones nuevas (aditivas, sin migrar datos):
 *     highlander_entitlements_v1, highlander_usage_daily_v1,
 *     highlander_payment_orders_v1, highlander_payment_events_v1
 *   No crea índices ni conecta al importarse. Las escrituras atómicas usan _id único
 *   (índice _id siempre existe), así que no hace falta provisionar índices extra.
 */

function createMemoryCommercialStore({ editModels = [] } = {}) {
  const entitlements = new Map();
  const counters = new Map();
  const orders = new Map();
  const events = [];
  const grants = new Set();
  const state = { transactions: [], files: [], balances: new Map() };
  return {
    state,
    events,
    async getEntitlement(user) { return entitlements.get(user) ?? null; },
    async setEntitlement(user, value) { entitlements.set(user, { ...value }); },
    async applyEntitlement(user, { plan, orderId, now, periodMs }) {
      const cur = entitlements.get(user);
      if (cur?.lastOrderId === orderId) return false;
      const from = cur && cur.plan === plan && cur.expiresAt > now ? cur.expiresAt : now;
      entitlements.set(user, { plan, startsAt: now, expiresAt: from + periodMs, source: 'payment', lastOrderId: orderId });
      return true;
    },
    async incrementDailyCounter(key, limit) {
      if (!(limit > 0)) return false;
      const n = counters.get(key) ?? 0;
      if (n >= limit) return false;
      counters.set(key, n + 1);
      return true;
    },
    async getDailyCounter(key) { return counters.get(key) ?? 0; },
    async creditsSpentSince(user, since) {
      return state.transactions
        .filter((t) => t.user === user && t.createdAt >= since && t.tokenValue < 0)
        .reduce((a, t) => a - t.tokenValue, 0);
    },
    async photoEditsSince(user, since) {
      return state.transactions.filter((t) => t.user === user && t.createdAt >= since &&
        t.tokenType === 'completion' && editModels.includes(t.model)).length;
    },
    async storageBytes(user) {
      return state.files.filter((f) => f.user === user).reduce((a, f) => a + (f.bytes || 0), 0);
    },
    async insertOrder(order) {
      if (orders.has(order._id)) throw Object.assign(new Error('dup'), { code: 11000 });
      orders.set(order._id, { ...order });
    },
    async getOrder(id) { const o = orders.get(id); return o ? { ...o } : null; },
    async markOrderPaid(id, paymentId, at) {
      const o = orders.get(id);
      if (!o || o.status !== 'pending') return false;
      Object.assign(o, { status: 'paid', paymentId, paidAt: at });
      return true;
    },
    async claimCreditGrant(orderId) {
      if (grants.has(orderId)) return false;
      grants.add(orderId);
      return true;
    },
    async debitCredits(user, amount, meta) {
      const balance = state.balances.get(user) ?? 0;
      if (balance < amount) return false;
      state.balances.set(user, balance - amount);
      state.transactions.push({ user, tokenType: 'credits', tokenValue: -amount, rawAmount: -amount,
        context: 'highlander_operation', model: 'highlander-' + meta.kind, createdAt: new Date(), meta });
      return true;
    },
    async grantCredits(user, amount, meta) {
      state.balances.set(user, (state.balances.get(user) ?? 0) + amount);
      state.transactions.push({ user, tokenType: 'credits', tokenValue: amount, rawAmount: amount,
        context: 'highlander_payment', createdAt: new Date(), meta });
    },
    async logPaymentEvent(e) { events.push({ ...e }); },
  };
}

function createMongoCommercialStore({ mongoose, editModels = [] }) {
  if (!mongoose?.connection) throw new Error('mongoose_required');
  const { ObjectId } = mongoose.Types;
  const col = (name) => mongoose.connection.collection(name);
  const model = (name) => {
    const m = mongoose.models[name];
    if (!m) throw new Error('model_missing_' + name);
    return m;
  };
  const oid = (user) => new ObjectId(user);
  return {
    async getEntitlement(user) {
      return col('highlander_entitlements_v1').findOne({ _id: user });
    },
    async setEntitlement(user, value) {
      await col('highlander_entitlements_v1').updateOne({ _id: user },
        { $set: { ...value, updatedAt: new Date() } }, { upsert: true });
    },
    async applyEntitlement(user, { plan, orderId, now, periodMs }) {
      const c = col('highlander_entitlements_v1');
      const cur = await c.findOne({ _id: user });
      if (cur?.lastOrderId === orderId) return false;
      const from = cur && cur.plan === plan && cur.expiresAt > now ? cur.expiresAt : now;
      const filter = cur ? { _id: user, lastOrderId: cur.lastOrderId ?? null } : { _id: user };
      try {
        const r = await c.updateOne(filter, { $set: { plan, startsAt: now, expiresAt: from + periodMs,
          source: 'payment', lastOrderId: orderId, updatedAt: new Date() } }, { upsert: !cur });
        return (r.modifiedCount ?? 0) + (r.upsertedCount ?? 0) > 0;
      } catch (e) {
        if (e?.code === 11000) return false;
        throw e;
      }
    },
    async incrementDailyCounter(key, limit) {
      if (!(limit > 0)) return false;
      try {
        // Upsert condicional: si el documento existe con count>=limit, el upsert choca con _id => denegado.
        await col('highlander_usage_daily_v1').findOneAndUpdate(
          { _id: key, count: { $lt: limit } },
          { $inc: { count: 1 }, $setOnInsert: { createdAt: new Date() } },
          { upsert: true });
        return true;
      } catch (e) {
        if (e?.code === 11000) return false;
        throw e;
      }
    },
    async getDailyCounter(key) {
      const d = await col('highlander_usage_daily_v1').findOne({ _id: key });
      return d?.count ?? 0;
    },
    async creditsSpentSince(user, since) {
      const [r] = await model('Transaction').aggregate([
        { $match: { user: oid(user), createdAt: { $gte: since }, tokenValue: { $lt: 0 } } },
        { $group: { _id: null, total: { $sum: '$tokenValue' } } },
      ]);
      return Math.abs(r?.total ?? 0);
    },
    async photoEditsSince(user, since) {
      if (!editModels.length) return 0;
      return model('Transaction').countDocuments({ user: oid(user), createdAt: { $gte: since },
        tokenType: 'completion', model: { $in: editModels } });
    },
    async storageBytes(user) {
      const [r] = await model('File').aggregate([
        { $match: { user: oid(user) } },
        { $group: { _id: null, total: { $sum: '$bytes' } } },
      ]);
      return Math.max(0, Math.floor(r?.total ?? 0));
    },
    async insertOrder(order) {
      await col('highlander_payment_orders_v1').insertOne({ ...order });
    },
    async getOrder(id) {
      return col('highlander_payment_orders_v1').findOne({ _id: id });
    },
    async markOrderPaid(id, paymentId, at) {
      const r = await col('highlander_payment_orders_v1').updateOne(
        { _id: id, status: 'pending' }, { $set: { status: 'paid', paymentId, paidAt: at } });
      return r.modifiedCount === 1;
    },
    async claimCreditGrant(orderId) {
      const r = await col('highlander_payment_orders_v1').updateOne(
        { _id: orderId, status: 'paid', creditsGranted: { $ne: true } }, { $set: { creditsGranted: true } });
      return r.modifiedCount === 1;
    },
    async debitCredits(user, amount, meta) {
      // $inc atómico condicionado al saldo y transacción nativa negativa: cuenta en creditsDay del plan.
      const r = await model('Balance').updateOne({ user: oid(user), tokenCredits: { $gte: amount } },
        { $inc: { tokenCredits: -amount } });
      if (r.modifiedCount !== 1) return false;
      await model('Transaction').create({ user: oid(user), tokenType: 'credits', context: 'highlander_operation',
        model: 'highlander-' + meta.kind, rawAmount: -amount, tokenValue: -amount, rate: 1 });
      return true;
    },
    async grantCredits(user, amount, meta) {
      // Transacción nativa de tipo 'credits' (auditable en el panel) y $inc atómico del saldo.
      await model('Transaction').create({ user: oid(user), tokenType: 'credits', context: 'highlander_payment',
        model: 'highlander-plan-' + meta.plan, rawAmount: amount, tokenValue: amount, rate: 1 });
      await model('Balance').updateOne({ user: oid(user) }, { $inc: { tokenCredits: amount } }, { upsert: true });
    },
    async logPaymentEvent(e) {
      await col('highlander_payment_events_v1').insertOne({ ...e, at: new Date() });
    },
  };
}

module.exports = { createMemoryCommercialStore, createMongoCommercialStore };
