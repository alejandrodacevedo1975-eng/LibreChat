const { logger, getTenantId } = require('@librechat/data-schemas');
const { loadDefaultModels, loadConfigModels } = require('~/server/services/Config');
const { getAppConfig } = require('~/server/services/Config/app');
const { filterModelsForClient } = require('~/server/services/Highlander/publicModels');

const getModelsConfig = (req) => loadModels(req);

async function loadModels(req) {
  const defaultModelsConfig = await loadDefaultModels(req);
  const customModelsConfig = await loadConfigModels(req);
  return { ...defaultModelsConfig, ...customModelsConfig };
}

async function modelController(req, res) {
  try {
    const modelConfig = await loadModels(req);
    const appConfig =
      req.config ??
      (await getAppConfig({
        role: req.user?.role,
        userId: req.user?.id,
        tenantId: req.user?.tenantId || getTenantId(),
      }));
    res.send(filterModelsForClient(modelConfig, appConfig, req.user));
  } catch (error) {
    logger.error('Error fetching models:', error);
    res.status(500).send({ error: 'No se pudieron cargar los modos de HIGHLANDER.' });
  }
}

module.exports = { modelController, loadModels, getModelsConfig };
