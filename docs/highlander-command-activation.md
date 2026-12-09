# Fase 14 · Conexión operativa de COMMAND

## API autenticada

El [contrato OpenAPI](highlander-supervisor.openapi.json) contiene diez operaciones concretas. Las lecturas se limitan a la cola COMMAND del propietario y tenant configurados. Usuarios devuelve participantes agregados, consumo devuelve costo de misiones registrado, agentes devuelve agentes observados e incidencias devuelve fallos de misiones. La API excluye cuentas personales, facturas, logs globales e instrucciones privadas. Autorizaciones devuelve el conteo pendiente. Realizar propuestas y asignar son permisos independientes.

Configurar una identidad de supervisor dedicada en `HIGHLANDER_COMMAND_SUPERVISOR_IDS`. Usar `HIGHLANDER_COMMAND_SUPERVISOR_GRANT` con la ruta absoluta a un archivo privado, en un directorio privado fuera del checkout. Generar de forma local 32 bytes aleatorios y codificarlos como 64 caracteres hexadecimales. Calcular SHA-256 de la cadena hexadecimal y guardar solo el hash en el archivo. El secreto en claro se guarda en el almacén de la pasarela. Evitar argumentos de proceso, logs, archivos de historial y mensajes con el secreto.

Campos del archivo, modo 0600:

| Campo | Valor |
|---|---|
| `id` y `tenant` | Identidad del supervisor configurado y tenant de COMMAND |
| `sha256` | Digest hexadecimal del token |
| `issuedAt` y `expiresAt` | Milisegundos UTC, duración máxima de una hora |
| `tools` | Conjunto explícito de operaciones que necesita la pasarela |
| `presets` | Opcional y administrado por el operador. Cada clave fija una instrucción y un arreglo de agentes permitidos |

El servidor lee el archivo en cada operación, autentica el digest en tiempo constante, comprueba identidad, tenant y revocación de COMMAND y aplica 30 peticiones por minuto por proceso para la credencial activa. Para revocar, quitar el archivo o revocar el identificador como propietario. Para rotar, escribir un archivo 0600 en el mismo directorio y reemplazarlo de forma atómica. La revocación bloquea peticiones posteriores. Los trabajos ya admitidos requieren cancelación del propietario. Propuestas y asignaciones pasan por los mecanismos existentes. Las asignaciones tienen presupuesto cero y la lista GUARD del scheduler sigue siendo obligatoria.

## Conectar ChatGPT por etapas

1. Preparar Linux y Node 24 en un host de staging existente. Usar usuario de servicio dedicado, MongoDB local desechable con datos sintéticos y volúmenes 0700 nuevos para la cola y COMMAND. Usar credenciales y claves de sesión generadas solo para staging. Rechazar el arranque si el origen de MongoDB, host, volumen o tenant coincide con producción. Arrancar en loopback y mantener los proveedores desactivados.
2. Antes de habilitar conectividad externa, ejecutar los controles offline de COMMAND y los perfiles Docker. Validar manualmente propuestas y asignación de una plantilla BUILDER con costo cero. Comprobar expiración, revocación y rechazo de una operación fuera del contrato.
3. Con autorización de publicación, configurar HTTPS en una pasarela dedicada y limitar rutas, tamaños, orígenes y tasas. Reemplazar `https://staging.example.invalid` en el esquema. Importar el esquema en una Acción privada de ChatGPT si esa función está disponible en la cuenta. Configurar autenticación API Key de tipo Bearer en el almacén de la integración o usar una pasarela que gestione la rotación de corta duración. Enviar primero solo lecturas con datos sintéticos.
4. Habilitar propuestas tras verificar aislamiento y revocación. Habilitar `assign` únicamente para plantillas revisadas y habilitadas en staging. No entregar al supervisor credenciales de propietario o administración, ni rutas de aprobación, configuración, cancelación o revocación.

## Lanzadores y bloqueos

GitHub Actions construye las tres imágenes existentes desde sus versiones fijadas. El lanzador de compatibilidad aplica UID sin privilegios, contenedor de solo lectura, red desactivada, límites y limpieza. Localmente se necesita Docker operativo y las imágenes previamente construidas. El lanzador no utiliza claves ni volúmenes de producción.

OpenHands, OpenManus y Agent Reach conservan sus perfiles bloqueados para misiones reales. OpenHands y OpenManus necesitan un modelo autorizado, una copia desechable del proyecto y QA independiente de artefactos. Agent Reach necesita un canal de red específico aprobado o el broker de RESEARCH con catálogo y política definidos. El lanzador preparado verifica compatibilidad, que por sí sola no autoriza ejecución de misiones. La CLI de OpenManus aún requiere una comprobación de inicialización con configuración operativa. No se habilita egress general ni acceso a Docker desde un trabajador.

## BUSINESS, LABS y SUPPORT

| Área | Piezas para reutilizar | Pendiente |
|---|---|---|
| BUSINESS | Dominios COMMAND de afiliados, suscripciones, gastos e inversiones, FINANCE y decisiones del propietario | Fuentes durables, reglas de negocio y adaptadores autorizados |
| LABS | Cola ENGINEERING, aislamiento, QA, pilotos offline y catálogo de trabajadores | Registro de experimentos, política de datos y evaluación |
| SUPPORT | Feedback de chat, monitor GUARD y propuestas de soporte | Bandeja de casos, clasificación y flujos con datos personales |

El trabajo local y Docker offline consume USD 0 de APIs. Infraestructura, almacenamiento, una posible suscripción de ChatGPT y modelos externos quedan sujetos al entorno elegido y a aprobación. No se provisionaron servicios ni se registró ninguna Acción externa. CITY, STUDIO y MuAPI conservan sus rutas y diseño.
