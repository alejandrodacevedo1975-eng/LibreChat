# Primer piloto real de HIGHLANDER con Groq

**Estado: bloqueado para consumo.** El workflow `HIGHLANDER Groq Offline Preflight` funciona sin el secreto de Groq. Comprueba Docker en un runner distinto de producción, verifica aislamiento con un valor sintético y ejecuta el reto con un replay separado. El workflow carece de un paso que llame a la API real.

## Modelo y tarifas comprobadas

El catálogo público de Groq lista `openai/gpt-oss-20b` como modelo de producción, a **USD 0,17 por millón de tokens de entrada** y **USD 0,36 por millón de tokens de salida** al consultar la documentación el 8 de diciembre de 2026. Es un candidato de pesos abiertos para el reto de programación `longestQuietWindow`. La disponibilidad en el proyecto concreto y sus tarifas aplicables se deben confirmar en la consola antes de autorizar. [Catálogo y tarifas públicas](https://console.groq.com/docs/models) · [Modelo y licencia](https://github.com/openai/gpt-oss)

Con las tarifas públicas, 4 000 tokens de entrada y 1 500 de salida estiman USD 0,00122. Para 20 000 tokens reservados, valorar todos a la tarifa pública más alta estima como máximo USD 0,0072 antes de redondeo. El trabajador limita localmente un ticket, cinco llamadas, 20 000 tokens reservados en total, 1 000 tokens de salida por llamada y USD 0,01. Son controles locales y estimaciones, sujetos al modelo y tarifa aprobados. [Control local](highlander-staging.md)

### Límite efectivo sin confirmar

Groq documenta un límite mensual compartido por toda la organización, con 10–15 minutos de retraso contable y finalización de las solicitudes en curso. La propia documentación advierte que se puede superar el límite. El control descrito tampoco está disponible en cuentas gratuitas. Una alerta, un límite de tasa o una cuota mensual de USD 0,01 con ese retraso no demuestran un límite efectivo de un centavo. El límite local de FINANCE tampoco sustituye una garantía externa. **No marques `providerHardCapConfirmed` ni prepares una clave para el piloto mientras este requisito no se cumpla.** [Documentación oficial de límites](https://console.groq.com/docs/spend-limits)

## Preparación del secreto y aprobación

Solo cuando el operador haya verificado un límite efectivo de USD 0,01 en la cuenta dedicada y reciba autorización expresa:

1. Crea un entorno de GitHub llamado `highlander-groq-pilot` en **Settings → Environments**. Configura revisores obligatorios, evita la autoaprobación y eludir protecciones administrativas cuando la cuenta lo permita, y restringe el despliegue a la rama autorizada. Si las protecciones no están disponibles, el piloto sigue bloqueado.
2. En **Environment secrets**, guarda una clave dedicada y revocable como `GROQ_API_KEY`. La clave se configura en la interfaz de GitHub; su valor no se comparte por chat, comentarios, código, configuración del proyecto ni artefactos. No uses una clave de producción. [Entornos protegidos de GitHub](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/managing-environments-for-deployment)
3. Revisa por separado el job de consumo en el SHA autorizado. Debe usar el entorno protegido, un disparador manual controlado y un marcador de uso único duradero entre ejecuciones. Una repetición del workflow, un nuevo runner o un nuevo directorio no pueden reabrir el piloto. El flujo offline de este PR no se transforma en un job de consumo al añadir el secreto.
4. El job aprobado cargaría el secreto solo en el paso supervisor, con permisos de repositorio de solo lectura, sin persistir credenciales de checkout. La credencial se escribiría en un archivo temporal fuera del directorio que Docker monta, con modo 0600, y se eliminaría al salir. Nunca se pasaría por argumentos como valor, variables de entorno del contenedor, artefactos ni logs. El comando de operador `staging.mjs run-authorized` sigue sujeto al permiso exacto y al marcador privado, descritos en la guía de staging.
5. El permiso del ensayo debe vincular el ticket, la identidad, el commit, el hash de la instrucción y el modelo. El operador aprueba un único ensayo, no una activación general. El código sintético ejecutado no tiene acceso a la red, la credencial, Docker ni los repositorios de producción. [Guía de staging](highlander-staging.md)

## Evidencia y conciliación

MEMORY conserva reservas, uso de entrada y salida, IDs de solicitud cuando Groq los entrega, diagnóstico, intentos y resultados de QA. El costo de esos tokens a la tarifa aprobada es una **estimación**. Un costo efectivo solo debe registrarse con evidencia contable del proveedor atribuible a esas solicitudes. Si esta evidencia falta, no tiene IDs coincidentes o no está completa, el importe efectivo queda pendiente.

```sh
node scripts/highlander/groq-reconcile.mjs /ruta/privada/piloto/jobs ID_DEL_TRABAJO /ruta/privada/recibos.json
```

El JSON de recibos, modo 0600, es una lista de entradas normalizadas por el operador con `requestId`, `input`, `output` y `billedMicroUsd`, todos salvo el ID como enteros. El comando contrasta coincidencia de IDs y tokens, calcula el monto respaldado por esos recibos e indica un exceso de USD 0,01. No descarga facturas ni acredita autenticidad de los recibos. El informe se puede conservar junto al resultado y las correcciones. La facturación agregada que no pueda atribuirse con certeza al ensayo no se presenta como costo real del mismo.

## Control preventivo de FINANCE para Groq

El piloto Groq exige confirmar una clave **dedicada** con `dedicatedKeyConfirmed: true` en el permiso privado. Es una declaración del operador. FINANCE no puede deducir de un token si la clave se comparte con producción. La lectura de la clave ocurre después de la reserva, la autorización y la comprobación de límites del adaptador.

- FINANCE calcula la entrada a partir de los bytes UTF-8 de los mensajes serializados, incluido el mensaje de sistema, más 1 024 unidades de margen para el formato del proveedor. Rechaza más de 4 000 unidades estimadas de entrada por solicitud. La API recibe `max_completion_tokens: 1000`. El límite del trabajo es de 20 000 unidades reservadas y cinco llamadas, con cotización acumulada de hasta USD 0,01.
- La reserva bruta se guarda antes de autorizar el POST. Los importes brutos de todos los intentos siguen contando durante todo el piloto, incluso cuando el uso declarado se factura a un importe menor. Una reserva sin resolver impide otro envío. La conciliación distingue esta reserva, la estimación por uso y el monto respaldado por evidencia de facturación.
- El transporte de Groq hace un POST HTTPS sin agrupación, redirecciones, SDK con reintentos ni repetición automática. Un HTTP 429, error de red o respuesta ambigua deja la reserva pendiente. Si Groq reporta un uso fuera de los límites previstos, se registran el conteo y el ID cuando estén disponibles y la reserva permanece abierta.
- Para `openai/gpt-oss-20b` a las tarifas públicas documentadas, 4 000 unidades de entrada y 1 000 de salida estiman una reserva máxima de USD 0,00104 por llamada. Cinco reservas de ese tamaño estimarían USD 0,00520 antes del límite agregado de unidades. La cotización real del piloto se calcula con las tarifas aprobadas por el operador. El permiso rechaza tarifas inferiores a la referencia pública incorporada.

El tope interno limita las solicitudes admitidas y las reservas calculadas. El margen de entrada no es un conteo certificado de Groq ni una garantía contractual de facturación. El límite externo de USD 0,01 sigue sin verificarse y el preflight sigue siendo offline. Si se requiere un límite monetario estricto y no puede acreditarse en Groq, la alternativa es ejecutar una sola prueba con un modelo abierto local que ya esté disponible, en un host aislado, con hasta cinco inferencias y USD 0 de API. Si no existe ese motor en el entorno disponible, la alternativa queda pendiente. La autorización para ninguna prueba real está implícita.
