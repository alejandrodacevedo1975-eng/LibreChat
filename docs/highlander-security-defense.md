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

## Controles preparados en la rama (no desplegados)
- Protección 2FA: limitador independiente por IP, validación del propósito del JWT temporal y formato de códigos.
- Aislamiento: propiedad explícita en streaming/estado/cancelación y verificación del propietario/tenant del saldo.
- Protección web opcional: HIGHLANDER_ORIGIN_GUARD=true y HIGHLANDER_ALLOWED_ORIGINS (lista de orígenes HTTPS exactos, incluir el origen administrativo real); HIGHLANDER_SECURITY_HEADERS=true activa nosniff y referrer-policy. Desactivados por defecto. Rechaza orígenes de navegador no autorizados en métodos no seguros de /api; permite solicitudes sin Origin para compatibilidad con clientes API. No equivale a una protección CSRF completa ni sustituye autenticación, CORS o WAF.
- Evento de origen rechazado sin registrar contenido del usuario; se eliminó el log del cuerpo de cancelación. No hay alertas externas ni monitorización completa todavía.
- 15 comprobaciones de la lógica web reproducidas en Node local; la suite Jest y pruebas de integración siguen pendientes. Probar Google OAuth, admin, PWA, streaming, PDF/fotos, clientes API y preflight antes de activar; no aplicar CSP/HSTS o cambios de DNS sin verificar compatibilidad y ruta de reversión.
- No se ha instalado un firewall ni mitigación DDoS. Evaluar proveedor y verificar cobertura de todos los hostnames, incluido el de Railway; no cambiar DNS sin inventario de registros de correo y de dominio.

## QA automatizado y alertas (fase inicial)
- securityEvents.js define eventos mínimos permitidos y clasificación por umbrales; no almacena IP, identidad, mensajes ni credenciales. Todavía no tiene almacenamiento, agregación temporal ni envío de alertas.
- qa/guard.node.cjs comprueba reglas web, propiedad de generaciones, presupuesto, conciliación y privacidad sin dependencias ni secretos.
- .github/workflows/highlander-guard-qa.yml ejecuta el conjunto en GitHub Actions con permiso de lectura, sin conexión a producción. No se considera una puerta obligatoria de fusión hasta configurar protección de rama. Resultado CI pendiente de confirmar.
- Cloudflare Free tiene 11 registros presentes según capturas del propietario; DNSSEC de Spaceship desactivado el 5 de diciembre de 2026 (hora Colombia). No cambiar servidores de nombres hasta verificar expiración del DS antiguo y revisar valores DNS completos, correo y reversión. No se modifica DNS desde esta rama.

## Monitor y reportes (incremento siguiente)
- HIGHLANDER_SECURITY_MONITOR=true habilita contadores por minuto locales al proceso y alertas de umbral en logs; se conectaron denegaciones de origen, acceso a generaciones y rate limit de 2FA. Por defecto está deshabilitado; no hay almacenamiento duradero, notificación externa ni agregación entre réplicas. Los contadores se reinician al cambiar de minuto o reiniciar el proceso.
- GET /api/admin/highlander-guard requiere JWT, ACCESS_ADMIN y el ID explícito de un operador sin tenant en HIGHLANDER_SECURITY_OPERATOR_IDS. Respuesta no cacheable. No configurar IDs sin revisar identidad administrativa y ejecutar pruebas de autorización reales; no se conecta aún a una interfaz gráfica.
- financeReport.js agrega montos liquidados y reservas pendientes por usuario, exclusivamente sobre registros de una misma organización, sin acceso a MongoDB. No es una factura ni prueba que los proveedores hayan sido conciliados. Falta conectar el ledger persistente, verificar precios y uso, y definir permisos y período del reporte antes de exponerlo.
- QA ampliado a 25 casos unitarios sin dependencias. Confirmar resultado de CI por commit; todavía no cubre integración Express, autenticación real ni proveedores.

## Referencias públicas
- https://openai.com/security-and-privacy/
- https://openai.com/business-data/
- https://openai.com/index/designing-agents-to-resist-prompt-injection/
- https://genai.owasp.org/top-10-for-llm-applications-2026/
