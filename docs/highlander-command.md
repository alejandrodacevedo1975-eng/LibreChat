# Fase 12 · HIGHLANDER COMMAND

## Inventario administrativo en bd47745

| Área | Evidencia en el repositorio | Alcance en COMMAND |
|---|---|---|
| Identidad y acceso | `api/server/routes/admin/auth.js` usa JWT y verificación de acceso administrativo. Grupos y roles tienen CRUD, miembros y permisos. Grants expone concesión, revocación y capacidades efectivas. | Identidades explícitas y permisos propios de COMMAND. Los permisos de LibreChat se administran por sus rutas actuales. |
| Usuarios | `routes/admin/users.js` permite listar y buscar con `READ_USERS`. El borrado está comentado. | Propuestas para revisión humana. |
| Configuración, modelos y APIs | `routes/admin/config.js` gestiona configuraciones y overrides por principal. Existen rutas específicas para modelos, endpoints y claves. | Propuestas. El contrato excluye claves, URLs, modelos arbitrarios y cambios automáticos de configuración. |
| Créditos y consumo | `routes/balance.js`, `controllers/Balance.js`, transacciones de agentes y monitores GUARD de uso y costos. | Propuestas y observaciones parciales. Los créditos siguen en su sistema existente. |
| Almacenamiento | `routes/files` e inicialización del adaptador de archivos en `api/server/index.js`. | Propuestas. Sin gestión global de capacidad desde COMMAND. |
| Seguridad y supervisión | `/api/admin/highlander-guard` ofrece seguridad, uso, costos de proveedor, STUDIO y ENGINEERING. El monitor de misiones y trabajadores ya está en esa última ruta. | COMMAND añade control, auditoría y resumen de trabajadores a GUARD. |
| Suscripciones, afiliados, soporte e infraestructura | El inventario de rutas administrativas no contiene endpoints dedicados para estas áreas. La aplicación sí tiene configuración, feedback y comprobaciones de salud. | Dominios preparados para propuestas. Faltan los conectores administrativos y fuentes contables correspondientes. |
| Marketing | CORE coordina misiones NEXUS de marketing. | Propuestas y supervisión existente. Publicación y gestión de campañas quedan fuera de este contrato. |

Se reutiliza el namespace administrativo de GUARD. El panel visual y la integración conversacional siguen pendientes de conectar a esta API. Las pantallas de administración de configuración que ya existen en LibreChat conservan sus flujos.

## Activación aislada y roles

Por defecto COMMAND está desactivado. En un host Linux con Node 24 y `/usr/bin/flock`, crear un directorio absoluto privado modo 0700, propiedad del usuario que ejecuta el API y el scheduler. Mantenerlo separado de los trabajadores, archivos públicos y MongoDB. Configurar las mismas variables en los dos procesos.

- `HIGHLANDER_COMMAND_ENABLED=true`
- `HIGHLANDER_COMMAND_DIRECTORY` apunta al directorio privado compartido únicamente por los dos procesos.
- `HIGHLANDER_COMMAND_OWNER_ID` contiene una única identidad. `HIGHLANDER_COMMAND_TENANT_ID` fija el tenant. Si se omite, se exige un usuario sin tenant.
- `HIGHLANDER_COMMAND_SUPERVISOR_IDS` y `HIGHLANDER_COMMAND_AGENT_IDS` contienen identidades separadas, delimitadas por comas. Una identidad presente en ambos grupos queda denegada.

El API comprueba Bearer JWT, baneo, tenant y rol por operación. Rechaza solicitudes marcadas como cross-site por el navegador. El propietario tiene bandeja, auditoría, informes, decisiones, revocación y pausa. El supervisor puede proponer y leer conteos y estado de trabajadores del ámbito autorizado. Un agente solo puede proponer asuntos de misiones. Revocar una identidad bloquea su acceso a COMMAND en solicitudes posteriores y el scheduler continuo consulta la revocación de su ejecutor. No cambia roles de LibreChat ni cierra otras sesiones.

Las mutaciones usan el bloqueo local de HIGHLANDER y reemplazo atómico del estado privado. El estado ocupa hasta 1 MiB, la bandeja admite 500 entradas y la bitácora conserva las 1000 mutaciones más recientes. La conservación de un histórico más largo requiere archivo externo. El archivo local tiene persistencia entre reinicios del proceso y depende de las garantías del volumen. No es un registro externo inmutable. La pausa la comprueba el scheduler continuo antes de admitir y entre pasos, con comprobaciones de cancelación en vuelo. Otros procesos de LibreChat y motores fuera de ese scheduler conservan sus controles independientes.

## Contrato para una pasarela conversacional

Autenticarse como supervisor en una pasarela de confianza. El controlador del lado servidor retiene el JWT. Un modelo, incluido OpenAI, puede proponer los campos de una operación y recibir un estado resumido. El contrato no entrega credenciales, capacidades administrativas, prompts de otros trabajos ni herramientas de ejecución al modelo. No se provisionaron credenciales ni se invocó ningún proveedor.

| Operación | Petición autorizada |
|---|---|
| Consultar resumen o bandeja | `GET /api/admin/highlander-guard/command` |
| Proponer | `POST /api/admin/highlander-guard/command` con `{"action":"propose","domain":"missions","summary":"Revisar una misión","quoteMicroUsd":0}` |
| Resolver una entrada | Mismo POST con `{"action":"decide","id":"UUID","approved":true}`, solo propietario |
| Revocar | Mismo POST con `{"action":"revoke","id":"ID"}`, solo propietario |
| Pausar o reanudar | Mismo POST con `{"action":"pause","paused":true}`, solo propietario |
| Informe diario UTC | `GET /api/admin/highlander-guard/command/reports/AAAA-MM-DD`, solo propietario |

El presupuesto de COMMAND es USD 0. Una aprobación registra la decisión del propietario y no ejecuta cambios ni autoriza gasto. Las propuestas de transferencias, inversiones y contratación requieren que el propietario actúe por su canal real. La pasarela debe omitir credenciales, datos sensibles y autorizaciones de los resúmenes que envíe.

Los informes se generan a demanda. Las cifras de misión agrupan por fecha de creación UTC y reflejan su estado al consultar. Los monitores actuales pueden aportar consumo y recibos parciales del día, y alertas de su última ventana, solo si el propietario también está habilitado como operador GUARD. Los totales históricos de facturación, ingresos, usuarios e incidencias requieren fuentes durables. Sus campos muestran `null` hasta disponer de esa evidencia.

## Transporte de misiones y QA

El despachador existente de CORE acepta una política de transporte inyectada por código de confianza. El contrato fija versión, trabajador, misión, intento y presupuesto cero. Comprueba autorización y FINANCE antes y después del intercambio, comprueba que el recibo corresponde a la solicitud y exige verificación QA del artefacto. El recibo solo aporta un SHA-256 y metadatos acotados. El plazo del contrato es de 25 segundos y hereda la cancelación del scheduler. Un lanzador real todavía debe matar su proceso hijo al recibir la señal.

Las pruebas ejercitan las tres asociaciones OpenHands/ENGINEERING, OpenManus/BUILDER y Agent Reach/RESEARCH con un intercambio sintético. El CLI del scheduler aún no instala ninguna política externa. Para ejecutar una misión real hacen falta un lanzador administrado, imágenes aprobadas, copias de trabajo aisladas por misión, un transporte al modelo autorizado y QA que compruebe el artefacto físico. CITY puede consumir el estado existente de trabajadores y los datos de COMMAND. STUDIO y MuAPI conservan su integración.

Prueba local sin proveedores:

```sh
node --test --test-isolation=none packages/api/qa/highlander-command.node.mjs packages/api/qa/highlander-continuous.node.mjs packages/api/qa/highlander-real-workers.node.mjs
```
