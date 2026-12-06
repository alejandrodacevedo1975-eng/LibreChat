# HIGHLANDER GUARD — defensa en profundidad

Estado: propuesta técnica en rama de pruebas. No es una certificación ni garantiza invulnerabilidad. No modificar producción ni contratar servicios sin aprobación. Conservar Google OAuth, chat, fotos, PDF y editor.

## Evidencia revisada
- api/server/middleware/requireJwtAuth.js: autenticación Passport/JWT y contexto tenant.
- api/server/routes/admin/users.js: JWT y capacidades administrativas.
- api/server/index.js: mongoSanitize, CORS y rutas de archivos; CORS general merece revisión de orígenes antes de cambiarlo.
- api/server/middleware/limiters/messageLimiters.js: limitadores existentes; Railway tiene límites de usuario y concurrencia configurados.
- api/server/services/Highlander/imageEditing.js: editor con llamada directa al proveedor; requiere cobertura financiera y límites propios.
- No se ha verificado MFA obligatorio, cifrado de datos en reposo, protección DDoS, configuración real de cookies, cobertura integral de autorización ni recuperación de copias.

## Prioridad P0 — cuentas y datos
- Revisar y exigir MFA para administradores, con recuperación comprobada; usar capacidad administrativa del servidor, nunca un rol recibido del navegador.
- Validar autenticación, autorización por objeto y tenant en cada ruta. Probar con dos cuentas ficticias que no puedan leer chats, fotos, PDF, archivos, créditos ni datos de la otra.
- Credenciales solo en almacenes de secretos del servidor. Minimizar permisos, separar claves de proveedores y ambientes, rotar ante sospecha y evitar registrarlas en logs.
- Verificar TLS, cifrado de almacenamiento, expiración/revocación de sesiones, cookies Secure/HttpOnly/SameSite según flujo, OAuth state/PKCE y límites de recuperación de contraseña.

## Prioridad P1 — IA y economía
- Contenido de páginas, PDFs, fotos, resultados de herramientas y mensajes se trata como datos no confiables. No delegar permisos ni decisiones contables al modelo.
- Herramientas con permisos mínimos, lista de acciones/destinos autorizados, validación de parámetros, aprobación humana para acciones de alto impacto. Evitar enviar secretos al contexto del modelo.
- Ejecutar código no confiable únicamente en un sandbox aislado, sin credenciales ni acceso a red por defecto.
- FINANCE: reservar costo antes de cada llamada, incluidas herramientas/títulos/editor/reintentos; conciliar con evidencia auténtica del proveedor. Denegar si no hay política o reserva. financeGateway.js es un componente interno aún no conectado.
- Separar saldo comercial de costo real; validar webhooks de pagos con firma, consultar estado al proveedor, verificar moneda/importe y usar idempotencia antes de acreditar.

## Prioridad P2 — red y continuidad
- Auditar CORS/CSRF y cabeceras de seguridad con pruebas de Google OAuth, streaming y multimedia. Evitar confiar en cabeceras de tenant o IP de clientes; verificar proxy.
- Evaluar WAF, mitigación DDoS y protección contra bots; comprobar exposición de dominios alternativos antes de considerar cerrada la protección perimetral.
- Validar tipos, tamaños y propiedad de archivos; evaluar escaneo de malware y aislamiento de parsers.
- Auditoría de dependencias y secretos en CI; no ejecutar código de PR no confiable con secretos.
- Logs de eventos de seguridad minimizados, sin texto de conversaciones ni tokens; alertas, backups cifrados y restauración probada. Plan de respuesta y reversión.

## Puerta de publicación
Pruebas de autorización, escalamiento de privilegios, aislamiento, rate limits, seguridad de IA, cargas de archivo, recuperación, contabilidad concurrente y regresiones. No declarar implementada una protección hasta verificarla. No fusionar esta rama como protección completa.

## Referencias públicas
- https://openai.com/security-and-privacy/
- https://openai.com/business-data/
- https://openai.com/index/designing-agents-to-resist-prompt-injection/
- https://genai.owasp.org/top-10-for-llm-applications-2026/
