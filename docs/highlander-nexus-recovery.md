# Fase 8 · Recuperación de NEXUS

Estado: alcance y orden de recuperación preparados. Falta recibir y verificar `NEXUS-RECUPERACION.tar.gz`. El recuento de 19 archivos Python procede del propietario y está pendiente de cotejo con el archivo. El respaldo será la fuente de los contratos y la lógica.

## Inventario del respaldo

1. Recibir el archivo como adjunto privado. Calcular SHA-256 y enumerar miembros sin importarlos ni descomprimirlos sobre el repositorio.
2. Rechazar rutas absolutas, escapes del directorio de extracción, enlaces, dispositivos, duplicados y tamaños fuera de los límites de inspección. Leer los archivos válidos en una copia desechable. Mantener cualquier credencial, configuración privada o dato real fuera del PR y de los registros.
3. Levantar por archivo las entradas y salidas, dependencias, licencias, pruebas recuperables y efectos externos. Buscar equivalentes en HIGHLANDER. Marcar como recuperable, reutilizable, dependiente de autorización o sin evidencia. No deducir funciones a partir de un nombre.
4. Añadir adaptadores mínimos para la lógica recuperada. Validar con datos sintéticos, red deshabilitada y ejecución acotada por GUARD y FINANCE. Reutilizar el mismo artefacto si el original ya cumple su contrato.

## Orden de recuperación

| Prioridad | Capacidades por cotejar con el respaldo | Primera comprobación offline |
|---|---|---|
| 1 | Reasoning Engine, Opportunity Scorer, Idea Generator | Conservar contratos de datos y salidas. Fijar ejemplos y comprobar que CORE puede delegar y que MEMORY conserva los resultados. |
| 2 | Viral Analyzer, YouTube, Agent Reach | Reproducir análisis e ingestión con fixtures sintéticos. Catalogar autenticación, destinos y costes antes de habilitar conectores. |
| 3 | Content Factory | Verificar la composición de tareas y artefactos. Reutilizar STUDIO para operaciones multimedia que ya cubra su integración con MuAPI. |
| 4 | OpenManus, OpenHands | Determinar con el respaldo qué son adaptadores existentes y qué versiones esperan. Probar contratos y cancelación con dobles. La ejecución futura exige aislamiento y permisos explícitos de herramientas. |

CORE coordina y delega. GUARD decide identidad, destinos y permisos del servidor. FINANCE deniega operaciones con consumo de API en esta fase. MEMORY guarda trabajo y checkpoints. QA valida contratos, fallos, cancelación y ausencia de efectos externos. Cada capacidad se empieza a integrar solo después de localizar y cotejar su implementación original.

La preparación se realiza en el PR #6 en borrador. Quedan fuera de esta etapa cambios a STUDIO y MuAPI, diseño, MongoDB, Railway, publicación de contenido y llamadas reales a proveedores.
