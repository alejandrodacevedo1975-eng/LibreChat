# HIGHLANDER AUTÓNOMA

El piloto se ejecuta desde el repositorio con Node.js 24 y datos sintéticos. La instrucción debe pedir una suma o un producto. CORE selecciona la operación y BUILDER entrega una aplicación CLI sin dependencias. La primera entrega usa deliberadamente la operación contraria para probar el ciclo de reparación. QA ejecuta la aplicación con tres casos fijos. El artefacto se entrega cuando las verificaciones pasan.

```sh
directorio=$(mktemp -d)
node scripts/highlander/autonomy.mjs start "$directorio" "Construye una aplicación que sume dos números"
node scripts/highlander/autonomy.mjs resume "$directorio" ID_DEL_TRABAJO
node RUTA_DEL_ARTEFACTO 7 8
```

La salida JSON incluye el ID, las verificaciones y la ruta del artefacto. El resultado esperado del último comando es `15`. `resume` conserva los pasos y el vencimiento originales. MEMORY usa un directorio local privado y checkpoints atómicos. Tras una interrupción abrupta puede quedar un bloqueo. Antes de retirarlo, verifica que la ejecución original se detuvo. Una ruta de artefacto existente solo se acepta si contiene los bytes verificados.

GUARD usa una identidad sintética fija, comprueba propietario y tenant y ejecuta una plantilla cerrada. FINANCE reutiliza la política de presupuesto existente con un límite de cero micro-USD en cada ámbito. El piloto tiene un máximo predeterminado de cuatro pasos, una corrección, diez segundos por trabajo y un segundo por ejecución de la plantilla. Ctrl+C solicita la cancelación. La plantilla de QA solo admite dos operadores aritméticos predefinidos. La ejecución futura de código generado requiere un entorno aislado independiente.

Codex queda preparado para un trabajador aislado provisto por el servidor, mediante el SDK oficial y validación estructurada de salida. Meta Muse Code 1.4.28 tiene su propia interfaz y queda desactivado. STUDIO acepta solicitudes estructuradas internas mediante el planificador creativo existente, valida propiedad del adjunto, aplica la política de cotización y mantiene la generación desactivada. El piloto no está conectado al chat, a sesiones reales, al wallet comercial ni a servicios de producción.

## Pruebas

```sh
node --test --test-isolation=none packages/api/qa/highlander-autonomy-*.node.* packages/api/src/highlander/autonomy/memory.test.mjs packages/api/src/highlander/autonomy/studio.node.cjs
```

## Piloto de chat

La bandera `HIGHLANDER_AUTONOMY_CHAT_ENABLED` está desactivada por defecto. Para un entorno aislado con Linux, Node.js 24, el checkout completo y `/usr/bin/flock`, configura la bandera en `true`, `HIGHLANDER_AUTONOMY_CHAT_USERS` con identificadores sintéticos permitidos y `HIGHLANDER_AUTONOMY_CHAT_DIRECTORY` con una ruta absoluta privada persistente. Usa una sola instancia sobre un sistema de archivos local con soporte de `flock`. El directorio `chat-jobs` debe conservarse entre reinicios. La exclusión del scheduler se libera al terminar el proceso y el siguiente arranque revisa los trabajos pendientes. El piloto desconoce trabajos fuera de ese directorio.

Escribe `/build Mi aplicación` en el compositor del chat. El piloto genera un contador interactivo autocontenido en HTML, CSS y JavaScript con el título solicitado. La instrucción se trata como texto. QA comprueba los bytes del paquete y la lógica de su script fijo. El chat permite cancelar trabajo pendiente, revisar el último trabajo de la conversación, descargar el HTML o previsualizarlo en un iframe con origen opaco y una política CSP que admite solamente el estilo y el script fijos. La vista previa excluye recursos externos, formularios, ventanas emergentes y navegación superior. Los mensajes normales mantienen su flujo habitual.

El scheduler admite un trabajo activo por usuario y tenant, tres solicitudes nuevas por minuto y usuario, hasta dos intentos por trabajo y un plazo máximo de 30 segundos. El almacenamiento del piloto admite hasta 128 trabajos. Al alcanzar ese límite, el servicio rechaza solicitudes nuevas. FINANCE fija el gasto permitido en cero. La ruta utiliza JWT, comprobación de bloqueo y lista de acceso del servidor. Una conversación se usa únicamente como clave de visualización dentro del propietario y tenant del trabajo. El chat no pasa solicitudes a Codex, Muse ni a otros proveedores.

`createOfficialCodexAdapter` puede cargar `@openai/codex-sdk` en un trabajador autorizado provisto por el servidor. La opción queda desactivada por defecto. La integración de pruebas suministra un SDK simulado y verifica que una denegación de presupuesto impida incluso cargarlo. La ejecución de código arbitrario y la distribución de trabajadores entre hosts quedan fuera del piloto.
