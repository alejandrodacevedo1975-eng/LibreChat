# Auditoría de herramientas del chat en staging

Entorno Railway HIGHLANDER STAGING, servicio existente `highlander-command`. La revisión se limita a su rama y sus pruebas sintéticas. El servicio está fijado a un commit y sigue sin dominio ni proxy público.

| Herramienta | Integración existente | Condición para prueba real |
|---|---|---|
| Búsqueda de archivos | Subida y consulta al servicio `RAG_API_URL`. La lectura nativa de texto y el almacenamiento de un adjunto son flujos distintos | Adjuntar un documento sintético, indexarlo y recuperar un dato literal. Probar con otra cuenta que no tenga acceso |
| Búsqueda web | LibreChat ya admite SearXNG, Serper y Tavily. El scraper se autentica por separado y el reranker admite `none` | Verificar búsqueda y fuentes con un proveedor de staging autorizado. SearXNG por sí solo no reemplaza el scraper |
| Skills | Catálogo, selector del chat, permisos y archivos dependientes. Una habilidad es una instrucción reutilizable. Las que delegan herramientas heredan los requisitos de esas herramientas | Crear una habilidad privada sintética, seleccionarla y confirmar aplicación y aislamiento por cuenta |
| Ejecución de código | El cliente ya recibe autenticación de sistema para `execute_code`. El sandbox remoto es una dependencia aparte. La autenticación gestionada soporta `CODEAPI_AUTH_PROVIDER=librechat-jwt` y firma en servidor | Configurar endpoint compatible de staging y validar una salida y un archivo sin red, sin datos reales y con límites |
| Artefactos | Vista previa de componentes en Sandpack y controles de presentación y descarga. Es un flujo distinto del sandbox de ejecución de código | Verificar vista previa, descarga y aislamiento en una sesión visual autenticada |

## Credenciales y reducción de costos

`HIGHLANDER_WEB_SEARCH_SERVER_ONLY=true` limita la autenticación de búsqueda web a referencias de entorno configuradas por el administrador. Una configuración incompleta deja la herramienta sin autenticar. La política no consulta las claves particulares ni ofrece autenticación por usuario para esas categorías. Conservar el flag apagado fuera del despliegue autorizado. Para habilitarlo en staging, configurar los valores únicamente en el servidor y mantener en YAML las referencias de entorno. SearXNG y un scraper autoalojado compatible con la API de Firecrawl son candidatos. Habilitar `rerankerType: none` si se desea eliminar ese proveedor. Ningún endpoint ni secreto se agregó al servicio en esta auditoría.

Para ejecución conservar la autenticación del servidor y validar `LIBRECHAT_CODE_BASEURL` y el JWT con un sandbox compatible. Piston es una alternativa MIT para evaluar bajo aislamiento estricto. Su API no coincide directamente con la API de LibreChat y requeriría traducción de sesiones y de archivos. Para archivos, evaluar el RAG existente con pgvector y embeddings locales. Para documentos sencillos, el parser nativo puede reducir dependencias sin reemplazar la indexación semántica. Skills y artefactos se mantienen en la integración actual.

[Documentación de búsqueda web](https://www.librechat.ai/docs/features/web_search) · [SearXNG](https://github.com/searxng/searxng) · [Firecrawl](https://github.com/firecrawl/firecrawl) · [pgvector](https://github.com/pgvector/pgvector) · [Piston](https://github.com/engineer-man/piston)

Las pruebas de CI de esta rama verifican contratos y componentes con datos sintéticos. La verificación de extremo a extremo requiere una sesión por túnel privado y las dependencias autorizadas de staging. No registrar ni compartir credenciales por chat.
