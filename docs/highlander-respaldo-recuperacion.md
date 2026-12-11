# HIGHLANDER — Respaldo y recuperación de MongoDB

Estado: scripts listos y probados **solo con herramientas simuladas** (stubs de `mongodump`/`mongorestore`). Todavía **no** se han ejecutado contra ninguna base real. Hay que hacer el primer respaldo y una restauración de prueba en staging, con autorización del propietario.

## Requisitos
- Ejecuta siempre los scripts con `bash` delante (`bash scripts/highlander/backup-mongo.sh …`): en GitHub se guardan sin permiso de ejecución.
- MongoDB Database Tools (`mongodump`, `mongorestore`) ≥ 100.3, porque los scripts usan `--config`. También `node`, `sha256sum` y, si se cifra, `gpg`.
- La conexión se pasa **solo por variable de entorno**:
  - `MONGO_URI`: la base de origen.
  - `RESTORE_MONGO_URI` (opcional y recomendada): un clúster aislado de pruebas donde restaurar. Si falta, se usa `MONGO_URI`.
- Los scripts **nunca imprimen la URI** ni la ponen en la línea de comandos, así que no aparece en `ps`. La escriben en un archivo de configuración temporal con permisos 0600 y lo borran al salir. Si algún mensaje de las herramientas incluye la URI, se reemplaza por `mongodb://[OCULTO]`.
- No guardes la URI en archivos del repositorio ni en `.env` versionados.

## Respaldo
```bash
MONGO_URI="$MONGO_URI" bash scripts/highlander/backup-mongo.sh --out /ruta/segura/respaldos \
  [--db LibreChat] [--gpg-recipient <ID-de-clave-pública>]
```
Genera estos archivos:
- `<base>-<AAAAMMDDTHHMMSSZ>.archive.gz`, o `.archive.gz.gpg` si se cifra. Los archivos se crean con permisos 0600.
- `…archive.gz.manifest.json`, con:
  - `format`, `createdAt` y `database` (solo el nombre de la base);
  - `sha256` del archivo y `encrypted`;
  - `collections` con el conteo de cada colección según `mongodump`;
  - `restoreVerifiedAt`.
- Si `HIGHLANDER_BACKUP_STATUS_FILE` está definida (ruta absoluta), el manifiesto se copia ahí. La pestaña **Respaldos** del panel admin lee ese archivo y muestra:
  - **al día** si el respaldo tiene ≤ 26 h;
  - **atrasado** si tiene más;
  - **sin configurar** si no hay archivo de estado;
  - **ilegible** si no se puede leer.

Recomendaciones:
- Hacer un respaldo diario.
- Guardarlo fuera del mismo proveedor que la base, en un volumen o almacenamiento distinto y con cifrado GPG.
- Conservar 7 respaldos diarios y 4 semanales.
- La programación periódica (cron del servidor o un job) la decide el propietario. Los scripts no crean tareas.

## Restauración (por defecto, a una base NUEVA)
```bash
RESTORE_MONGO_URI="$URI_CLUSTER_PRUEBAS" bash scripts/highlander/restore-mongo.sh \
  --archive /ruta/LibreChat-20261211T030000Z.archive.gz
```
1. Verifica que el `sha256` del archivo coincida con el manifiesto **antes** de tocar la base. Si no coincide, sale con código 2.
2. Restaura en `<base>_restore_<fecha>` usando `--nsFrom/--nsTo`. **Nunca escribe en la base original por defecto.**
3. Compara los conteos que informa `mongorestore` con los del manifiesto. Escribe `…restore-<fecha>.json` con el resultado de cada colección. Si algo no coincide o hay fallos, sale con código 3.
4. Si todo cuadra y existe `HIGHLANDER_BACKUP_STATUS_FILE` con el mismo sha256, marca `restoreVerifiedAt`. El panel lo muestra como «Restauración verificada».

### Sobrescribir la base original (solo emergencias, con autorización del propietario)
```bash
MONGO_URI=... bash scripts/highlander/restore-mongo.sh --archive <archivo> \
  --target-db LibreChat --drop --confirm "SOBRESCRIBIR LibreChat"
```
Sin la frase exacta `SOBRESCRIBIR <base_destino>`, el script se niega a:
- restaurar sobre la base de origen;
- usar `--drop`.

Antes de sobrescribir, hay que hacer un respaldo nuevo del estado actual.

## Códigos de salida
| Código | Significado |
|---|---|
| 0 | Respaldo creado o restauración verificada |
| 1 | Uso incorrecto: falta la URI o la confirmación, o el nombre es inválido |
| 2 | Fallo de la herramienta o de integridad: `mongodump`/`mongorestore` falló o el sha256 no coincide |
| 3 | La restauración terminó, pero los conteos no coinciden con el manifiesto |

## Simulacro recomendado (staging)
1. Hacer un respaldo de la base de staging.
2. Restaurarlo en un clúster o base aislada (`RESTORE_MONGO_URI`).
3. Revisar el informe `restore-*.json` con `ok: true`.
4. Arrancar una instancia de staging apuntando a la base restaurada y comprobar login, conversaciones y archivos.
5. Borrar la base `_restore_` cuando se termine. Ese borrado es manual y deliberado.
6. Anotar la fecha del simulacro.

## Pruebas
- `node --test api/server/routes/admin/__tests__/highlander-backup.node.cjs` (real local sin IA, con stubs). Comprueba:
  - sintaxis;
  - que la URI no aparezca en la salida, los argumentos ni los manifiestos;
  - permisos 0600;
  - restauración en una base nueva;
  - que sin la confirmación se niegue a sobrescribir;
  - que detecte un sha256 alterado;
  - que detecte conteos distintos;
  - que no deje un archivo parcial si falla.

## Limitaciones
- Los conteos vienen de los registros de las herramientas (`done dumping …` y `finished restoring …`). No es una comparación documento a documento.
- Los conteos de `mongodump` son del momento del volcado. Para tener consistencia puntual en un replica set conviene `--oplog`, que hoy no está activado (respaldo por base).
- Los archivos subidos a almacenamiento externo (imágenes, PDF) **no** están en MongoDB y necesitan su propio respaldo.
