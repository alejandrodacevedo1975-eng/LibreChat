# Fase 13 · HIGHLANDER CITY

CITY se abre desde el menú de cuenta existente y consulta las rutas administrativas de COMMAND en GUARD. La opción solo aparece para la identidad propietaria del tenant configurado. La interfaz conserva el chat y las demás opciones administrativas.

## Demostración aislada

1. Configurar COMMAND, la cola y el scheduler continuo en una instancia sintética. Usar el mismo propietario, tenant, directorio privado y lista de agentes permitidos en los procesos correspondientes. Consultar la [configuración base](highlander-command.md) y la [guía del scheduler](highlander-continuous.md). Mantener proveedores y perfiles externos desactivados.
2. En el compositor existente, escribir `/command Asigna una misión a BUILDER: Construye una página empresarial`. Confirmar el plan local. En esta ruta la instrucción se envía a COMMAND y no al modelo del chat.
3. Abrir HIGHLANDER CITY desde el menú de cuenta. Seleccionar BUILDER para ver la instrucción, el avance y los recibos QA. Se puede asignar desde CITY o solicitar la cancelación de una misión activa. La cola conserva el límite de una misión pendiente por propietario, los controles de GUARD y FINANCE y la verificación del scheduler.
4. Enviar `/command Propón marketing: Revisar el borrador de la campaña`. Confirmar la propuesta y abrir la bandeja desde CITY. Aprobar o rechazar requiere una segunda acción explícita. La decisión queda registrada y no ejecuta cambios, gastos ni publicaciones.
5. Consultar el informe UTC y las alertas del monitor existente. Las alertas requieren el permiso de operador GUARD y muestran la última ventana observada. Los valores sin fuente aparecen como no disponibles.

El intérprete funciona offline. Admite `Asigna a` y `Asigna una misión a`, los equivalentes en inglés, varios agentes separados por coma, `y` o `and` y `Propón <dominio>:` o `Propose <domain>:`. Las instrucciones administrativas ambiguas se rechazan. Los agentes admitidos se limitan a BUILDER, ENGINEERING, MARKETING y RESEARCH. El scheduler conserva su lista de agentes autorizados y procesa las misiones COMMAND con la misma cola, bloqueo, controles y presupuesto cero.

## Cobertura de datos

Las tarjetas de ENGINEERING, BUILDER, MARKETING y RESEARCH usan los checkpoints observados del scheduler. Su estado no implica telemetría continua de procesos. La vista de detalle muestra el último trabajo correspondiente de CITY, el gasto registrado para ese trabajo y el resultado por agente cuando existe. El alcance de trabajo proviene de la cola configurada, aislada por propietario y tenant.

CORE, COMMAND, STUDIO, FINANCE, GUARD, QA y MEMORY tienen integración en el repositorio y aún carecen de telemetría individual en CITY. BUSINESS, LABS y SUPPORT se muestran pendientes. Los perfiles externos conservan su bloqueo. Los informes actuales ofrecen datos de misión y observaciones parciales, con los campos contables ausentes cuando no hay fuente.

La demostración de integración usa memoria temporal, procesa una misión real del scheduler con el trabajador offline de BUILDER y comprueba la cancelación de una segunda. Las capturas muestran el componente React en Chromium offline con una lectura sintética generada por ese scheduler. La sesión JWT y el backend HTTP completo no forman parte de la captura. Las pruebas separadas de handlers usan autenticación sintética.

## Supervisor externo autorizado

Preparar una pasarela privada con una identidad independiente incluida en `HIGHLANDER_COMMAND_SUPERVISOR_IDS`. El modelo nunca recibe el JWT. La pasarela se limita a consultar un resumen y proponer decisiones con presupuesto cero. El control de misiones de CITY, la aprobación y la revocación quedan reservados al propietario. No habilitar herramientas genéricas HTTP, shell, acceso al repositorio o ejecución de operaciones.

Antes de conectar ChatGPT, elegir un mecanismo de integración aprobado, configurar autenticación de la pasarela con expiración y revocación, definir validación estricta para las dos operaciones, añadir límites por identidad, minimizar los datos recibidos y verificar el aislamiento de tenant. Cualquier instancia accesible desde Internet requiere autorización expresa, TLS, revisión del acceso y pruebas de revocación y límites. Esta fase no registra ninguna aplicación externa ni activa proveedores.

## Pruebas repetibles

```sh
node --test --test-isolation=none packages/api/qa/highlander-command.node.mjs packages/api/qa/highlander-continuous.node.mjs packages/api/qa/highlander-real-workers.node.mjs
```
