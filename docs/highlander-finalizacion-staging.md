# Finalización · rama `highlander/finalizacion-staging`

Base: `highlander/railway-staging` @ `59ddf7d04` (rama que alimenta STAGING). Producción confirmada por el propietario: `98c420b94` (`highlander/dictation-recovery`). No se toca `main` ni producción.

## Correcciones incluidas

| Área | Archivo | Cambio |
|---|---|---|
| Seguridad 2FA | `api/server/routes/auth.js`, `middleware/limiters/twoFactorIpLimiter.js` | El limitador por IP (10 intentos / 5 min) existía sin montar; ahora protege `/api/auth/2fa/verify-temp`. Mensaje en español |
| Seguridad 2FA | `api/server/controllers/auth/TwoFactorAuthController.js` | Solo acepta el token temporal de 2FA (`HS256`, `twoFAPending: true`, `userId` válido); un token de sesión normal no completa este paso |
| Seguridad generación | `api/server/routes/agents/index.js` | Stream y cancelación usan `canAccessGenerationJob` (falla cerrado si el trabajo no tiene dueño) |
| Seguridad cuentas | `api/server/services/AuthService.js` | Sin correo configurado, en producción ya no se devuelve el enlace de restablecimiento a quien lo pida (evita tomar cuentas ajenas) |
| Costos | `api/server/services/Highlander/imageEditQuota.js`, `GeminiImageGen.js` | Edición de fotos de pago: cupo diario por usuario (por defecto 3, `HIGHLANDER_IMAGE_EDIT_DAILY_LIMIT`, máximo 50), atómico y persistente en `/data/highlander-demo-budget/image-edits-v1`. Sin volumen persistente no se llama al proveedor. El nivel `premium` queda bloqueado salvo `HIGHLANDER_IMAGE_PREMIUM_ALLOWED=true` |
| Almacenamiento | `scripts/highlander-storage-start.sh` | Crea `/data/highlander-command`, `/data/highlander-autonomy` y `/data/highlander-queue` (0700, usuario `node`) para COMMAND, BUILDER del chat y la cola |
| Marca | `api/server/routes/config.js`, `client/src/routes/Layouts/Startup.tsx`, `AuthService.js`, `.env.example`, `client/index.html` | Título por defecto «HIGHLANDER AI» (producción hoy muestra `appTitle: "LibreChat"`), `lang="es"` |
| Marca | `client/src/components/Chat/Footer.tsx` | Pie por defecto «HIGHLANDER AI» en lugar de «LibreChat vX» cuando no hay `CUSTOM_FOOTER` |
| Marca | `client/src/components/Chat/Menus/Endpoints/ModelSelector.tsx` | Conversaciones del endpoint `groq` sin modo comercial muestran «HIGHLANDER» y no el nombre real del modelo |
| Idioma | `client/src/components/Messages/Content/Error.tsx` | Errores en español; el error crudo del proveedor ya no se muestra al cliente |
| Idioma | `client/src/store/language.ts` | Español (`es-ES`) por defecto si el usuario no eligió idioma |
| Diseño | `packages/client/src/theme/context/ThemeProvider.tsx` | Tema negro por defecto si el usuario no eligió tema (antes dependía del modo claro/oscuro del teléfono) |
| BUILDER | `packages/api/src/highlander/autonomy/project.mts` | Precios en pesos: acepta `290.000` o `320000` hasta 100.000.000 y los muestra como `$290.000`; antes descartaba precios > 10.000 y ponía productos de ejemplo |

## Variables recomendadas solo para STAGING

Sin valores secretos. Configurar en Railway STAGING (`e0ad3407-71fc-4911-b910-106a58839d43`):

| Variable | Valor sugerido | Motivo |
|---|---|---|
| `APP_TITLE` | `HIGHLANDER AI` | Marca |
| `CUSTOM_FOOTER` | `HIGHLANDER AI` | Marca |
| `RAILWAY_VOLUME_MOUNT_PATH` | `/data` (volumen montado en `/data`) | Adjuntos persistentes y cupos |
| `HIGHLANDER_CORE_ENABLED` | `true` | Fotos en el modo por defecto van al motor visual (Groq gpt-oss solo admite texto) |
| `HIGHLANDER_IMAGE_EDITING` | `false` hasta decidir presupuesto | Gasto real en OpenRouter |
| `HIGHLANDER_IMAGE_EDIT_DAILY_LIMIT` | `3` | Tope por usuario y día |
| `HIGHLANDER_ENGINEERING_QUEUE_ENABLED` | sin definir / `false` | Exigido por `docs/highlander-staging-controls.md` |
| `HIGHLANDER_COMMAND_DELEGATED_ASSIGNMENT_ENABLED` | sin definir / `false` | Igual |
| `HIGHLANDER_COMMAND_DIRECTORY` | `/data/highlander-command` | Si se activa COMMAND |
| `HIGHLANDER_AUTONOMY_CHAT_DIRECTORY` | `/data/highlander-autonomy` | Si se activa `/build` |
| `ALLOW_PASSWORD_RESET` | `false` hasta tener correo | Recuperación de contraseña requiere SMTP |

## Pruebas

- Prueba local real (sin IA) del cupo de edición: `node --test api/server/services/Highlander/qa/imageEditQuota.node.cjs` → 3/3.
- Nueva aserción en `packages/api/qa/highlander-autonomy-project.node.mjs` para precios en pesos (pendiente de ejecución en CI).
- El resto de suites (Jest, build del cliente) debe correr en GitHub Actions; ver el informe de finalización.

## Prueba con IA real en STAGING (tope de gasto)
- `HIGHLANDER_STAGING_AI_TEST=true` + `HIGHLANDER_STAGING_AI_BUDGET_USD` (0 < tope ≤ 0.20) habilitan la prueba. Sin tope válido, todo gasto queda bloqueado.
- El servidor bloquea chat y editor de fotos en cuanto el gasto del día (UTC) alcanza el tope: toma el mayor entre créditos descontados y tokens a tarifa techo (0,50/1,00 USD por millón).
- El guardia pre-deploy de Railway STAGING solo admite `GROQ_API_KEY` y `OPENROUTER_KEY` con esas dos variables; cualquier otra clave de proveedor sigue rechazada.
- Al terminar: reactivar la pausa de gasto, quitar las claves y `HIGHLANDER_STAGING_AI_TEST`.

## Saldo único y tarifas reales
- `balance.autoRefillEnabled: false`: sin recargas automáticas hasta que Alejandro apruebe cantidades.
- Edición de fotos, imagen demo y video demo descuentan del mismo saldo (1 crédito = 1.000 tokenCredits = USD 0,001) con costo fijo por operación: `HIGHLANDER_CREDITS_PHOTO_EDIT`, `HIGHLANDER_CREDITS_DEMO_IMAGE`, `HIGHLANDER_CREDITS_DEMO_VIDEO`. Por defecto 0 = sin cobro. Cuentan contra creditsDay del plan.
- `tokenConfig` por endpoint custom en librechat.yaml: tarifas reales por modelo (USD por millón). LibreChat por defecto cobraba gpt-oss-20b a 0,05/0,20, por debajo de la tarifa Groq vigente.

## Reserva atómica de presupuesto (antes de cada llamada al proveedor)
- `api/server/services/Highlander/providerBudget.js` envuelve `globalThis.fetch` al arrancar (después de conectar Mongo). Toda llamada POST a groq, OpenRouter (chat, imágenes, videos) u otros proveedores conocidos reserva primero el costo MÁXIMO con `$inc` condicional en `highlander_spend_budgets_v1` (gastado + reservado + monto ≤ tope). Cada reintento del SDK es una llamada nueva y reserva de nuevo.
- Si no cabe, la base falla o faltan ajustes → respuesta 402 `x-should-retry: false` sin llamar al proveedor (falla cerrado).
- Liquidación: con `usage` de la respuesta (cost USD o tokens × tarifa) se cobra el real. Error, cancelación, corte o sin `usage` → queda cobrado el máximo y se registra «pendiente_conciliacion» en `highlander_spend_reconciliation_v1` (visible en Panel → Límites). Nunca se devuelve automáticamente.
- Presupuestos: plataforma diario/mensual (todo: chat, imágenes, videos, COMMAND/CITY/CODE, reintentos), usuarios gratuitos juntos diario/mensual y, si `HIGHLANDER_STAGING_AI_TEST=true`, el total de la prueba (`HIGHLANDER_STAGING_AI_BUDGET_USD`, máx. 0,20). Tope 0 = bloqueado.
- Plan Gratis: solo `HIGHLANDER_FREE_MODELS` (por defecto gpt-oss-20b y openrouter/free); CORE no sube a un gratuito al modo Pro.
- Panel → Límites: presupuesto de gratuitos y costo por operación (créditos) editables, con auditoría; las variables `HIGHLANDER_FREE_BUDGET_DAY_USD`, `HIGHLANDER_FREE_BUDGET_MONTH_USD`, `HIGHLANDER_CREDITS_*` son solo el valor inicial. Costo 0 = operación bloqueada.
- El usuario ve en su menú de cuenta: créditos disponibles, consumidos hoy y este mes.

## Bloqueos sin descuento y nombres comerciales hacia el cliente
- Un mensaje bloqueado ANTES del proveedor (presupuesto, tope de prueba, cupo diario o ajustes inválidos) no descuenta nada del saldo nativo: `providerBudget.wrapSpendMethods` omite `spendTokens`/`spendStructuredTokens` cuando el contexto del mensaje quedó bloqueado y ninguna llamada salió al proveedor. Si alguna llamada salió (aunque luego falle), se descuenta como siempre. Prueba: `node --test api/server/services/Highlander/qa/bloqueoSinDescuento.node.cjs`.
- `api/server/services/Highlander/publicAliases.js` (montado en `api/server/index.js` antes de las rutas): para clientes no ADMIN, las respuestas JSON y eventos SSE de `/api/*` (salvo `/api/admin`) sustituyen los nombres reales por alias: `groq` → `highlander-texto`, `openai/gpt-oss-20b` → `highlander-motor-rapido`, `openai/gpt-oss-120b` → `highlander-motor-pro`, `openrouter/free` → `highlander-motor-visual`, `openrouter` (defaultParamsEndpoint) → `custom`. De entrada, los alias de `endpoint`/`model` y de `/api/agents/chat/<endpoint>` vuelven al nombre real antes de validar (también en subidas multipart, después de multer). Los ADMIN ven los nombres reales. Desactivar solo la salida: `HIGHLANDER_PUBLIC_ALIASES=false`. Prueba: `node --test api/server/services/Highlander/qa/publicAliases.node.cjs`.
- El cliente reconoce `highlander-texto` como endpoint HIGHLANDER (botones Cámara/Galería/Archivos, selector y texto «Mensaje HIGHLANDER»).
