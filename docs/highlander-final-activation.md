# Fase 15 · Revisión y autorización de activación

## Base y preservación

Revisión inicial del PR #6 en `069254e4a89c0c9dbe3cc44970329c9803f22499` contra su base declarada de producción, `highlander/dictation-recovery` en `98c420b94ccc34ec274c9c1755615bbc97f9ffc6`. GitHub devuelve 19 commits por delante, 0 por detrás y 100 archivos en la comparación inicial. El merge base coincide con la base y el PR era fusionable según GitHub. La coincidencia con el binario desplegado solo se confirma mediante el SHA de despliegue que proporcione el propietario. [Comparación](https://github.com/alejandrodacevedo1975-eng/LibreChat/compare/98c420b94ccc34ec274c9c1755615bbc97f9ffc6...069254e4a89c0c9dbe3cc44970329c9803f22499)

El diff inicial añade el adaptador y las pruebas de STUDIO en AUTONOMY. La implementación operativa de MuAPI, rutas de autenticación, rutas de voz y manejo de archivos adjuntos quedan fuera del diff. Sí cambia `ChatForm.tsx`, que comparte la composición y el envío de mensajes. Previo a activar, probar en el mismo staging la entrada normal, dictado y envío con adjuntos, refresco y expiración de sesión, vista previa y descarga, STUDIO y selección de MuAPI con facturación deshabilitada. Para MuAPI, una generación real requiere aprobación distinta.

## Estado de las 14 fases

| Fase | Evidencia | Límite de activación |
|---|---|---|
| 1 · CORE | Planifica, delega y verifica pilotos offline | Agentes externos todavía bloqueados |
| 2 · Integración de chat | Cola, cancelación, persistencia y artefactos aislados | Feature flags y volumen privado |
| 3 · BUILDER | Generación HTML/CSS/JS y QA offline | Verificar alcance offline y modelos antes de activar motores externos |
| 4 · ENGINEERING | Copia autorizada, pruebas, informe e interruptor | Pruebas de repositorio sintético |
| 5 · Motores | Adaptadores Codex/Groq/OpenRouter y reservas | Falta autorizar transporte y facturación de cada proveedor |
| 6 · Staging | Cola y flujo de ensayo aislado disponibles | Falta ejecutar LibreChat completo con DB desechable y probar autenticación normal |
| 7 · Groq | Preflight, conciliación y límites internos | El tope efectivo de USD 0,01 del proveedor sigue sin acreditarse |
| 8 · NEXUS | Recuperación de módulos y fixtures originales | Cobertura varía por integración |
| 9 · NEXUS y CORE | Rutas offline de MARKETING/RESEARCH, QA y recuperación | Conectores externos desactivados |
| 10 · Continuidad | Scheduler con checkpoints, reanudación y bloqueo local | Un host; falta validar operación prolongada |
| 11 · Trabajadores | Imágenes fijadas y comprobaciones Docker sin red | No se verificaron misiones reales con los tres SDK |
| 12 · COMMAND | Roles, propuestas, auditoría acotada y pausa | Fuentes contables históricas y auditoría durable externa pendientes |
| 13 · CITY | 14 áreas; misión BUILDER offline en demostración | BUSINESS, LABS y SUPPORT pendientes; cobertura de telemetría parcial |
| 14 · Supervisor | API versionada por contrato, scopes, expiración y revocación | Falta conexión ChatGPT real y transporte de misiones externas |

## Riesgos y criterios de salida

- **Identidad externa.** El acceso del supervisor usa una credencial bearer y el límite está en memoria por proceso. Para acceso externo usar un único staging, TLS, límite por credencial en la pasarela, una cuenta de prueba y rotación. No entregar JWT de propietario. Verificar en staging que una petición expirada, revocada, fuera de tenant o a una ruta no permitida se deniega.
- **Carrera de revocación.** Quitar un grant bloquea llamadas posteriores. Una operación admitida antes de revocar puede seguir en la cola. Al responder a incidentes, pausar el scheduler y revisar/cancelar trabajos activos.
- **Exactitud de informes.** CITY y la API de supervisión exponen cobertura real del scheduler. Los estados de perfiles, observaciones de seguridad y costos de misiones tienen ámbitos distintos. Ninguno autoriza inferir facturación real, usuarios globales o disponibilidad de agentes externos.
- **Compatibilidad.** La rama es integrable según GitHub. Pruebas sintéticas y compilación no certifican ausencia de vulnerabilidades. Se requiere regresión funcional con la sesión, el navegador y los archivos reales de staging, y revisión de dependencias antes de abrir el servicio a Internet.
- **Contención de trabajadores.** El probe de Docker no ejecuta una misión real ni valida egress. Mantener los perfiles bloqueados hasta que cada trabajador tenga artefactos verificables, identidad aislada y transporte aprobado.

## Staging

El ensayo ejecutable reutiliza CORE, COMMAND y la cola. Crea un cuarto temporal con permisos privados, ejecuta una misión BUILDER offline, valida un grant de solo lectura, comprueba expiración y revocación y restaura copias verificadas en directorios nuevos. No arranca el servidor web ni requiere MongoDB. Ejecutar `node scripts/highlander/rehearse-activation.mjs`.

El entorno de trabajo tiene Linux, Node 24, 8 GiB de cgroup, 2 CPU equivalentes y alrededor de 7 GiB disponibles. El socket Docker local devuelve permiso denegado, y no existe `mongod` en PATH. GitHub Actions sirve para CI y pruebas Docker sin credenciales. El staging completo necesita un host ya autorizado con Docker y MongoDB desechable, almacenamiento privado y red independiente. La existencia de ese host, sus cuotas y su costo siguen por confirmar. Validar en loopback antes de cualquier publicación.

| Fase de arranque | Configuración |
|---|---|
| LibreChat staging | `HOST=127.0.0.1`, `PORT` reservado para staging, `MONGO_URI` de la base desechable, `DOMAIN_CLIENT` y `DOMAIN_SERVER` exclusivos. Generar claves de sesión y cifrado propias según la configuración LibreChat. |
| CORE y cola | `HIGHLANDER_ENGINEERING_QUEUE_ENABLED=true`, `HIGHLANDER_ENGINEERING_QUEUE_DIRECTORY`, `HIGHLANDER_ENGINEERING_QUEUE_OWNER`, `HIGHLANDER_ENGINEERING_QUEUE_TENANT`. Configuración privada del scheduler, mismo propietario/tenant y solo BUILDER en el primer ensayo. |
| COMMAND y CITY | `HIGHLANDER_COMMAND_ENABLED=true`, `HIGHLANDER_COMMAND_DIRECTORY`, `HIGHLANDER_COMMAND_OWNER_ID`, `HIGHLANDER_COMMAND_TENANT_ID`. CITY usa el menú existente. Usar volúmenes distintos de producción. |
| Supervisor | `HIGHLANDER_COMMAND_SUPERVISOR_IDS` y `HIGHLANDER_COMMAND_SUPERVISOR_GRANT`. Grant 0600 fuera del checkout con `tools: ["panel","agents","report"]`, caducidad máxima de una hora y sin plantillas. |
| Trabajadores externos | Mantener `externalWorkers` sin configurar. Añadir únicamente el trabajador individual aprobado después de validar lanzador, aislamiento, modelo o broker de red y QA. |

Empezar con toda integración desactivada. Activar CORE offline, después COMMAND/CITY con el propietario sintético y después la lectura externa. Probar OpenHands, OpenManus y Agent Reach por separado en el orden que apruebe el propietario. Los dos primeros requieren el entorno de ejecución y modelo; el último requiere destinos públicos aprobados en el broker.

## ChatGPT en solo lectura

1. Usar una **Acción de un GPT privado** en una cuenta con permiso para crearla. Importar únicamente [el esquema de solo lectura](highlander-supervisor-readonly.openapi.json). Cambiar el servidor a la URL HTTPS de staging aprobada. OpenAI exige TLS 1.2 o superior, puerto 443 y certificado público válido. La pasarela publica exclusivamente las tres rutas exactas `POST` de lectura y preserva cuerpos `{}`. [Requisitos de GPT Actions](https://developers.openai.com/api/docs/actions/production)
2. En la configuración de Actions, seleccionar **API Key → Bearer** y guardar el token de staging únicamente en el control de autenticación. El operador genera un token aleatorio de 32 bytes, configura el SHA-256 de su representación hexadecimal en el grant y rota la clave al caducar. Para evitar cambiar la configuración del GPT en cada rotación, una pasarela autorizada puede retener y rotar su credencial interna por separado. [Autenticación de GPT Actions](https://developers.openai.com/api/docs/actions/authentication)
3. En la vista previa privada, ejecutar primero `command_panel`, luego `command_agents` y `command_report`. Usar solo datos sintéticos. Confirmar que el resultado concuerda con CITY, que no se exponen instrucciones privadas y que se rechazan rutas de escritura aunque alguien las agregue al esquema. Después revocar el grant y comprobar la denegación.
4. Si la cuenta no dispone de GPT Actions, confirmar el producto disponible antes de elegir OAuth o una app MCP. El endpoint actual es una API REST compatible con el esquema de Actions. Una app MCP requiere un servidor y una revisión específicos.

## Costos verificables

- Ensayo local y trabajadores offline en la fase, **USD 0 de API**. Reusar un host ya pagado con capacidad suficiente puede tener costo incremental de infraestructura de USD 0. No hay host confirmado para la prueba completa, ni cotización verificada de una instancia nueva, dominio o plan ChatGPT.
- Modelo abierto local, **USD 0 de API**. Qwen2.5-Coder 1.5B Q4_K_M tiene 986 MB de pesos. El 7B tiene 4,7 GB. Los pesos no incluyen RAM de inferencia, imágenes ni espacio temporal. Validar capacidad con el contexto y concurrencia reales antes de autorizar. [Perfiles y tamaños](highlander-real-workers.md)
- Groq publica **USD 0,17 por millón de tokens de entrada** y **USD 0,36 por millón de salida** para `openai/gpt-oss-20b`. 4 000 tokens de entrada y 1 000 de salida estiman USD 0,00104. La cuenta y sus tarifas aplicables deben confirmarse. La documentación del proveedor admite retraso y exceso del límite organizacional. El piloto sigue bloqueado si el propietario exige una garantía de USD 0,01. [Tarifas](https://console.groq.com/docs/models) · [Límites](https://console.groq.com/docs/spend-limits)

## Respaldo, recuperación y reversión

1. Registrar SHAs de aplicación, imagen y workflows. Registrar nombres y permisos de flags, volúmenes y versiones sin valores de secretos. Pausar COMMAND y detener el scheduler. Revocar el grant. Comprobar trabajos activos antes de tomar copias.
2. Respaldar directorios privados completos y la base de staging con herramientas autorizadas, en destino cifrado con permisos restrictivos. Conservar checkpoints, marcadores de cancelación y registros de conciliación junto con sus manifests SHA-256. Tratar los secretos y claves por su almacén. Evitar sobrescribir registros o reutilizar autorizaciones de proveedor tras una restauración.
3. Restaurar en volúmenes nuevos. Verificar hashes y permisos, mantener el scheduler pausado y el grant ausente. Cargar un trabajo de control y validar el estado. En este ensayo se restauraron dos archivos sintéticos. La restauración de MongoDB y copias de volumen completas sigue como ensayo previo a operación.
4. Para revertir staging, cerrar la pasarela, detener el scheduler, desactivar los flags y volver a la imagen anterior fijada por digest. Volver a abrir primero lectura local. Cualquier reversión de producción o restauración de datos vivos necesita autorización independiente.

## Decisiones que debe autorizar el propietario

1. Confirmar el SHA desplegado y el host, capacidad, cuota y ubicación de los datos de staging, junto con permiso para usarlo con una base desechable.
2. Autorizar el ensayo completo en staging con datos sintéticos, credenciales efímeras y **USD 0 de APIs**.
3. Autorizar por separado el dominio/pasarela HTTPS y la creación de una Acción privada de ChatGPT con los tres permisos de lectura.
4. Autorizar cada prueba de agente real, con una misión concreta, entorno, lista de destinos o modelo y límite de llamadas. Para un modelo facturado, aprobar el presupuesto y el método de conciliación. El requisito de tope estricto de Groq sigue bloqueando ese piloto.
5. Tras revisar evidencias y recuperación, autorizar explícitamente cualquier fusión, despliegue, cambio de producción o gasto.
