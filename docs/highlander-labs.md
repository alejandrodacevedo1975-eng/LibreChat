# HIGHLANDER LABS — catálogo inicial de investigación
Fecha de revisión: 2026-12-06. Estado: investigación, sin habilitar modelos ni realizar llamadas pagadas.

## Objetivo
Descubrir modelos recientes, evaluar tareas legítimas en español, calidad, velocidad, costo, licencia, privacidad y seguridad. No reemplazar modelos de producción sin evaluación y autorización. Un modelo disponible en Hub no implica servicio de inferencia disponible, gratuito ni seguro. No descargar pesos ni ejecutar código remoto de repositorios sin revisión de procedencia y dependencias.

## Candidatos
| Modelo | Licencia declarada | Uso | Disponibilidad |
|---|---|---|---|
| Qwen/Qwen4-35B-A3B | Apache-2.0 | Chat, visión, programación | Inference Providers; tarifa consultada featherless-ai USD 0.05 entrada y 0.32 salida por millón de tokens, variable; no verificada con factura |
| black-forest-labs/FLUX.2-klein-4B | Apache-2.0 | Imágenes y edición con referencias | Ficha indica inferencia y endpoints; confirmar proveedor, modalidad de edición y precio |
| openai/whisper-large-v3-turbo | MIT | Transcripción y subtítulos | Confirmar proveedor y tarifa por audio |
| OpenUncensored/Qwen4-35B-A3B-Uncensored | Apache-2.0 declarado en ficha comunitaria | Investigación comparativa de calidad y falsos rechazos legítimos | API no confirmada; no aprobado para producción |

## Fuentes
- https://huggingface.co/blog/qwen4
- https://huggingface.co/Qwen/Qwen4-35B-A3B
- https://huggingface.co/inference/models
- https://huggingface.co/black-forest-labs/FLUX.2-klein-4B
- https://huggingface.co/openai/whisper-large-v3-turbo
- https://huggingface.co/OpenUncensored/Qwen4-35B-A3B-Uncensored
- https://huggingface.co/docs/inference-providers/hub-api
- https://huggingface.co/docs/inference-providers/routing

## Evaluación antes de integrar
1. Identificar repositorio original, versión y SHA exactos, licencia de pesos y dependencias, términos del proveedor, derechos comerciales y tratamiento de datos.
2. Confirmar inferencia mediante proveedor oficial o documentado, precio, cuotas y capacidad. El enrutamiento de chat de Hugging Face pasa por OpenRouter según su documentación; no asumir independencia.
3. Comparar con modelos actuales en un corpus sintético fijo: español, consultas complejas, programación, fidelidad de edición de fotos consentidas, transcripción; factualidad, falsos rechazos en tareas legítimas y resistencia a abuso.
4. Medir costo real por prueba, latencia p50/p95, fallos y completitud. No usar datos privados de clientes ni claves en el catálogo.
5. Piloto privado con presupuesto expresamente aprobado, límites y telemetría; aprobar por separado activación en producción. No desactivar GUARD ni protecciones de usuarios. No usar modelos para evadir reglas del proveedor.

Ponderación propuesta: calidad 30, español 20, costo 20, velocidad 15, fiabilidad 15. Licencia, privacidad y seguridad son requisitos previos no compensables por puntaje. Todos los candidatos están sin prueba local ni real; ninguna puntuación asignada.
