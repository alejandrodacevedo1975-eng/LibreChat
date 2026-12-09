# Fase 8 · Recuperación de NEXUS

Estado: respaldo recibido. Se verificaron 19 archivos regulares Python. SHA-256 del archivo: `7a1e21d0a9a7712796bfeb48c7f8a525c1b328096f2cb5928dc4f6dd2469e9a5`. Se restauraron tres módulos offline byte por byte en `scripts/highlander/nexus` y se añadieron pruebas sintéticas.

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


## Inventario comprobado

| Archivos | Evidencia y estado |
|---|---|
| `opportunity_scorer.py`, `content_pattern_analyzer.py`, `viral_analyzer.py` | Lógica independiente de red, restaurada con sus contratos originales. |
| `content_factory.py` | Orquestación original localizada. El análisis viral devuelve métricas y título pero omite la URL que Content Factory necesita para consultar transcripciones. Cotejar la identidad de cada video en el adaptador antes de conectar el flujo. |
| `idea_generator.py`, `reasoning_engine.py`, `nexus_planner.py`, `video_analyzer.py` | Implementaciones localizadas con transporte HTTP. Pendiente separar el transporte y conservar los contratos usando dobles y CORE/FINANCE. |
| `youtube_tool.py`, `youtube_transcript.py` | Búsqueda, metadatos y transcripción mediante subprocesos. Pendientes de validación offline con respuestas sintéticas. |
| `agent_reach_bridge.py`, `openhands_bridge.py`, `openmanus_bridge.py` | Puentes originales localizados. Contienen ejecución externa o dependencias de terceros. La integración futura debe pasar por GUARD. |
| `nexus_engine.py`, `nexus_orchestrator.py`, `tool_registry.py`, `__init__.py` | Entrada SDK, orquestación, registro y marcador de paquete localizados. Reutilizar CORE como coordinador, MEMORY para persistencia y QA para contratos. |
| `replicate_video.py` | Conector histórico de video. STUDIO y MuAPI se conservan como integración existente. |
| `NEXUS-MATCHES/nexus_digit_engine_v4.py` | Módulo separado con dependencia de WebSocket. Fuera del alcance de las capacidades solicitadas. |

Prueba local con `python -B -m unittest discover -s scripts/highlander/nexus -v`. GitHub Actions ejecuta las pruebas en un contenedor sin red. Los conectores externos y la integración de los tres módulos con CORE quedan pendientes.

## Fase 9 · Misiones offline

CORE admite `marketing` y `research` mediante el piloto CLI `node scripts/highlander/nexus.mjs DIRECTORIO_PRIVADO UUID FIXTURE_PRIVADO`. El JSON privado contiene `owner`, `kind`, `topic` y `fixtures`. GitHub QA muestra la forma de los fixtures. El anfitrión necesita Node.js 24, Git, flock y la imagen local `python:3.12-slim`. El contenedor tiene red desactivada, raíz y código de solo lectura, usuario sin privilegios y un espacio temporal acotado para subtítulos.

Los tres módulos restaurados permanecen intactos. Content Factory adapta el contrato de Viral Analyzer para recuperar cada URL por la posición original, incluso si se repite el título. Sus etapas reutilizan los cuerpos originales de idea, razonamiento, análisis de video, búsqueda de YouTube y parseo de VTT. El IO de yt-dlp y las respuestas de modelos son simulados. Agent Reach conserva el contrato de lectura con una fuente sintética local. La investigación por Internet queda pendiente de un transporte autorizado.

MEMORY retiene el plazo total, los intentos y el resultado. CORE admite dos intentos, pasa el fallo anterior al trabajador y QA comprueba la evidencia de cada misión aunque el evaluador marque éxito. GUARD fija identidad y capacidad. FINANCE admite solo gasto cero. Las decisiones de herramienta incluidas en una respuesta se almacenan como datos. OpenManus apunta a BUILDER y OpenHands a ENGINEERING mediante el registro de destinos. Ambos lanzadores siguen desactivados.
