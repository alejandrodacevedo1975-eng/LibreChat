# HIGHLANDER ADMIN / AI / STUDIO — puente de actividad
Código en ramas de desarrollo: LibreChat PR #3, highlander-admin PR #1, highlander-studio-private PR #2 (depende de PR #1 de STUDIO).

## Configuración futura (no activar todavía)
- STUDIO: HIGHLANDER_STUDIO_REPORT_ENABLED=true y HIGHLANDER_STUDIO_REPORT_TOKEN (64 caracteres hexadecimales generados aleatoriamente de forma segura).
- AI backend: HIGHLANDER_STUDIO_REPORT_ENABLED=true, HIGHLANDER_STUDIO_REPORT_ORIGIN (origen HTTPS verificado del despliegue STUDIO), el mismo token dedicado.
- Guardar el token exclusivamente en los gestores de secretos de ambos servidores, nunca en el cliente, repositorio, logs o chat. No reutilizar JWT, clave de proveedor ni SESSION_SECRET.
- ADMIN utiliza su sesión existente; AI exige JWT, ACCESS_ADMIN y operador incluido expresamente en la lista autorizada. No necesita el token de STUDIO.
- Probar con usuario ordinario, operador válido, sesión caducada y token inválido; probar timeout y respuesta no válida. Sin datos de producción hasta verificar entorno.
- El reporte agrega únicamente Generation creadas en el día UTC; no incluye Creation u otras rutas. Los créditos son los descontados asociados a generaciones no reembolsadas, no ingresos. Las cotizaciones incluyen operaciones pendientes y fallidas y no son facturas. No vincula cuentas ni unifica saldos. Sin migración de datos.
- Desactivación: poner HIGHLANDER_STUDIO_REPORT_ENABLED=false en ambos servidores. No cambia los servicios de generación ni el esquema de BD.
- Falta confirmar alojamiento real de ADMIN/STUDIO, probar credenciales y conectividad HTTPS en entorno autorizado, verificar consulta Prisma contra PostgreSQL de pruebas, reconciliar facturas, cuentas y saldos. No declarar integración comercial operativa antes de estas pruebas.
