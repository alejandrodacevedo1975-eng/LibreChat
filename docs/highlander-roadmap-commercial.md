# HIGHLANDER AI — registro de decisiones y próximos pasos
Fecha: 2026-12-05. Documento de planificación; no cambia producción.
## Decisiones comerciales
- Mercado: Colombia, México y España. Priorizar GPT y Gemini en México; Claude para tareas profesionales; Groq para velocidad y costo bajo. No confundir encuestas o tráfico referido con número de usuarios activos.
- Mantener los precios públicos de vista previa hasta aprobación de nuevas tarifas. México: escenario de precios MXN 109/299/1499/2999/6999, aún propuesta.
- API: usuario acepta reducir el presupuesto de suscripciones del 30% al 20% del precio bruto. Actualizado a 20% en guardPlanBudget.js; seis pruebas del presupuesto superadas en simulación. Medir calidad y consumo antes de publicar; incluye financiación de API, no otros servicios.
- Afiliados: solo ventas directas pagadas, no registros. Básico/Plus 20%; Pro/Business/Enterprise 10%; Gratis 0%. Retención de 30 días y exclusión de fraude/reembolso; seis meses de comisiones por referido como propuesta pendiente de confirmación expresa. Sin multinivel.
- FINANCE: conciliación, comisiones, retiros, estados financieros; GUARD comprueba fraude y límites; pagos mediante software determinista, idempotencia y autorización humana al inicio. Sin permisos bancarios para el LLM.
## HIGHLANDER FREE (propuesta solicitada)
Objetivo: cero costo marginal de inferencia de API por usuario gratuito, no prometer cero costo total ni disponibilidad ilimitada. No fallback a modelos pagos. No usar claves filtradas, cuentas múltiples para evadir cuotas ni automatizar servicios de chat de consumo.
Fuentes revisadas 2026-12-05:
- https://openrouter.ai/collections/free-models/ — 20 RPM, 50 RPD; hasta 1000 RPD con compra de USD10 en créditos, según condiciones de cuenta.
- https://console.groq.com/docs/rate-limits — GPT-OSS 20B y 120B: referencia Free 30 RPM, 1000 RPD, 8000 TPM, 200000 TPD por modelo; límites compartidos por organización, verificar cuenta y términos comerciales.
- https://ai.google.dev/gemini-api/docs/pricing — algunos modelos gratuitos; revisar cuotas, elegibilidad de uso comercial y tratamiento de datos antes de uso público.
- https://developers.cloudflare.com/workers-ai/platform/pricing/ — 10000 neuronas diarias gratuitas según plan/modelo, no equivalen a tokens.
- https://github.com/pacocartones/free-llm-api-hub — directorio de proveedores, no genera créditos; verificar cada fuente oficial y condiciones.
- https://github.com/mlc-ai/web-llm — ejecución local en navegador WebGPU, sin API por inferencia; requiere comprobar compatibilidad, memoria, descarga, calidad, licencia del modelo y rendimiento de teléfonos económicos.
- https://github.com/ggml-org/llama.cpp — inferencia propia, costos de hardware/hosting/energía, no es infraestructura gratis.
### Diseño a implementar (no activo)
1. Crear catálogo separado de modelos de costo cero, con precios verificados, términos y privacidad aprobados; claves con permisos y facturación separados donde el proveedor lo permita; no reutilizar rutas premium. Si no es posible garantizar costo cero, no habilitar esa ruta.
2. GUARD contabiliza cupo global por proveedor/modelo y usuario antes de cada llamada; reservas atómicas de solicitudes y tokens, límites de concurrencia, límites por minuto/día y reposición conforme a proveedor. Incluir contexto, sistema, historial, salida, razonamiento, títulos, herramientas y reintentos; desactivar tareas auxiliares no presupuestadas. Rechazar si cuota o tarifa desconocida, agotada o cambia; sin fallback pago. Verificar precio cero de variantes y bloquear auto/rutas no verificadas.
3. Propuesta inicial para piloto: tres ventanas de 8 horas, máximo 3 mensajes por ventana por usuario y límite de 1500 tokens de entrada total y 300 tokens de salida incluyendo razonamiento, sujeto a cupo global disponible; no prometer 9 mensajes por día ni 8 horas de uso continuo. Ajustar tras medición. Indicador de cupo, próximo intento y explicación sencilla. No asumir que ventana reinicia cuota externa.
4. Probar WebLLM opcional en dispositivos compatibles, sin subir información al proveedor externo; no hacer descarga automática grande ni exigirlo en dispositivos lentos. Infraestructura propia solo si pruebas de costo/rendimiento justifican.
5. Registro verificado, limitación por cuenta y señales de abuso proporcionadas, prevención de bots, protección privacidad, límite de concurrencia y cola acotada; no bloquear permanentemente por IP compartida.
6. Pruebas de saturación, costo cero, bloqueo de fallback, cuota agotada, concurrencia, reinicio, cambios de precios y regresión de fotos/PDF/login. Si no existe capacidad gratuita suficiente, lista de espera o límites claros; nunca financiar automáticamente exceso con créditos premium.
Ejemplo de escala: 10000 activos x 10 solicitudes = 100000 diarias. Cuota gratis de 200000 tokens/día de GPT-OSS 20B a 1000 tokens totales por consulta da como máximo 200 consultas por día por ese límite, antes de otros límites. No hay evidencia de una API gratis ilimitada que cubra ese volumen.
## Orden de trabajo y estado
1. CORE: selector inicial en producción, no supervisor multiagente completo. Mantener login Google, adjuntos, PDF, diseño y cuentas existentes.
2. GUARD: módulos experimentales de reserva y liquidación, adaptador premium aislado, presupuesto comercial y comisiones en rama highlander-guard. No conectado a chat real. 20% actualizado y probado en simulación; faltan pruebas reales aisladas y reconciliación. No activar gasto antes de autorización.
3. FREE: guardFree.js, catálogo de candidatos guardFreeCatalog.js y adaptador aislado guardFreeText.js implementados; 18 pruebas simuladas superadas entre ambos conjuntos. Catálogo vacío por defecto; faltan aprobación comercial/privacidad por proveedor, clave separada, validación de precio en vivo, provisión de cuotas, auditoría persistente e integración segura en rutas. Requiere pruebas reales aisladas antes de activación.
4. Catálogo premium: revisar IDs/precios/condiciones de OpenRouter, GPT/Gemini/Claude, permisos por plan, clave independiente con límite externo, prueba aislada autorizada.
5. FINANCE: pasarela, webhooks firmados, conciliación, afiliados y retiros con auditoría; seguridad y verificación de pagos antes de cobrar.
6. QA y RESEARCH: precisión, fuentes, investigación y validaciones sin duplicar costo automáticamente.
7. STUDIO, BUILDER y ADS: creación/edición de imágenes, video con créditos, web básica gratuita con límites, apps y sandbox aislado, publicación/dominos, publicidad y presupuesto de Meta del usuario.
8. Escala: métricas, carga, capacidad, rentabilidad, protección de datos, soporte, despliegue gradual.
No modificar MongoDB, credenciales, producción, diseño, funciones de archivos/fotos ni otros proyectos sin autorización. Registrar cambios, pruebas y bloqueos en GitHub.
