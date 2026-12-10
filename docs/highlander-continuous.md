# HIGHLANDER AUTONOMÍA CONTINUA

## Scheduler compartido

`node scripts/highlander/continuous.mjs DIRECTORIO_COLA CONFIG_PRIVADA` ejecuta un ciclo corto sobre la cola existente de ENGINEERING con el mismo flock exclusivo. El CLI de staging reserva el manejo de tickets antiguos. El ciclo continuo procesa tickets de misión de su política. Los checkpoints de cola recuerdan orden, cursor, intento, plazo y evidencia. MEMORY de cada agente conserva sus resultados. Las ocurrencias usan un UUID determinista por nombre e intervalo UTC. Se recupera primero una ocurrencia pendiente. Las ventanas anteriores se agrupan y nunca se reproducen todas.

La configuración privada JSON empieza con `owner: {user, tenant}`, `schedule`, `everyMinutes` entre 15 y 1440, `instruction` y `agents` en orden, seleccionados de `research`, `engineering`, `builder`, `marketing`. Para ENGINEERING se requiere la política privada `engineering: {repository, revision, source, test}` de un Git sintético autorizado. RESEARCH y MARKETING reciben `fixtures` con los datos sintéticos ya usados en NEXUS. Consulta la prueba de integración para un ejemplo reproducible. El archivo JSON debe tener modo 0600 y la ruta de la cola debe ser absoluta y privada. Usa anfitrión independiente, Node.js 24, Git, flock y Docker disponible en `/usr/bin/docker`. Las imágenes `node:24-bookworm-slim` y `python:3.12-slim` se cargan antes de ejecutar y los trabajadores usan `--pull=never`.

Con COMMAND habilitado, `owner.user` debe coincidir exactamente con `HIGHLANDER_COMMAND_OWNER_ID`. Si `HIGHLANDER_COMMAND_TENANT_ID` está vacío, escribe `"tenant": null` en el JSON privado. Si contiene un tenant, copia su valor exacto. Un tenant omitido, una cadena vacía en el JSON o un alcance distinto impiden que arranque el ciclo. La cola y COMMAND deben tener configurado el mismo propietario y tenant para que CITY admita y liste misiones.

CORE planifica el orden desde la lista autorizada. GUARD controla propietario y agente. FINANCE comprueba gasto cero. El supervisor limita cada misión a cuatro agentes, cada etapa a dos intentos de despacho, cada despacho a 30 segundos y el total persistente a cuatro minutos. El CORE de NEXUS conserva su límite interno de dos intentos cuando el tiempo de despacho lo permite. Los trabajadores evalúan sus resultados antes de marcar la etapa verificada. Las siguientes etapas reciben los códigos de evidencia permitidos. SIGTERM suspende el ciclo y la cola puede retomarlo dentro del plazo con los intentos restantes. La cancelación explícita y el apagado global usan los controles existentes de la cola. Al agotar el presupuesto de intentos, se registra un estado final.

## Ejecución recurrente en un servidor de pruebas

Ejemplo de unidad local por instalar únicamente en el anfitrión segregado autorizado:

```ini
# highlander-continuous.service
[Service]
Type=oneshot
User=highlander-staging
WorkingDirectory=/opt/highlander-staging
ExecStart=/usr/bin/node /opt/highlander-staging/scripts/highlander/continuous.mjs /var/lib/highlander-staging/queue /etc/highlander-staging/continuous.json
TimeoutStartSec=270
NoNewPrivileges=true

# highlander-continuous.timer, archivo separado
[Timer]
OnCalendar=*-*-* *:00/15:00
Persistent=true
[Install]
WantedBy=timers.target
```

El usuario del servicio necesita acceso al Docker dedicado de staging. Este acceso es privilegiado en el host y nunca se entrega al código candidato. No montes la red, los secretos, el socket o la base de producción dentro de los contenedores. La política de ejemplo no se instaló ni se activó. Para operación 24/7, rota el volumen de cola cuando llegue al límite existente de 128 tickets y conserva el archivo de evidencias para auditoría. Ejemplo de estimación de infraestructura, no cotización: a USD 0,01–0,03 por hora durante 730 horas, el anfitrión supone USD 7,30–21,90 al mes, más disco, copias y transferencia si se facturan. La ejecución offline tiene USD 0 de consumo de APIs.

## Evidencia y alcance de los trabajadores

El monitor existente de ENGINEERING expone el orden, agente actual registrado en el checkpoint, progreso, intentos, última actualización, resultados resumidos, procedencia y coste cero. La marca de tiempo permite distinguir un checkpoint en curso de uno detenido. Se conserva el control administrativo existente y no se exponen instrucciones, parches ni fixtures.

- ENGINEERING lee y repara una copia sintética mediante sus validadores y Docker existentes. BUILDER genera y verifica archivos con el compilador existente.
- MARKETING y RESEARCH reutilizan NEXUS en Docker. La lógica Python corre realmente. Las respuestas de modelos, transcripciones y fuentes son sintéticas.
- Se recuperó el parseo JSONL de OpenHands y el contrato de salida de OpenManus. Agent Reach reutiliza su capa de lectura con un fixture. El registro de destinos sigue vinculando OpenManus a BUILDER y OpenHands a ENGINEERING. Los tres contratos se prueban offline. Las dependencias externas y su compatibilidad de instalación no están verificadas, y no se instalan ni habilitan los SDK, binarios o transportes reales.
- STUDIO y MuAPI quedan fuera de esta preparación.


## HIGHLANDER CODE y puntos de control de CITY

ENGINEERING admite perfiles de transporte `openhands` y `codex`. El CLI estándar los bloquea. Un anfitrión autorizado puede aportar una política al punto de entrada `tickContinuous`. La política verifica propietario, perfil y misión, autoriza costo cero y ejecuta mediante `createMissionTransport`. El recibo está ligado a misión, perfil e intento. QA debe verificar el artefacto identificado por su hash. Un intercambio de prueba se registra como simulación por defecto.

Para OpenHands, reutilizar el perfil de contenedor existente y su contrato de misión. Para Codex, reutilizar `createEngineeringCodex` con `createOfficialCodexAdapter`, o `createMeteredCodexEngine` cuando haya un proveedor autorizado y un presupuesto distinto aprobado. El transporte continuo actual solo acepta costo cero. Antes de conectar un ejecutor, fijar versiones y validar la eliminación del proceso al cancelar, el acceso exclusivo a una copia sintética desechable y el presupuesto del modelo. Ningún motor se inicia por elegir un perfil en el JSON.

CITY obtiene el último punto de control por agente del historial de la cola para el propietario y tenant configurados. Una fecha ausente significa que no se observó un punto de control. Una fecha registrada indica cuándo quedó guardado el evento y no actúa como señal de vida del proceso. Los agentes sin historial de cola continúan sin métricas individuales.

Para reproducir la comprobación del tenant nulo con la cola en un directorio temporal:

```sh
node --test --test-isolation=none --test-name-pattern='null tenant' packages/api/qa/highlander-command.node.mjs
```

La prueba usa los manejadores reales de COMMAND y los endpoints que consulta CITY con autenticación sintética. Comprueba admisión, suspensión antes del despacho, recuperación, evidencia de BUILDER verificada por QA, reapertura de la memoria y cancelación. No instala servicios ni necesita Docker para BUILDER.
