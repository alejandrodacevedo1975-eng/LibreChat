# Fase 16 · Activación segura de COMMAND

Producción confirmada por el propietario en Railway: `highlander/dictation-recovery`, `98c420b94ccc34ec274c9c1755615bbc97f9ffc6`, estado SUCCESS. Esta fase parte de `d2a3e34bc546d2efb9431b3c8658367c61b7c547`.

## Staging local

El staging reutiliza el Dockerfile de HIGHLANDER, con Node 24 fijado para COMMAND y la dependencia `flock`. El Dockerfile de producción usa Node 20 y queda intacto. La topología tiene red Docker interna, un puerto web solo en loopback, un volumen para COMMAND y cola y un MongoDB desechable en memoria sin puerto publicado. La base está fijada a MongoDB 8.0.20 por digest y pierde los datos al detener su contenedor. No montar credenciales, archivos ni volúmenes de producción.

Desde un checkout aislado del commit a ensayar, con Docker Engine y Compose:

```sh
node scripts/highlander/staging/make-env.mjs /ruta/privada/highlander-staging.env
sh scripts/highlander/staging/build-image.sh
docker pull mongo:8.0.20@sha256:098862b1339f031900ca66cf8fef799e616d6324fa41b9a263f2ec899552c1ef
export HIGHLANDER_STAGING_ENV=/ruta/privada/highlander-staging.env
docker compose -f scripts/highlander/staging/compose.yaml config --quiet
docker compose -f scripts/highlander/staging/compose.yaml up -d
```

Si el host usa un proxy de compilación gestionado, `HIGHLANDER_STAGING_CA` admite la ruta a su certificado público autorizado. Mantener la verificación TLS. El archivo de entorno se crea 0600 con claves aleatorias propias y COMMAND desactivado. Nunca pasarlo a `docker compose config` sin `--quiet`, porque la salida normal puede mostrar sus valores.

Registrar un usuario sintético en `http://127.0.0.1:13080`, verificar login y expiración y usar su identificador como `HIGHLANDER_COMMAND_OWNER_ID`. En un ensayo con tenant, configurar el mismo `HIGHLANDER_COMMAND_TENANT_ID`, `HIGHLANDER_ENGINEERING_QUEUE_TENANT` y propietario en la aplicación, la cola y la política privada del scheduler. Habilitar `HIGHLANDER_COMMAND_ENABLED` y `HIGHLANDER_ENGINEERING_QUEUE_ENABLED` después de configurar las dos identidades de prueba. Restringir el registro al terminar el alta. No ejecutar trabajadores externos en este staging inicial.

Pruebas de salida con datos sintéticos:

1. Registro, sesión válida, caducidad y cuenta ajena.
2. Dictado y adjuntos por el flujo habitual. Usar solo fuentes locales, bajo los límites documentados y sin enviar datos a proveedores.
3. CITY desde la cuenta y `/command` con una misión BUILDER offline. Confirmar resultado y cancelación de un ticket separado.
4. Validar acceso y configuración de STUDIO/MuAPI con la red externa desactivada. Una generación real de MuAPI requiere autorización distinta y se verifica aparte.
5. Probar lectura y revocación del supervisor. Pausar y cancelar trabajos admitidos antes de revocar si el incidente lo requiere.

## Credencial renovable y revocación

El operador instala un grant 0600 en el volumen privado de COMMAND, con `id`, `tenant`, `renewalKey` aleatoria de 32 bytes codificada en hexadecimal y `tools: ["panel","agents","report"]`. Añadir el identificador a `HIGHLANDER_COMMAND_SUPERVISOR_IDS`. El grant permanece hasta que el propietario lo retire o revoque la identidad desde COMMAND. Su modalidad renovable rechaza permisos de escritura, independientemente del valor que se intente configurar.

La pasarela Node 24 escucha solo en loopback. Requiere `HIGHLANDER_COMMAND_GATEWAY_PORT`, `HIGHLANDER_COMMAND_UPSTREAM_PORT=13080` y `HIGHLANDER_COMMAND_GATEWAY_CREDENTIALS` apuntando a otro archivo 0600. Ese archivo guarda `renewalKey` y `sha256` del token aleatorio de 32 bytes entregado al GPT, calculado sobre su representación hexadecimal. Guardar el token únicamente en la configuración privada de la integración. Iniciar con `node scripts/highlander/command-readonly-gateway.mjs`. Cada llamada genera una firma interna HMAC ligada a la ruta y a un minuto. El backend acepta el minuto en curso o el anterior. El propietario no renueva manualmente el acceso cada hora. Rotar ambos secretos al terminar el piloto o si se sospecha una filtración.

Quitar el grant o registrar la revocación del supervisor desde la cuenta propietaria bloquea nuevas solicitudes. La cola y COMMAND siguen operando con su identidad propia cuando ChatGPT o la pasarela están desconectados. El propietario conserva la cancelación de tickets y la pausa. La cuota de 30 solicitudes válidas por minuto persiste en SQLite sobre el directorio privado compartido de COMMAND en un único host. Las actualizaciones son atómicas y un reloj atrasado no reinicia la cuota. Si la base de cuota no es accesible se deniega el servicio. Para varias máquinas hace falta un almacén central con transacción consistente.

## Conexión privada y costos

La Acción privada reutiliza el [esquema de tres lecturas](highlander-supervisor-readonly.openapi.json). La publicación sigue pendiente. Previo a activarla, aprobar un TLS válido en puerto 443, limitar el proxy a las tres rutas exactas, limitar tamaño y tasa en el borde y usar únicamente un GPT privado con el token como **API Key → Bearer**. Las rutas de propietario y la base de staging quedan fuera de la pasarela. [Requisitos de GPT Actions](https://developers.openai.com/api/docs/actions/production)

Costo incremental de servicios y APIs en este ensayo local: **USD 0**. Requiere docker/compose existentes, Docker capaz de consumir imágenes públicas, espacio para npm y las imágenes, MongoDB en tmpfs de hasta 1 GiB y capacidad para el build frontend con un límite Node de 6 GiB. La exposición HTTPS y la capacidad de crear Actions pueden depender de la infraestructura y plan existentes. No hay compra ni precio aprobado para recursos externos. El [informe de Fase 15](highlander-final-activation.md) conserva tarifas públicas, límites de Groq y condiciones para modelos locales y externos.

## Evidencia de ejecución

El host Cloud ofreció Docker Engine 29.9.2 y Compose 2.40.3. Compose validó la configuración, levantó MongoDB temporal en la red interna y verificó `ping: 1` y un documento sintético. Después se retiró ese contenedor de staging. El daemon usa VFS y agotó el almacenamiento de 7,9 GiB durante la construcción de la aplicación. Se verificó la descarga de dependencias Alpine con TLS activo tras incorporar la CA pública del proxy. La interfaz web completa aún requiere un host existente autorizado con más espacio Docker o un driver de almacenamiento adecuado.

Las pruebas de loopback verificaron la pasarela sin proveedor, las pruebas multiproceso verificaron la cuota después de reiniciar y el ensayo offline verificó que la cola funciona independientemente del supervisor. Login, dictado, adjuntos, STUDIO/MuAPI y CITY con el servidor completo quedan pendientes. Las comprobaciones de integración anteriores no sustituyen ese ensayo de staging.
