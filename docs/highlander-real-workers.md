# Fase 11 · HIGHLANDER AGENTES REALES

## Procedencia y límites de compatibilidad

| Perfil | Dependencia fijada | Evidencia y alcance |
|---|---|---|
| OpenManus → BUILDER | FoundationAgents/OpenManus commit `3309bf4e416fb1c74b008f3e86494439a31bad53`, MIT | Fuente descargada con SHA-256. El perfil usa Python 3.12 y el manifiesto oficial. La prueba comprueba instalación y sintaxis de la clase Manus. Configuración, navegador Playwright y una misión real quedan pendientes. [Fuente](https://github.com/FoundationAgents/OpenManus/tree/3309bf4e416fb1c74b008f3e86494439a31bad53) |
| OpenHands → ENGINEERING | CLI `openhands==1.16.0`, Python `3.12.*`, MIT, SDK `1.21.0` | Se usa la CLI oficial. El repositorio principal actual describe Agent Canvas. El perfil fija Authlib para la importación de OAuth detectada en CI. Prueba el punto de entrada `--help`. La operación de headless necesita un modelo y la política de proyecto aprobada. [CLI oficial](https://github.com/OpenHands/openhands-cli) · [Distribución](https://pypi.org/project/openhands/1.16.0/) |
| Agent Reach → RESEARCH | Panniantong/Agent-Reach commit `8d9ecc1f5521fe7d223cde782aaa4005695e2671`, versión del manifiesto 1.6.1, Python ≥3.10, MIT | Se usa el archivo fuente oficial fijado por hash. El canal web oficial usa Jina Reader y Exa. Se prepara el CLI en contenedor sin habilitar esos servicios ni sus instaladores adicionales. [Fuente](https://github.com/Panniantong/Agent-Reach/tree/8d9ecc1f5521fe7d223cde782aaa4005695e2671) |

Los archivos `*.lock` fijan versiones y hashes para Linux x86_64 y Python 3.12. La resolución solo con wheels falló por `html2text==2024.2.26` en OpenManus y `func-timeout==4.3.5` en OpenHands. El Dockerfile fija también el digest de la imagen base y el toolchain setuptools, wheel y Poetry Core. Descarga las distribuciones durante la construcción y las instala sin red, sin resolver dependencias adicionales. Cada perfil se construye y se verifica por separado. Los contenedores de prueba ejecutan sin red, sin secretos, como UID sin privilegios, con raíz de solo lectura y límites de CPU, memoria, procesos y tiempo.

## CORE, acceso y supervisión

En la configuración privada del ciclo continuo, `externalWorkers` puede solicitar `{"engineering":"openhands","builder":"openmanus","research":"agent-reach"}`. GUARD valida el destino dentro de los agentes existentes, FINANCE conserva su decisión de gasto cero, y CORE registra la petición externa como bloqueada. No hay sustitución silenciosa con el piloto sintético. Los perfiles avanzados necesitan un contrato aprobado para el modelo, transporte y acceso a una copia de proyecto. No montes el socket Docker, el checkout original ni el directorio de secretos dentro de un trabajador.

El broker de RESEARCH queda preparado en el servidor y desactivado por defecto. Recibe solo un identificador de fuente del catálogo del operador, exige GUARD y FINANCE, permite GET HTTPS de texto plano, rechaza redirecciones y fija la conexión a una dirección IPv4 pública comprobada para el hostname aprobado. Excluye direcciones privadas, loopback y metadatos y limita el cuerpo a 16 KiB. No recibe prompts, cookies o credenciales. Marca la respuesta como dato no confiable. Las instrucciones que contenga no confieren permisos ni se conectan al despacho de herramientas. La verificación de política se ejecuta offline con transportes simulados y no confirma conectividad real.

El monitor administrativo existente distingue disponibilidad, asignación activa, trabajo registrado, misión finalizada y perfil externo bloqueado. El estado de trabajo procede de un checkpoint reciente. No equivale a un heartbeat del proceso.

## Ollama y modelo de bajo costo

La página oficial de Ollama lista Qwen2.5-Coder 1.5B Q4_K_M con **986 MB** de pesos, y 7B Q4_K_M con **4,7 GB**. Son tamaños de descarga de los pesos, no mediciones de RAM. El almacenamiento necesita margen para la imagen, los pesos, caché y disco de trabajo. La memoria también incluye KV cache, backend, workers y sistema operativo. Para un piloto CPU inicial, reservar como estimación operativa al menos 4–6 GiB libres para 1.5B o 8–12 GiB libres para 7B, con contexto pequeño y sin concurrencia. La latencia y el pico de RAM deben medirse con el modelo aprobado, el contexto y los límites efectivos del cgroup. [1.5B](https://ollama.com/library/qwen2.5-coder:1.5b) · [7B](https://ollama.com/library/qwen2.5-coder:7b)

El entorno Cloud medido tiene cgroup de **8 GiB y 2 CPU equivalentes**, y unos 7,5 GiB libres observados en el volumen. No hay ejecutable Ollama disponible y su socket Docker deniega acceso a este proceso. No se infirió con un modelo local ni se midió su RAM bajo carga. Empezar con 1.5B en un host autorizado ya disponible evita costo de API. La infraestructura y los tiempos de CPU pueden tener costo. Con la hipótesis previa de USD 0,01–0,03 por hora y 730 horas, el anfitrión sería USD 7,30–21,90 por mes, sin almacenamiento ni copias.

El piloto Groq de cinco llamadas y USD 0,01 conserva su puerta de autorización. El preflight es offline. El límite mensual del proveedor no certifica por sí solo el tope efectivo por ensayo. Las tarifas publicadas y la conciliación siguen en la [guía de Groq](highlander-groq-pilot.md). No se ejecutó Groq ni se habilitaron proveedores externos.
