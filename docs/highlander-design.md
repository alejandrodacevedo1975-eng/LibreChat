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

## Segunda entrega · perfiles sectoriales completos

| Demo | Composición e interacción |
| --- | --- |
| Brasa Serena | Fotografía ambiental a sangrado, panel editorial superpuesto y menú desplegable por momentos. |
| Umbral Propiedades | Imagen arquitectónica vertical, retícula de fichas y detalles ampliables. |
| Línea Norte | Vitrina visual, catálogo y carrito existentes con importe calculado localmente. |
| Órbita Flujo | Escena de producto con perspectiva CSS 3D y un flujo operativo desplegable. |
| Estudio Pliego | Composición de estudio con índice editorial de casos y descripciones ampliables. |

Además de inferir el sector, BUILDER reconoce «estilo editorial» y «composición visual» como direcciones acotadas. Se guardan con el plan y sobreviven a revisiones posteriores. El render reutiliza el compilador y el historial existentes, y selecciona estructuras y componentes distintos según la actividad. Son composiciones deterministas extensibles. La edición gráfica libre y la invención de componentes arbitrarios son trabajos posteriores.

Los nuevos perfiles usan transiciones CSS y animación de entrada vinculada al desplazamiento cuando el navegador admite `animation-timeline`. Las transiciones y la entrada respetan el movimiento reducido; el contenido permanece visible si la función falta. El efecto de tecnología es perspectiva CSS con capas reales en tres dimensiones, sin WebGL.

### Fotografías de la segunda entrega

- [Comedor de Brasa Serena](https://images.unsplash.com/photo-1517248135467-4c7edcad34c4)
- [Residencia de Umbral](https://images.unsplash.com/photo-1600596542815-ffad4c1539a9)
- [Producto de Línea Norte](https://images.unsplash.com/photo-1523275335684-37898b6baf30)
- [Espacio de trabajo de Estudio Pliego](https://images.unsplash.com/photo-1499951360447-b19be8fe80f5)

La [licencia Unsplash](https://unsplash.com/license) permite el uso comercial y la redistribución en las páginas generadas bajo sus términos. Las copias son WebP locales y los recursos no se solicitan desde el navegador durante la demo. Las fotos ambientan negocios ficticios. La escena tecnológica es CSS original.

### Decisiones de dependencias

CSS cubre la entrada, transición y perspectiva de esta entrega. Motion queda para secuencias coordinadas o gestos que justifiquen su peso. Three.js queda para escenas 3D con geometría, iluminación o cámara. Los desplegables usan semántica nativa; Radix puede aportar gestión de foco en diálogos o menús más complejos. Puck sigue siendo candidato para el editor visual, una vez que el árbol de edición tenga un contrato estable. No se introdujeron dependencias nuevas.

El catálogo, carrito y fichas trabajan con datos de demostración. Pedidos, pagos, reservas y publicación requieren sus fases correspondientes. El tamaño y el comportamiento responsivo se verifican con Chromium. Queda pendiente probar en el Samsung A14 real, con lector de pantalla y con mediciones de rendimiento en el dispositivo.
