'use strict';
/**
 * HIGHLANDER: instancias de proceso para límites y pagos (conexión mongoose de LibreChat).
 * Se crean perezosamente en la primera petición; nada se conecta al importarse.
 */
const { createMongoCommercialStore } = require('./commercialStore');
const { createCommercialLimits } = require('./commercialLimits');
const { createPaymentService } = require('./paymentService');
const { EDITOR_MODELS } = require('./imageEditing');

let runtime;
function getCommercialRuntime() {
  if (!runtime) {
    // eslint-disable-next-line global-require
    const mongoose = require('mongoose');
    const store = createMongoCommercialStore({ mongoose, editModels: Object.values(EDITOR_MODELS) });
    runtime = { store, limits: createCommercialLimits({ store }), payments: createPaymentService({ store }) };
  }
  return runtime;
}

module.exports = { getCommercialRuntime };
