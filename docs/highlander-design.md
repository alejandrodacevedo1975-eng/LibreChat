# HIGHLANDER DESIGN · Fase 1

DESIGN amplía el plan existente de BUILDER con un identificador de sector opcional. El plan sigue pasando por compilador, QA, MEMORY y la vista previa existente. Un plan sin sector conserva el resultado anterior. Selección offline por términos de la instrucción y conservación del perfil en revisiones generales. Cada perfil define paleta, tipografía, composición, etiqueta, contenidos iniciales y acción principal. El catálogo incluye hoteles y turismo, joyería y lujo, restaurantes, inmobiliarias, comercio electrónico, servicios profesionales, tecnología y portafolios.

Los tres primeros ejemplos se centran en trabajo editorial: hotel panorámico Casa Albor, joyería Atelier Orla con composición asimétrica y servicios Meridiano Estudio con retícula corporativa. Los otros cinco sectores tienen perfil inicial; requieren desarrollo editorial y validación específica antes de considerarse demostraciones terminadas. Las fichas y acciones de las demostraciones son de navegación. Reservas, pagos y formularios con backend pertenecen al siguiente ciclo.

## Reproducir y verificar

```sh
node scripts/highlander/design-demos.mjs /tmp/highlander-design-demos
node --test packages/api/qa/highlander-autonomy-design.node.mjs
docker build -t highlander-builder-browser -f scripts/highlander/browser.Dockerfile scripts/highlander
node --test packages/api/qa/highlander-autonomy-project-browser.mjs
```

Cada demo HTML es autocontenida. La verificación comprueba selección de los ocho sectores, conservación de planes anteriores, contraste AA de los colores de texto, metadatos, estructura, escape de texto, hashes CSP y un máximo de 160 KiB por demo. El navegador comprueba 360, 768 y 1440 px, carga de imagen local, foco del enlace de salto, destino, metadatos y ausencia de desbordamiento. El benchmark de dispositivos físicos, las métricas de experiencia web y la auditoría integral con lector de pantalla siguen pendientes.

## Recursos y bibliotecas

Las fotografías de ejemplo se redistribuyen bajo la [licencia Unsplash](https://unsplash.com/license). Fuentes originales: [hotel](https://images.unsplash.com/photo-1542314831-068cd1dbfeeb), [joyería](https://images.unsplash.com/photo-1605100804763-247f67b3557e), [arquitectura](https://images.unsplash.com/photo-1486406146926-c627a92ad1ab). Las copias WebP se guardan con el compilador, sin solicitudes externas desde la vista previa. Las marcas de las tres demos son ficticias. Revisar derechos de terceros cuando se seleccionen recursos para un proyecto comercial.

La biblioteca sectorial es propia. El primer perfil entrega HTML semántico, CSS y tipografías de sistema para evitar costos de ejecución, cargar rápido y exportar sin dependencias. Para ampliar el catálogo, revisar componentes sin estilo con [Radix Primitives · MIT](https://github.com/radix-ui/primitives/blob/main/LICENSE), transiciones coordinadas con [Motion · MIT](https://github.com/motiondivision/motion/blob/main/LICENSE.md), gráficos 3D cargados bajo demanda con [Three.js · MIT](https://github.com/mrdoob/three.js/blob/dev/LICENSE) y edición visual con [Puck · MIT](https://github.com/puckeditor/puck/blob/main/LICENSE). Los cuatro son candidatos. La primera fase no los instala ni adopta paquetes de diseños de procedencia incierta. Antes de importar plantillas de terceros, verificar licencia por versión y por recurso.

La continuidad de edición, reservas, pagos, aplicaciones y publicación se detalla en el [plan maestro](highlander-builder-roadmap.md).
