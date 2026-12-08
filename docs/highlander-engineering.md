# HIGHLANDER ENGINEERING

El piloto de ingeniería se ejecuta mediante una CLI de operador en Linux con Node.js 24, Git, flock y Docker. La aplicación web y los flujos de chat conservan su comportamiento. La CLI no se invoca desde el chat. Muse y los proveedores reales permanecen desactivados. Los adaptadores de Codex y Ollama aceptan propuestas estructuradas y se prueban con simulaciones.

## Autorización y ejecución

El operador prepara un archivo JSON privado con modo 0600. Contiene una ruta absoluta y canónica a un repositorio Git local, el SHA completo de un commit y dos rutas específicas de código y prueba. El caso inicial admite un módulo de aplicación ES y una prueba de Node.js. No se usa el árbol de trabajo para analizar el commit. El lector consulta únicamente los dos blobs expresamente autorizados, sin hooks ni red.

```json
{
  "repository": "/ruta/privada/repositorio-sintetico",
  "revision": "SHA_COMPLETO_DE_40_CARACTERES",
  "source": "src/score.mjs",
  "test": "test/score.test.mjs"
}
```

Prepara la imagen confiable `node:24-bookworm-slim` en el entorno de pruebas y ejecuta:

```sh
node scripts/highlander/engineering.mjs start /ruta/privada/memoria /ruta/privada/politica.json
node scripts/highlander/engineering.mjs status /ruta/privada/memoria
node scripts/highlander/engineering.mjs panel /ruta/privada/memoria > informe.html
node scripts/highlander/engineering.mjs resume /ruta/privada/memoria /ruta/privada/politica.json ID
node scripts/highlander/engineering.mjs cancel /ruta/privada/memoria ID
node scripts/highlander/engineering.mjs halt /ruta/privada/memoria
```

El supervisor coordina análisis, QA, planificación, validación y preparación de revisión. Primero comprueba sintaxis y ejecuta la prueba de referencia. Si falla, analiza el patrón sintético de una suma implementada como resta y prepara un cambio de una línea. GUARD exige que la revisión afecte únicamente al módulo permitido y que este contenga una función aritmética pura reconocida. No admite cambios de configuración, seguridad, permisos, credenciales, pagos, créditos o presupuesto, ni cambios en las pruebas.

QA ejecuta la revisión en una copia desechable. El contenedor usa un usuario sin privilegios, red deshabilitada, raíz y archivos del proyecto de solo lectura, eliminación de capacidades Linux y límites de memoria, CPU, procesos y tiempo. La CLI monta únicamente los dos archivos autorizados. El repositorio original y sus metadatos quedan fuera del contenedor. Usa un host de pruebas y una imagen local controlada por el operador. El piloto no permite cambiar la imagen desde un trabajo.

MEMORY conserva el SHA, la fase, el diagnóstico, intentos e informes en checkpoints privados. El bloqueo de proceso es exclusivo por directorio y se libera al salir. La reanudación exige la misma política y conserva el plazo original de 60 segundos. Cada trabajo tiene un máximo de dos intentos y gasto permitido de cero micro-USD. `cancel` señala un trabajo; `halt` activa un marcador persistente `.emergency-stop` para todos los trabajos del directorio. Retira el marcador manualmente únicamente tras la revisión del operador. La verificación en curso se interrumpe al recibir la señal y el contenedor tiene un límite propio de ejecución.

Tras una reparación verificada, el informe contiene un diff aplicable, un mensaje de commit y el título y cuerpo del PR. La revisión local y la publicación son acciones del operador. El piloto no incorpora capacidad de crear commits en el repositorio fuente, hacer push o abrir PR. El panel HTML es un informe local, de solo lectura, con fase, diagnóstico, estados de compilación y pruebas y gasto.

## Prueba integral

GitHub Actions crea un repositorio sintético con una función que resta, aunque su contrato exige sumar. Comprueba que el código original compile y que las pruebas fallen. HIGHLANDER aplica el cambio a la copia y vuelve a verificar. La suite comprueba también el usuario del contenedor, la ausencia de interfaces externas, la protección contra escritura, el estado limpio del repositorio fuente y que Git acepta el parche propuesto.

Este alcance permite reproducir y revisar una reparación acotada. La comprensión de repositorios completos, cambios generales de código, dependencias de compilación de terceros y publicación automatizada quedan fuera del piloto.

## Fase 5 · Motores y selección

El supervisor admite contratos independientes de análisis, implementación y revisión. CORE asigna un motor apto por tarea, prioriza los pesos abiertos y prefiere un revisor distinto dentro del mismo nivel. Los modelos premium exigen una tarea compleja y permiso explícito de la política. La salida de implementación propone el reemplazo de un único módulo de aplicación autorizado. GUARD fija la ruta y la versión del original. La prueba e infraestructura permanecen fuera del alcance de escritura. El contenedor no monta credenciales, el repositorio ni el socket de Docker, y el verificador del modo de modelos añade los permisos restringidos de Node.js.

El operador puede reproducir propuestas sintéticas con `engineering.mjs simulate DIRECTORIO POLÍTICA REPLAY` o `engineering.mjs resume-simulation DIRECTORIO POLÍTICA ID REPLAY`. `REPLAY` es un JSON privado con `instruction`, `analysis`, hasta dos `proposals` de forma `{ "path": "...", "replacement": "..." }` y `review` con `accept` y `reason`. El replay queda ligado criptográficamente al trabajo. Los tokens de replay son unidades sintéticas basadas en bytes. La prueba integral utiliza respuestas simuladas y ejecuta el proyecto, la compilación y QA en Docker real.

### Costos y activación

Groq y OpenRouter usan sus endpoints oficiales compatibles con Chat Completions. Ollama usa el endpoint de chat local y Codex usa el SDK oficial dentro de un trabajador autorizado, en solo lectura y sin red de herramientas. El supervisor conserva las reservas y registra los tokens devueltos por el proveedor. Una respuesta sin medición verificable o por encima de la reserva detiene nuevas llamadas hasta conciliación. El proceso guarda estimaciones en micro-USD y créditos internos. El wallet comercial y la confirmación de factura se mantienen fuera de este piloto.

El costo se calcula como `ceil((tokensEntrada × tarifaEntrada + tokensSalida × tarifaSalida) / 1 000 000)`, con tarifas en micro-USD por millón de tokens. Ejemplo sintético, no cotización de proveedor: 5 000 tokens de entrada y 1 500 de salida a 200 000 y 800 000 micro-USD por millón equivalen a 2 200 micro-USD (USD 0.0022). Con 100 micro-USD por crédito, serían 22 créditos internos. El límite actual es cero y la ejecución real no está registrada en la CLI.

Para preparar una activación posterior, el operador debe disponer de autorización expresa de consumo, catálogo de modelos permitido, tarifas vigentes verificadas, límite monetario en proveedor y autorización de qué repositorios pueden enviarse fuera del entorno. Registra entonces los adaptadores desde un host autorizado que suministre el transporte con permisos mínimos y un broker de gastos duradero. Valida primero el conteo, la conciliación, el límite de salida del modelo y el bloqueo de reservas inciertas en entorno aislado. OpenRouter tiene desactivadas las rutas de respaldo. Codex requiere imponer su límite de proveedor en el trabajador del SDK; CORE no lo sustituye. Las tarifas y el acceso a credenciales quedan bajo control del operador. Muse permanece desactivado.

### Supervisión y mantenimiento

`GET /api/admin/highlander-guard/engineering` expone contadores y estados sin prompts, parches ni código. Se habilita en un entorno compatible con Node.js 24 mediante `HIGHLANDER_ENGINEERING_MONITOR_ENABLED=true` y `HIGHLANDER_ENGINEERING_REPORT_DIRECTORY`, un directorio privado local previamente creado. La ruta hereda JWT, capacidad administrativa y lista de operadores de GUARD. La interfaz existente no cambia.

`node scripts/highlander/maintenance.mjs RUTA_ABSOLUTA SHA` prepara un inventario de documentación y pruebas sobre un commit fijo del repositorio autorizado, más un borrador descriptivo de PR. Este modo preparatorio solo consulta metadatos de Git. La lectura del contenido de módulos de seguridad, su modificación y la publicación automática quedan fuera de este modo.
