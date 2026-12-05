# HIGHLANDER GUARD — presupuesto experimental

Estado: componentes de contabilidad y autorización desarrollados; NO activos en producción. No se han añadido modelos premium, cambiado precios de planes, ni ejecutado escrituras contra MongoDB real.

- guardBudget.js: calcula reservas en microdólares USD enteros a partir de tarifas y límites de confianza; incluye recargo configurable y redondeo hacia arriba. Autoriza solo modelos habilitados en un catálogo del servidor y en una suscripción vigente.
- guardLedger.js: adaptador MongoDB transaccional. Reserva el presupuesto global y el del usuario en una sola transacción. Rechaza duplicados, fondos insuficientes y períodos vencidos. Reconcilia consumos verificados; no devuelve saldo cuando no hay evidencia del costo. Congela los presupuestos ante sobregasto.
- guard.test.cjs: pruebas unitarias con almacenamiento transaccional simulado. Ejecutar node --test api/server/services/Highlander/guard.test.cjs.

## Contrato de almacenamiento (solo futura prueba aislada)

Presupuestos: identificador único global:<periodo> o user:<id>:<periodo>, active, startsAt, endsAt, availableMicros, heldMicros, spentMicros. Reservas: identificador generado por el servidor, userId, period, model, amountMicros, state y fechas. Provisionar desde facturación de confianza; no confiar en el plan, saldo ni precio declarado por el navegador. No reemplazar los saldos existentes de LibreChat.

## Condiciones antes de activar OpenRouter premium

1. Verificar modelos exactos, precios y condiciones de proveedor. Configurar un catálogo inicial deshabilitado por defecto y una clave premium separada con un límite externo de gasto.
2. Aprobar presupuesto por plan y país después de costos, IVA aplicable, afiliados, pagos e infraestructura. No confundir créditos internos de LibreChat con dinero disponible en OpenRouter.
3. Conectar reservas al punto de salida de cada llamada premium: limitar contexto y tokens de salida, incluyendo razonamiento, y desactivar herramientas, títulos premium, reintentos automáticos y fallback no presupuestados. El estimador actual solo aplica a inferencia de texto acotada, no garantiza el máximo de un agente con múltiples llamadas.
4. Conciliar usando datos reales del proveedor, incluyendo razonamiento, recargos, interrupciones y llamadas fallidas. Identificadores y liquidación idempotentes; saldo retenido si hay incertidumbre. No activar a partir de estimaciones no verificadas.
5. Probar transacciones y concurrencia en MongoDB aislado, recuperación ante reinicios y errores de proveedor, evitar vías alternativas no protegidas, aislamiento por cuenta/tenant, permisos y cambios de período.
6. Pruebas de regresión de chat, archivos, PDF, fotos, OAuth y menú. Revisar en entorno de pruebas antes de producción.

La implementación todavía no intercepta llamadas existentes ni asigna presupuestos a usuarios. Groq y OpenRouter actuales permanecen sin modificaciones.

## Adaptador premium experimental

`guardPremium.js` prepara una sola inferencia de texto sin streaming. Requiere las variables HIGHLANDER_PREMIUM_ENABLED=true y HIGHLANDER_PREMIUM_OPENROUTER_KEY, catálogo aprobado por servidor con modelos exactos y tarifas vigentes, proveedor fijo, permiso vigente y contador conservador de tokens específico del modelo. Reserva antes de enviar, limita el precio unitario y la salida, no solicita herramientas ni reintentos ni fallback. Registra el identificador de generación y liquida según usage.cost más el recargo de financiación configurado. Si falta evidencia de costo, retiene los fondos. El límite de precio unitario no garantiza un máximo absoluto de gasto; requiere verificar razonamiento y tokens facturados con cada proveedor.

Pruebas simuladas: node --test api/server/services/Highlander/guard.test.cjs api/server/services/Highlander/guardPremium.test.cjs

El adaptador no está conectado a una ruta pública, ni existe todavía un catálogo de producción habilitado, un contador de tokens validado para cada modelo, ni un proceso automático de conciliación de reservas incompletas. Antes de activar: probar persistencia del identificador de generación, errores y sobrecostos en MongoDB aislado; revisar costos reales, clave separada con límite de gasto y recuperación tras reinicios. No compartir las claves en chats ni incorporarlas al repositorio.

## Presupuesto comercial por país (propuesta del 4 de diciembre de 2026)

`guardPlanBudget.js` reproduce los precios de la vista previa de HighlanderPlans.tsx y conserva una simulación separada de México con Plus 299, Pro 1499, Business 2999 y Enterprise 6999 MXN. No otorga suscripciones, cobra ni asigna presupuestos reales. Supuestos: 20% del precio bruto para API (incluye financiación), comisión afiliado escalonada: 0% Gratis, 20% Básico/Plus y 10% Pro/Business/Enterprise sobre el precio bruto, 5% pagos y reservas de impuestos ilustrativas de 19%, 16%, 21% incluidos en el precio. Confirmar obligaciones fiscales, comisiones reales y costos de infraestructura antes de activar. FX prudencial ilustrativo 3700 COP, 21 MXN o 1 EUR por USD, no cotización contractual. OpenRouter Standard: 5.5% al comprar créditos (https://openrouter.ai/pricing). Tarifas de referencia de texto consultadas 2026-12-04: GPT-6.2 Astra 8/40 USD por millón de entrada/salida (https://openrouter.ai/openai/gpt-6.2-astra), Claude Opus 5.5 4/20 (https://openrouter.ai/anthropic/claude-opus-5.5/), Gemini 4 Carbon 4/20 (https://openrouter.ai/models). No constituyen catálogo autorizado: verificar ID exacto, proveedor, límites, recargos, caché, razonamiento y tarifa antes de habilitar cada modelo. No usar alias dinámicos para reservas. El saldo restante no es utilidad neta. La vista previa pública sigue intacta.

## FREE — primera implementación experimental
`guardFree.js` valida cuenta gratuita verificada, modelo exacto, costo cero de entrada/salida/extras, aprobación comercial y de privacidad, credencial separada y ausencia de fallback pago. Reserva tokens y solicitudes en buckets del usuario y del proveedor mediante transacción. Piloto: tres solicitudes por ventana fija de ocho horas UTC, 1500 tokens de entrada total y 300 de salida, incluyendo razonamiento. No se repone cuota externa al renovar ventana individual. No hay modelo real aprobado ni ruta activa. Nueve pruebas simuladas superadas; falta provisionar todos los buckets aplicables por minuto/día según límites reales, validar conteo y límites de salida, proteger todas las llamadas, probar MongoDB aislado, concurrencia y cambios de precio. La política por sí sola no garantiza costo cero en producción.
