# Calificación de COMMAND y CITY

La prueba web de esta rama usa el staging desechable de GitHub Actions. Registra un propietario y una cuenta externa sintéticos. Comprueba el acceso a COMMAND, la señal de CITY en la configuración inicial, rechazo de la cuenta externa y rechazo de admisión aun para el propietario con la cola desactivada. Dentro del contenedor comprueba los directorios 0700, ausencia de socket Docker, destino exacto de MongoDB, ausencia de grant y de las variables de proveedores enumeradas. No imprime los valores de credenciales.

La señal de CITY verifica el permiso de entrada al menú. Ver la pantalla completa con una sesión autenticada requiere un staging accesible al navegador. En Railway debe verificarse además el origen y la identidad de los volúmenes y el inventario de nombres de secretos en el entorno nuevo, sin leer sus valores.

## Misión offline para aprobación

Una misión BUILDER recibe la instrucción «Crea una página empresarial para una cooperativa local». Usar propietario y tenant sintéticos, una copia desechable, ejecución offline y presupuesto cero. Para la prueba preliminar usar el ensayo existente `node scripts/highlander/rehearse-activation.mjs`. Este ensayo invoca la cola en un directorio temporal y no habilita el servicio. Exigir estado completado, un resultado QA de procedencia offline y costo cero. Para la prueba posterior por COMMAND, habilitar la cola solo en el staging aislado después de la verificación y la autorización del propietario. Admitir una única misión, registrar el identificador y el resultado y volver a desactivar la cola al finalizar. Mantener perfiles externos y asignación delegada apagados.

## HIGHLANDER CODE con Codex

El CLI oficial tiene licencia Apache-2.0. El SDK TypeScript `@openai/codex-sdk` invoca ese CLI por JSONL. HIGHLANDER ya posee adaptadores oficiales y un contrato ENGINEERING validado. Reutilizar `createOfficialCodexAdapter`, `createEngineeringCodex` y el medidor de ENGINEERING. La apertura del CLI no otorga acceso gratuito a un modelo ni convierte el backend de inferencia en un componente offline.

La primera evaluación debe fijar la versión del CLI y SDK, admitir solo un repositorio sintético, ejecutarse en un trabajador aislado, usar un directorio desechable, sandbox de solo lectura, búsquedas desactivadas y sin aprobación interactiva. El trabajador propone un cambio tipado. GUARD aplica la política de archivos y QA verifica la copia. No montar credenciales de aplicación, volumen del propietario, socket Docker ni checkout original. Para un modelo servido localmente se debe validar compatibilidad y aislamiento del transporte con la versión elegida. Para un modelo remoto hace falta una autorización independiente, un canal de inferencia acotado y conciliación FINANCE. Ningún proveedor se activa en esta prueba.

[Repositorio y licencia](https://github.com/openai/codex) · [SDK oficial](https://github.com/openai/codex/tree/main/sdk/typescript)
