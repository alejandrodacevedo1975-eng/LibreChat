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
