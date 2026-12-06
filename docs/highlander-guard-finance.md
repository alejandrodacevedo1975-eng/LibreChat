# HIGHLANDER GUARD — control financiero (fase 2, sin activar)

## Estado
Producción mantiene los límites nativos: 15 solicitudes por usuario/minuto y 2 simultáneas configuradas en Railway. Esta rama contiene reglas contables, un libro de reservas y liquidaciones, un adaptador transaccional MongoDB opt-in y pruebas. No añade llamadas a modelos, no toca el frontend ni cambia MongoDB, claves o planes.

## Contabilidad
- Unidad interna: micro-USD entero (1 USD = 1.000.000 micro-USD).
- El saldo comercial de LibreChat no equivale automáticamente a la factura del proveedor. Mantener separados créditos del cliente, costo real y precio de venta.
- Obtener tarifas por proveedor/modelo desde fuentes verificadas, con versión y vigencia. Una tarifa desconocida nunca se presume cero; el router dinámico requiere una cota fiable.
- Incluir entrada/salida, contexto, razonamiento, caché, herramientas, títulos, reintentos y cargos fijos de imágenes/video cuando correspondan. Los ejemplos de las pruebas son sintéticos, no tarifas comerciales.

## Integración pendiente
1. El adaptador financeLedger.js está implementado, pero no conectado. Inyectar una base de datos dedicada y un MongoClient autorizado, provisionar las dos colecciones en un replica set de pruebas y comprobar transacciones reales, duplicados concurrentes, fallos y reinicios. No usar la base de producción ni un Map en memoria como límite monetario. Ante conflictos de escritura no recuperables, no invocar el proveedor.
2. Autenticar usuario/tenant y determinar el modelo final en servidor. Reservar atómicamente el costo máximo para los cuatro límites (usuario diario/mensual y plataforma diario/mensual), antes de cada llamada, usando ID único e idempotencia. No confiar en cantidades enviadas por el cliente.
3. Aplicar límites de salida y recursión que hagan válida la reserva. Si no hay tarifa/cota o el almacén falla, rechazar nuevas operaciones sujetas a GUARD cuando se active.
4. Integrar todos los puntos facturables: cliente de agentes, títulos, memoria, herramientas, editor directo de imágenes (imageEditing.js), API externas y reintentos. Auditar rutas de API que no pasan por limitadores de chat.
5. Conciliar con uso del proveedor y sus facturas. Registrar el costo real completo aunque supere la reserva; alertar y bloquear nuevas operaciones cuando se exceda el presupuesto. Liberar únicamente reservas conciliadas; mantener pendientes las llamadas de resultado desconocido. Liquidación idempotente por operación.
6. Usar ventanas UTC y mantener el período original de la reserva al liquidarla. Definir precios de planes, límites y zona comercial con el propietario antes de activar.
7. Panel de administración: costo por usuario, modelo, proveedor y período; reservas pendientes, conciliaciones y alertas. No mostrar claves ni contenido privado.
8. Pruebas en entorno separado: concurrencia, duplicados, reinicios, abortos, recargas, cambios de día/mes, falta de uso, sobrecostos, aislamiento entre cuentas y regresiones de login, fotos, PDF y streaming.

## Pruebas
Desde api: npm test -- --runInBand server/services/Highlander/guardFinance.spec.js server/services/Highlander/financeLedger.spec.js

Las siete pruebas del libro contable se ejecutaron con un doble transaccional en memoria y un ejecutor JavaScript ligero; no equivalen a una ejecución Jest/CI ni verifican MongoDB. Las reservas pendientes conservan el período UTC original. Un identificador de evidencia no demuestra por sí mismo que la factura sea válida: el conciliador deberá verificarla con el proveedor. Todavía no hay registro de ventas, recargas, ingresos, margen ni panel.

No habilitar saldo nativo en producción ni aplicar cambios de esquema hasta revisar impacto sobre usuarios existentes. No desplegar esta rama como control monetario funcional: el adaptador requiere pruebas reales y ninguna ruta de proveedores está integrada todavía.

## Observación de uso (incremento de QA)
HIGHLANDER_USAGE_MONITOR=true habilita observaciones en memoria del proceso de las entradas collectedUsage recibidas por el cliente de agentes para mensaje y título. Identidad del usuario autenticado, máximo 1000 usuarios y 1000 entradas por observación. Ventana diaria UTC; se pierde en reinicios y no agrega réplicas. Los contadores de tokens son campos reportados sin normalizar; no constituyen tokens facturables. No hay deduplicación de callbacks ni cobertura completa de abortos, herramientas, otros endpoints o editor de imágenes. El costo real se devuelve como null; no se presume cero. No toca créditos ni facturación nativa. GET /api/admin/highlander-guard/usage exige JWT, ACCESS_ADMIN y operador explícito sin tenant; sin caché. No habilitar hasta revisar permisos y probar en entorno separado. No se encontró la interfaz del panel administrativo independiente en este repositorio; queda pendiente conectarla. QA cubre lógica pura, no integración real con proveedores o MongoDB.

## Conciliación de proveedores: adaptadores de observación
- OpenRouter: GET https://openrouter.ai/api/v1/generation?id=... con clave del servidor. La respuesta documenta total_cost, id, model e is_byok. providerCosts.js valida coincidencia con recibo interno y mantiene pendientes cancelaciones, BYOK, costos ausentes y errores. El monto es reportado por proveedor, no factura conciliada; se redondea hacia arriba al micro-USD. No se escribe en el ledger ni se invoca el adaptador desde rutas de producción.
- MuAPI: https://muapi.ai/docs/credits documenta cost.amount_usd y refunded por generación. El adaptador registra una observación provisional, nunca una liquidación. Falta verificar el resultado final y reembolsos.
- Groq: https://console.groq.com/docs/billing-faqs y https://console.groq.com/docs/api-reference. El uso de tokens requiere tarifas efectivas y conciliación con factura. No se registra un costo real a partir de tokens.
- Replicate: https://replicate.com/docs/topics/billing/ y https://replicate.com/docs/reference/http/. El tiempo de predicción no basta para modelos con tarifas por entrada/salida. Falta vincular la predicción al cargo y a la factura.
- Antes de activar: persistir la asociación operación/recibo con identidad autenticada, impedir reutilizar el mismo identificador de evidencia en operaciones distintas, conciliar cargos, créditos y reembolsos, verificar cuentas y modelo efectivo. No utilizar información enviada por el usuario como evidencia contable.
- Pruebas con respuestas sintéticas, sin claves reales ni llamadas de pago. No modificar producción ni sus bases de datos.

## Puerta de integración real (2026-12-06)
El workflow Build HIGHLANDER ejecuta finance.mongo.cjs sobre un contenedor temporal MongoDB 8.0, replica set highlander-ci, puerto local 27019. No lee MONGO_URI ni secretos. Comprueba transacciones concurrentes, repetición de reservas y liquidaciones, reinicio del adaptador, aislamiento entre tenants y registro de sobrecostos. Requiere un índice único parcial sobre {provider:1,evidenceId:1} para operaciones con status=settled; la prueba lo crea únicamente en la base descartable. Antes de habilitar el almacén real, provisionar y verificar este índice en una base dedicada autorizada; no usar el almacén sin esta garantía. No hay todavía un conciliador de facturas, una política comercial aprobada ni pruebas completas con sesiones reales. Los monitores de proveedores permanecen opt-in, parciales y no contables. Pruebas HTTP ampliadas a /provider-costs, todavía con autenticación simulada. Mantener rama sin fusionar hasta verificar resultados y entorno de integración.
