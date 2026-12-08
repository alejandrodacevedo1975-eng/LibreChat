# HIGHLANDER AUTÓNOMA · prueba aislada de fase 6

## Entorno y separación

Usa un host Linux de pruebas con Node.js 24, Git, flock y acceso a un Docker dedicado al entorno aislado. El trabajador no es el proceso de LibreChat. No montes bases, credenciales, repositorios ni servicios de producción. La copia de código que ejecuta QA se monta de solo lectura dentro de Docker, sin red y con permisos restringidos de Node.js. El proceso supervisor es el único que puede abrir la credencial de prueba y acceder al endpoint del proveedor. La inyección en el código candidato y el montaje del socket Docker dentro del contenedor están fuera del diseño.

Desde un directorio padre privado, usa una ruta absoluta nueva y un identificador de operador de staging:

```sh
node scripts/highlander/staging.mjs init /ruta/privada/piloto USUARIO_DE_STAGING
node scripts/highlander/staging.mjs submit /ruta/privada/piloto
node scripts/highlander/staging.mjs preflight /ruta/privada/piloto
```

La precarga crea un Git sintético con el reto `longestQuietWindow`, que busca la ventana contigua más larga bajo un límite de carga, manteniendo el orden y los empates. La ruta real contiene un módulo defectuoso, pruebas y la instrucción. No contiene una solución preprogramada. La precarga comprueba sintaxis y espera un fallo funcional inicial. La simulación de CI usa un replay separado de la ruta real.

La cola guarda el propietario y tenant, conversación, instrucción y estado. Un trabajador exclusivo procesa el ticket, y MEMORY guarda el análisis, intentos, reservas y resultados. Un reinicio puede continuar el mismo ticket con la misma política y permiso dentro de su plazo original de cinco minutos. Una reserva sin conciliar bloquea llamadas adicionales. El directorio mantiene un máximo de 128 tickets; el operador puede archivar un entorno completo tras el piloto. El marcador privado `.emergency-stop` en el directorio de cola interrumpe nuevas operaciones y se revisa durante la ejecución.

## Chat, administración y mantenimiento

Para conectar un LibreChat de staging existente, configura estas variables solamente en ese entorno:

| Variable | Valor |
|---|---|
| `HIGHLANDER_ENGINEERING_QUEUE_ENABLED` | `true` cuando se desea probar el chat. Por defecto está desactivado. |
| `HIGHLANDER_ENGINEERING_QUEUE_DIRECTORY` | Ruta absoluta al subdirectorio `queue` del piloto. |
| `HIGHLANDER_ENGINEERING_QUEUE_OWNER` | ID exacto del usuario de staging autorizado. |
| `HIGHLANDER_ENGINEERING_QUEUE_TENANT` | Tenant exacto del usuario. Sin valor se exige tenant nulo. |
| `HIGHLANDER_ENGINEERING_MONITOR_ENABLED` | `true` si se desea consultar el monitor protegido. |
| `HIGHLANDER_ENGINEERING_REPORT_DIRECTORY` | Ruta absoluta al subdirectorio `jobs` del piloto. |
| `HIGHLANDER_SECURITY_OPERATOR_IDS` | Lista de operadores GUARD ya soportada, solo identidades de staging. |

El comando `/engineer INSTRUCCIÓN` usa el compositor existente y permite observar o cancelar el trabajo. Para el piloto real pega exactamente la instrucción que devuelve `init` o `submit`. El servidor verifica JWT, tenant, propietario y bloqueo de cuenta. El monitor existente `GET /api/admin/highlander-guard/engineering` agrega estados de cola a las métricas de ingeniería. No devuelve instrucciones ni código. CLI y chat comparten la misma cola si apuntan al mismo volumen local.

Para preparar mantenimiento, coloca una copia Git independiente y autorizada en `/ruta/privada/piloto/maintenance-copy`. Ejecuta `node scripts/highlander/staging.mjs maintenance /ruta/privada/piloto SHA`. Este paso inventaría archivos y prepara el texto de un PR para revisión sin escribir en el árbol. La autorización de la prueba sintética no habilita cambios ni envío de código del repositorio HIGHLANDER a un proveedor.

## Autorización de la prueba real

Groq es el primer motor del piloto y usa el adaptador compatible ya preparado. Evalúa `openai/gpt-oss-20b` como primer candidato por tamaño y `llama-3.3-70b-versatile` como posible referencia, únicamente si el catálogo de la cuenta, la capacidad de devolver JSON y las tarifas vigentes se confirman antes de emitir el permiso. No se verificó disponibilidad mediante llamadas reales. OpenRouter usa el mismo protocolo con permiso separado, respaldo automático desactivado y un modelo abierto elegido por el operador. Codex permanece como alternativa preparada mediante el SDK oficial y requiere el trabajador autorizado de la fase 5 y un control independiente de gasto. Muse sigue desactivado.

Tras una autorización expresa, el operador crea un JSON privado modo 0600 con:

- `consent` igual a `AUTHORIZED_SINGLE_SYNTHETIC_TRIAL`.
- `provider`, `model`, `jobId`, `owner`, `tenant`, `revision` e `instructionSha256` exactos.
- `expiresAt` en milisegundos Unix, futuro y a un máximo de una hora al cargarlo.
- `maxMicroUsd` de hasta 10000, `inputRate` y `outputRate` positivos en micro-USD por millón de tokens. Se deben verificar las tarifas de la cuenta y el modelo.
- `providerHardCapConfirmed: true` solo después de comprobar fuera de HIGHLANDER un límite duro de gasto equivalente en el proveedor o sus credenciales desechables. El campo registra la confirmación del operador. El programa no consulta ni configura el límite del proveedor.

La autorización queda vinculada al ticket, al usuario, al tenant, al commit y al SHA-256 de la instrucción. Solo un permiso puede ocupar el marcador persistente del piloto. El trabajador verifica esa autorización antes de cada llamada y abre el archivo privado de la credencial solo después de reservar presupuesto. La credencial no va en el chat, los archivos de proyecto, los argumentos ni el permiso. El último argumento de este comando es la **ruta** a la credencial privada, no su valor.

```sh
HIGHLANDER_PILOT_STAGE=isolated node scripts/highlander/staging.mjs run-authorized \
  /ruta/privada/piloto /ruta/privada/permiso.json /ruta/privada/credencial
```

Presupuesto máximo de aplicación: **USD 0.01**, un único ticket, cinco llamadas, 20 000 tokens totales reservados y 1 000 tokens de salida por llamada. El costo se reserva con precios conservadores y se estima con los tokens declarados por el proveedor. Como ejemplo hipotético, a USD 0.29 por millón de entrada y USD 0.59 por millón de salida, 4 000 tokens de entrada y 1 500 de salida cuestan USD 0.002045. Este ejemplo no es una tarifa verificada. Si no se puede confirmar el límite del proveedor, las tarifas, la compatibilidad del modelo y el entorno aislado, el permiso no debe emitirse.
