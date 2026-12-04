# HIGHLANDER CORE — fase 1 experimental

La rama incorpora un supervisor determinista que puede seleccionar los motores ya configurados, no agentes LLM adicionales. No hace llamadas extra al clasificador, no crea agentes persistentes ni modifica MongoDB o credenciales.

- Activación experimental: HIGHLANDER_CORE_ENABLED=true, únicamente en un entorno de pruebas independiente.
- Consultas normales: ruta rápida existente; frases explícitas de complejidad: Pro; imágenes adjuntas: ruta visual existente.
- Documentos, conversaciones existentes, regeneración, modos elegidos manualmente y herramientas especiales mantienen la ruta anterior.
- La selección se limita a la primera solicitud de una conversación nueva. No hay cambio dinámico de modelos durante el historial ni fallback automático.
- Los tres modos visibles se conservan hasta comprobar en extremo a extremo que fotos, edición, PDF, streaming y conversaciones continúan funcionando.

## Pruebas
Ejecutar desde api: npm test -- --runInBand server/services/Highlander/coreRouter.spec.js

Antes de producción: validar autenticación Google y correo/contraseña, chat rápido, Pro, fotos propias y edición, PDF, respuestas en streaming, permisos de archivos, límites y costes. Probar desconexión y reanudación, cambios de contexto y restauración con bandera desactivada. No usar la base de datos de producción para pruebas.

## Fases siguientes
1. Auditar subagentes nativos y compatibilidad de herramientas de los proveedores. Diseñar grafo supervisor/especialistas con permisos mínimos y configuración de prueba aislada.
2. Añadir delegación limitada, presupuestos y control de errores. QA/GUARD no pueden dar privilegios nuevos ni ejecutar acciones no autorizadas.
3. Probar selección contextual en cada turno, incluyendo mensajes con adjuntos previos.
4. Unificar presentación de modelos solamente después de pruebas de regresión y autorización de despliegue. Los nombres comerciales no deben afirmar que la empresa entrenó motores de terceros.
