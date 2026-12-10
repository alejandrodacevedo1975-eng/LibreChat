export type DesignProfile = {
  match: RegExp;
  label: string;
  headline: string;
  description: string;
  action: string;
  featureTitle: string;
  features: readonly [string, string, string];
  palette: readonly [canvas: string, ink: string, accent: string, surface: string];
  typography: 'serif' | 'sans';
  composition: 'panorama' | 'atelier' | 'grid' | 'sidebar' | 'centered';
  image?: { file: string; alt: string; position: string };
};

export const designCatalog = {
  hotel: {
    match: /\b(hotel(?:es)?|turismo|resort|alojamiento|hospitalidad|boutique hotel)\b/,
    label: 'Hospitalidad y destino', headline: 'El placer de detener el tiempo.',
    description: 'Una estancia para descubrir el destino a otro ritmo, desde la primera luz hasta la última conversación.',
    action: 'Explorar la estancia', featureTitle: 'La experiencia, a tu ritmo',
    features: ['Habitaciones y suites', 'Sabores del destino', 'Experiencias a medida'],
    palette: ['#f4eee3', '#25251c', '#45513d', '#e9dfcf'], typography: 'serif', composition: 'panorama',
    image: { file: 'hotel.webp', alt: 'Hotel iluminado junto a una piscina al anochecer', position: 'center 56%' },
  },
  jewelry: {
    match: /\b(joyeri[ae]s?|joyas|alta joyeria|marcas? de lujo|jewelry|fine jewellery)\b/,
    label: 'Joyería y objetos de lujo', headline: 'Piezas que guardan historias.',
    description: 'Formas precisas, materiales expresivos y detalles que se descubren de cerca.',
    action: 'Explorar la colección', featureTitle: 'El lenguaje de cada pieza',
    features: ['Piezas de firma', 'Una ocasión especial', 'El cuidado del detalle'],
    palette: ['#211818', '#f9eee1', '#edc19c', '#342326'], typography: 'serif', composition: 'atelier',
    image: { file: 'jewelry.webp', alt: 'Anillo engastado en un detalle de joyería', position: 'center 53%' },
  },
  restaurant: {
    match: /\b(restaurantes?|bistro|gastronomia|cafeteria|cocina de autor)\b/,
    label: 'Cocina y encuentro', headline: 'Una mesa para quedarse.',
    description: 'Ingredientes de temporada, platos para compartir y tiempo para disfrutar.',
    action: 'Descubrir la propuesta', featureTitle: 'Alrededor de la mesa',
    features: ['Carta de temporada', 'Bebidas y sobremesa', 'Encuentros privados'],
    palette: ['#fcf0d9', '#352018', '#873b28', '#f0dfbe'], typography: 'serif', composition: 'centered',
    image: { file: 'restaurant.webp', alt: 'Comedor cálido con mesas de madera y luminarias', position: 'center' },
  },
  realty: {
    match: /\b(inmobiliarias?|inmuebles|propiedades|real estate)\b/,
    label: 'Inmuebles y espacios', headline: 'El lugar donde empieza lo siguiente.',
    description: 'Descubre espacios por su arquitectura, su barrio y la forma en que quieres habitarlos.',
    action: 'Explorar propiedades', featureTitle: 'Encuentra tu espacio',
    features: ['Viviendas', 'Espacios comerciales', 'Acompañamiento'],
    palette: ['#ecf0e8', '#182821', '#315f4b', '#dfe7dc'], typography: 'sans', composition: 'sidebar',
    image: { file: 'realty.webp', alt: 'Residencia contemporánea de dos niveles rodeada de vegetación', position: 'center' },
  },
  commerce: {
    match: /\b(comercio electronico|e-commerce|ecommerce|tienda online|tienda en linea)\b/,
    label: 'Tienda y selección', headline: 'Una selección con criterio.',
    description: 'Encuentra piezas que merecen un lugar en tu día a día.',
    action: 'Ver la selección', featureTitle: 'Descubre la tienda',
    features: ['Novedades', 'Selección destacada', 'Compra y cuidados'],
    palette: ['#fff9e4', '#211e18', '#754408', '#f7e5aa'], typography: 'sans', composition: 'grid',
    image: { file: 'commerce.webp', alt: 'Reloj minimalista sobre un fondo claro', position: 'center' },
  },
  services: {
    match: /\b(servicios profesionales|consultori[ae]|consultora|asesoria|bufete|despacho)\b/,
    label: 'Estrategia y servicios profesionales', headline: 'Claridad para decidir. Criterio para avanzar.',
    description: 'Acompañamiento especializado para convertir decisiones complejas en próximos pasos concretos.',
    action: 'Conocer el enfoque', featureTitle: 'Cómo podemos acompañarte',
    features: ['Diagnóstico y estrategia', 'Implementación acompañada', 'Seguimiento y mejora'],
    palette: ['#edf3f6', '#142b3c', '#204f69', '#dce9ee'], typography: 'sans', composition: 'grid',
    image: { file: 'services.webp', alt: 'Vista ascendente de edificios de oficinas', position: 'center 42%' },
  },
  technology: {
    match: /\b(tecnologi[a-z]*|saas|startup|software|empresa tech)\b/,
    label: 'Productos digitales', headline: 'Tecnología que hace el trabajo más claro.',
    description: 'Herramientas para conectar procesos, equipos y decisiones.',
    action: 'Explorar el producto', featureTitle: 'De la idea a la operación',
    features: ['Producto', 'Integraciones', 'Implementación'],
    palette: ['#121e29', '#edf6ff', '#a1ddfc', '#1f3343'], typography: 'sans', composition: 'sidebar',
  },
  portfolio: {
    match: /\b(portafolios?|portfolio|dossier creativo|obra seleccionada)\b/,
    label: 'Práctica independiente', headline: 'Una mirada propia.',
    description: 'Proyectos, procesos y preguntas que dan forma a una práctica.',
    action: 'Ver proyectos', featureTitle: 'Trabajo seleccionado',
    features: ['Proyectos recientes', 'Proceso creativo', 'Colaboraciones'],
    palette: ['#f2ede9', '#252440', '#524776', '#e6dcef'], typography: 'serif', composition: 'atelier',
    image: { file: 'portfolio.webp', alt: 'Mesa de trabajo con pantalla, cuaderno y objetos de diseño', position: 'center' },
  },
} as const satisfies Record<string, DesignProfile>;

export type DesignId = keyof typeof designCatalog;

export function isDesignId(value: unknown): value is DesignId {
  return typeof value === 'string' && Object.hasOwn(designCatalog, value);
}

export function selectDesign(text: string): DesignId | undefined {
  const ids = Object.keys(designCatalog) as DesignId[];
  return ids.find((id) => designCatalog[id].match.test(text));
}
