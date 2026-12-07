const { logger } = require('@librechat/data-schemas');
const { loadAgent: loadAgentFn } = require('@librechat/api');
const { isAgentsEndpoint, removeNullishValues, Constants } = require('librechat-data-provider');
const { getMCPServerTools } = require('~/server/services/Config');
const db = require('~/models');
const {
  EDITOR_TOOL,
  CHAT_MODEL,
  configureImageEditing,
  editorInstructions,
  hasDemoImage,
  hasDemoVideo,
} = require('~/server/services/Highlander/imageEditing');

const loadAgent = (params) => loadAgentFn(params, { getAgent: db.getAgent, getMCPServerTools });

const buildOptions = (req, endpoint, parsedBody, endpointType) => {
  const { spec, iconURL, agent_id, ...model_parameters } = parsedBody;
  const editing = configureImageEditing(req, endpoint, spec);
  if (editing) {
    model_parameters.model = CHAT_MODEL;
  } else if (
    endpoint === 'HIGHLANDER' &&
    spec === 'highlander-general' &&
    model_parameters.model === CHAT_MODEL
  ) {
    // Conversations started with editing enabled still work when it is turned off.
    model_parameters.model = 'openrouter/free';
  }
  const agentPromise = loadAgent({
    req,
    spec,
    agent_id: isAgentsEndpoint(endpoint) ? agent_id : Constants.EPHEMERAL_AGENT_ID,
    endpoint,
    model_parameters,
  })
    .then((agent) => {
      if (editing && agent) {
        agent.tools = [...new Set([...(agent.tools ?? []), EDITOR_TOOL])];
        agent.instructions = [agent.instructions, hasDemoVideo(req) ? 'Para esta solicitud de video llama una sola vez a gemini_image_gen con el prompt de video y sin image_ids. Devuelve exactamente el enlace Markdown que entregue la herramienta; no inventes un enlace. La tarea se acepta primero, no digas que el video está listo hasta que se confirme.' : hasDemoImage(req) ? 'Para esta solicitud explícita llama una sola vez a gemini_image_gen con el prompt de la imagen nueva y sin image_ids. No afirmes que generaste una imagen si la herramienta no la devuelve. Responde en español.' : editorInstructions].filter(Boolean).join('\n\n');
      }
      return agent;
    })
    .catch((error) => {
      logger.error(
        `[/agents/:${agent_id}] Error retrieving agent during build options step`,
        error,
      );
      return undefined;
    });

  /** @type {import('librechat-data-provider').TConversation | undefined} */
  const addedConvo = req.body?.addedConvo;

  return removeNullishValues({
    spec,
    iconURL,
    endpoint,
    agent_id,
    endpointType,
    model_parameters,
    agent: agentPromise,
    addedConvo,
  });
};

module.exports = { buildOptions };
