# Controles de HIGHLANDER en staging

## Auditoría de partida

La rama `highlander/railway-staging` parte de `64e7e20`, que añade un Dockerfile Node 24 separado. El historial anterior contiene COMMAND, CITY, la credencial renovable, el límite persistente y las pruebas web sintéticas. El scheduler continuo ya ordenaba agentes y registraba resultados. El ejecutable CLI podía admitir trabajo con la cola HTTP desactivada, y el supervisor con grant legado podía asignar plantillas sin una habilitación adicional.

Esta rama exige `HIGHLANDER_ENGINEERING_QUEUE_ENABLED=true` también al iniciar el scheduler continuo desde CLI y vuelve a comprobar pausa, propietario y FINANCE tras guardar el checkpoint, antes de despachar. La asignación delegada exige además `HIGHLANDER_COMMAND_DELEGATED_ASSIGNMENT_ENABLED=true`. En staging ambos flags deben permanecer sin configurar o en falso. Las pruebas internas llaman al scheduler con directorios desechables y sin habilitar el servicio. La lectura y las decisiones autenticadas del propietario conservan sus rutas.

## Herramientas y modelos multimedia

La extensión futura reutiliza el planificador de STUDIO y las reglas GUARD, FINANCE y QA. Los adaptadores deberán declarar tipo de artefacto, licencia de pesos, origen y digest verificado, recursos requeridos, política de entrada y límites de salida. Admisión explícita del propietario por herramienta y presupuesto cero antes del despacho. Ejecutar en contenedor local sin secretos ni red, con copia aislada, cuotas de tiempo, GPU, memoria y almacenamiento. Validar el artefacto decodificando el formato y midiendo tamaño, dimensiones o duración. Registrar modelo, digest, semilla y procedencia.

Candidatos para evaluación posterior son modelos abiertos de imagen como FLUX.1-schnell y de video como Wan2.1 T2V 1.3B, sujetos a confirmar licencia, viabilidad y capacidad local. Sin costo de API no implica GPU ni almacenamiento gratuitos. No se descargaron pesos, no se invocó ningún proveedor y no se conectó un adaptador nuevo. STUDIO y MuAPI conservan su código. El plan operativo sigue siendo una prueba aislada por capacidad antes de aprobar la cola o herramientas adicionales.

## Verificación

Ejecutar los casos Node de COMMAND, continuidad y perfiles. Antes de operar en Railway, repetir la regresión web autenticada, verificar que la cola permanece apagada en ese entorno, y revisar aislamiento de volúmenes, secretos y accesos con la identidad del propietario.
