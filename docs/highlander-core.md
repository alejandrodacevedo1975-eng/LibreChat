# HIGHLANDER CORE — fase experimental

El supervisor determinista selecciona un motor de los ya configurados. No invoca un clasificador LLM adicional ni crea agentes persistentes. No se han incorporado proveedores premium, agentes autónomos adicionales, cambios de esquema ni credenciales.

## Activación y reversión

- HIGHLANDER_CORE_ENABLED=true habilita el selector experimental.
- HIGHLANDER_SINGLE_HEADER_ENABLED=true, junto con la bandera anterior, habilita la marca única y el menú superior compacto.
- Sin ambas banderas, el selector manual permanece disponible. No activar ambas en producción antes de pruebas integrales.
- Solo se usa la configuración de modelos aprobada; los controles de acceso, validación del modelo, adjuntos, edición de imágenes y streaming existentes siguen en su ruta original.

## Selección
- Chat nuevo normal: motor rápido. Frases explícitas de complejidad: Pro. Nueva fotografía: ruta visual existente.
- Seguimientos de texto: se permite escalar a Pro o encaminar una nueva foto hacia el motor visual. El historial se consulta por usuario y conversación, con proyección de metadatos de archivos y tipos de contenido, sin lectura adicional del texto.
- Si existen adjuntos o herramientas previos, falta historial, es un chat temporal o se trata de regeneración, edición o continuación, se conserva la ruta original. Pro se conserva en seguimientos normales; visual se conserva en conversaciones visuales.
- PDF y demás documentos permanecen en su ruta existente. Se requiere verificación integral de adjuntos cruzados y estado de la conversación tras un cambio de motor.
- No se implementan aún delegación multiagente real, cambio automático por error del proveedor, asignación por plan ni presupuestos nuevos.

## Pruebas
Ejecutar desde api: npm test -- --runInBand server/services/Highlander/coreRouter.spec.js

Antes de producción, usar entorno aislado: autenticación Google y correo, consultas normales/avanzadas, seguimiento de texto, fotos después de varios turnos, PDF, mezcla de fotos y documentos, edición de fotos propias, archivos de otra cuenta rechazados, streaming, reanudación, historial de modelos, menú de conversación y retorno al menú manual. Verificar costos y permisos. No reutilizar la base de datos de producción para pruebas.

## Siguientes etapas
1. Delegación limitada a subagentes nativos, con permisos mínimos, límites y pruebas de proveedores.
2. GUARD: presupuesto previo, límites y liquidación real de uso. QA: comprobaciones según la tarea, sin llamadas innecesarias.
3. Recuperación de contraseña y verificación de correo: integrar API SES, probar remitente y dominio verificados, salir del sandbox con autorización de AWS. Nunca activar un botón de recuperación sin entrega funcional.
4. Control de planes y créditos; publicación únicamente tras pruebas de regresión y aprobación.
