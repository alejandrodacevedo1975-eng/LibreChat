# Fase 17 · Puesta en marcha de HIGHLANDER

## Inventario para decidir alojamiento

| Recurso existente | Evidencia | Costo incremental confirmado |
|---|---|---|
| GitHub Actions del repositorio | Staging real y desechable de Fase 16. Validó MongoDB, registro, JWT y COMMAND después de reiniciar | USD 0 de APIs y USD 0 en servicios contratados por este trabajo. El runner elimina su aplicación y datos al terminar |
| Entorno Cloud disponible | 2 CPU equivalentes, 8 GiB de cgroup, volumen total de 7,9 GiB y un puerto HTTP configurado. Docker con driver VFS agotó el volumen al construir la imagen web | USD 0 de APIs y USD 0 en servicios contratados por este trabajo. La capacidad y permanencia del entorno no se acreditaron para staging persistente |
| Railway | Referencia de producción confirmada por el propietario, `98c420b`. El inventario de solo lectura del proyecto HIGHLANDER AI devolvió únicamente el entorno production. No se consultaron credenciales ni se modificaron servicios o cuotas | Sin costo adicional autorizado |
| Host persistente del propietario | Aún no se conoce un host autorizado ni sus cuotas, tarifas, DNS, retención o espacio Docker | Sin cotización verificable |

El costo exacto de mantener staging persistente queda pendiente de identificar el host. Si ya existe capacidad asignada, el incremento de infraestructura puede ser USD 0, sujeto a confirmar CPU, RAM, disco, backup, transferencia, DNS, TLS y plan ChatGPT. No se necesita un modelo para las primeras tres consultas. La prueba de MuAPI real tiene facturación independiente y requiere autorización.

## Puertas de verificación

- **CITY.** Chromium de escritorio y móvil sobre el componente React con lecturas de una misión sintética que el scheduler realmente procesó. Se verificaron 14 tarjetas, recibo de BUILDER, tres áreas pendientes, confirmación y cierre con teclado. Queda pendiente abrir CITY mediante el menú de una sesión web autenticada en staging persistente.
- **Autenticación.** El staging desechable verificó registro, login, rechazo sin sesión y COMMAND del propietario después de reiniciar. La regresión de renovación de sesión administrativa se incluye en Build HIGHLANDER.
- **Dictado y adjuntos.** Build HIGHLANDER ejecuta disponibilidad de micrófono, Web Speech browser y pruebas de menú, estado de adjuntos y persistencia de almacenamiento. Falta probar micrófono del navegador del propietario, dictado en su navegador de destino y carga/descarga con la misma sesión web de staging.
- **STUDIO y MuAPI.** Las pruebas offline verifican el puente de informe, sus rechazos de configuración y la distinción entre débito provisional de MuAPI y liquidación. Queda pendiente validar el informe con el STUDIO autorizado y, solo con aprobación de consumo, una generación real. Las funciones existentes de STUDIO y MuAPI conservan su código.

## Pasarela HTTPS y primera conexión

1. En el host autorizado, levantar el [staging aislado](highlander-secure-staging.md), probar la interfaz web solo por loopback y comprobar que las bases y volúmenes pertenecen a staging. No usar la base ni los secretos de producción.
2. Crear una identidad de supervisor separada y un grant del propietario 0600 con los tres permisos `panel`, `agents` y `report`. Configurar la pasarela de Fase 16 con su clave interna y el digest del token externo. Ejecutar la pasarela en `127.0.0.1:13081` y su upstream en el puerto de staging que se haya verificado. La firma interna se renueva en cada solicitud y la autorización del propietario persiste hasta la revocación.
3. Con el DNS y TLS aprobados, adaptar [la plantilla de Nginx](../scripts/highlander/staging/command-https.nginx.conf.example) en el bloque `http` de un edge existente. Sustituir el nombre de ejemplo y las rutas del certificado sin copiar secretos al repositorio. Solo los tres POST exactos pueden llegar a la pasarela. Verificar con `nginx -t` antes de recargar. Desde una red externa autorizada, confirmar TLS válido, que una petición sin token devuelve 401 y que `assign` y `propose` devuelven 404. La plantilla se validó en Nginx aislado con un certificado sintético. No está aplicada a un edge real.
4. En ChatGPT, abrir el editor de un GPT privado y añadir una Acción. Importar el [OpenAPI de solo lectura](highlander-supervisor-readonly.openapi.json) con la URL HTTPS aprobada en `servers`. Seleccionar **API Key → Bearer** y guardar el token externo únicamente en el editor de autenticación. Mantener el GPT privado. No usar un JWT del propietario.
5. En Preview, pedir las herramientas `command_panel`, `command_agents` y `command_report`, una a una. Comparar cuenta de pendientes y pausa con COMMAND, agentes observados con el scheduler e informe con el día UTC. Los campos sin datos deben seguir ausentes. Las respuestas deben excluir prompts, usuarios individuales y credenciales.
6. Como prueba de revocación, retirar el grant de staging o revocar la identidad desde COMMAND. Repetir la consulta y exigir 401 o 403. Confirmar que CORE puede seguir operando offline y que el propietario conserva pausa y cancelación. [Autenticación GPT Actions](https://developers.openai.com/api/docs/actions/authentication) · [Requisitos de producción](https://developers.openai.com/api/docs/actions/production)

## Ampliación de permisos

- **Lectura inicial.** Conservar el esquema, grant renovable y proxy limitados a las tres lecturas. Aprobar el resultado de la prueba anterior antes de ampliar.
- **Propuestas.** Autorizar por separado una identidad y canal para `propose`. El flujo existente permite propuestas a costo cero y exige la decisión explícita del propietario. La pasarela renovable de lectura permanece cerrada a escrituras.
- **Asignación.** Aprobar por separado una plantilla inmutable, un agente offline, un tenant, presupuesto cero y un único trabajo cancelable. Usar la API administrativa existente, el scheduler y GUARD/FINANCE. La conexión de un supervisor externo con permiso de asignación exige una revisión específica de su canal y credencial. Las decisiones, permisos, revocación, pausa y ejecución facturada siguen reservadas al propietario.

## Despliegue y reversión

1. Tras autorizar el host, fijar commit e imagen por digest. Registrar versión de Node, base sintética, volúmenes y configuración saneada. No reutilizar el Dockerfile de producción Node 20 para activar COMMAND, que requiere Node 24. Probar todas las puertas en staging con credenciales exclusivas.
2. Exportar la configuración sin secretos, respaldar datos autorizados y calcular hashes. Restaurar primero en un entorno aislado y confirmar que COMMAND permanece pausado, el grant sigue ausente y la cola conserva checkpoints. Guardar la imagen previa y confirmar que puede arrancar.
3. Con aprobación específica de producción, aplicar la imagen acordada con los flags inicialmente desactivados. Verificar salud, sesión, voz, adjuntos y STUDIO, y activar cada fase por separado. Ante un fallo en autenticación, archivos o facturación, cortar el acceso de la pasarela y pausar el scheduler primero.
4. Para revertir, retirar el grant, cancelar trabajos pendientes y detener el scheduler. Desactivar flags, volver a la imagen anterior por digest y restaurar configuración de esa versión. Solo restaurar datos si el propietario autoriza un punto de recuperación concreto y ha confirmado que no se sobrescriben escrituras válidas posteriores. Verificar salud y sesión antes de reabrir tráfico.

## Autorización necesaria

1. Designar un host existente para staging persistente e indicar si se permite iniciar allí Docker, una base sintética desechable y volúmenes aislados. Confirmar cupos y ubicación; este paso puede realizarse con USD 0 de APIs.
2. Autorizar el nombre DNS y el edge TLS existentes, y la creación del GPT privado. Autorizar exclusivamente las tres consultas de lectura con datos sintéticos.
3. Autorizar separadamente propuestas, una misión offline y cualquier prueba real de STUDIO/MuAPI, con presupuesto y alcance definidos.
4. Autorizar explícitamente fusión, despliegue o reversión en producción. El PR permanece en borrador hasta esa decisión.
