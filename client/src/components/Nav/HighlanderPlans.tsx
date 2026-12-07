import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { Dialog, DialogPanel, DialogTitle, DialogDescription } from '@headlessui/react';

const countries = {
  CO: { label: 'Colombia', locale: 'es-CO', currency: 'COP', decimals: 0 },
  MX: { label: 'México', locale: 'es-MX', currency: 'MXN', decimals: 0 },
  ES: { label: 'España', locale: 'es-ES', currency: 'EUR', decimals: 2 },
} as const;

type Country = keyof typeof countries;

const plans = [
  {
    id: 'free',
    name: 'Gratis',
    prices: { CO: 0, MX: 0, ES: 0 },
    features: ["Chat y preguntas de conocimiento general", "Redacción, traducción y resúmenes", "Estudio, matemáticas y explicaciones paso a paso", "Programación: escribir y explicar código", "Análisis de fotografías y PDF", "Historias y guiones en texto", "Imágenes con cupo promocional sujeto a disponibilidad", "Uso limitado y publicidad prevista"],
  },
  {
    id: 'basic',
    name: 'Básico',
    prices: { CO: 19900, MX: 109, ES: 5.99 },
    features: ["Todo lo previsto en Gratis", "Mayor capacidad de chat y razonamiento", "Programación, depuración y aprendizaje de lenguajes", "Redacción profesional y análisis de documentos", "Planificación personal y productividad", "Creación y edición de imágenes", "Videos cortos con créditos", "Sin publicidad"],
  },
  {
    id: 'plus',
    name: 'Plus',
    prices: { CO: 49900, MX: 249, ES: 12.99 },
    features: ["Todo lo previsto en Básico", "Modelos avanzados y razonamiento complejo", "Investigación web con fuentes y memoria", "Análisis de datos, tablas y gráficos", "Creación de documentos PDF, Word y Excel y presentaciones", "Programación avanzada, SQL, APIs y revisión de código", "Imágenes y videos de mayor calidad", "Historias audiovisuales de varias escenas con créditos", "Creación de páginas web con créditos", "Descarga de código y proyectos"],
  },
  {
    id: 'pro',
    name: 'Pro',
    prices: { CO: 99900, MX: 549, ES: 29.99 },
    features: ["Todo lo previsto en Plus", "Investigación profunda e informes extensos", "Ingeniería de software, pruebas, depuración y ejecución aislada de código", "Agentes de trabajo y automatización de tareas", "Análisis avanzado de datos y archivos", "Integraciones con GitHub, Vercel y bases de datos", "Películas, cortometrajes y novelas audiovisuales por escenas", "Voces, música y edición de video con créditos", "Builder: tiendas y aplicaciones web", "Más créditos y prioridad"],
  },
  {
    id: 'business',
    name: 'Business',
    prices: { CO: 199900, MX: 1099, ES: 59.99 },
    features: ["Todo lo previsto en Pro", "Equipos, espacios de trabajo y permisos", "Asistentes especializados y procesos empresariales", "Investigación de mercado y análisis financiero de datos", "Informes y automatizaciones de productividad", "Sistemas empresariales, CRM e inventarios", "Integraciones comerciales y bots", "Producción audiovisual y campañas comerciales", "Mayor capacidad de proyectos simultáneos", "Mayor presupuesto de créditos y soporte prioritario"],
  },
] as const;

function formatPrice(amount: number, country: Country) {
  const { locale, currency, decimals } = countries[country];
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount);
}

export function HighlanderPlanCatalog() {
  const [country, setCountry] = useState<Country>('CO');

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border-light bg-surface-secondary p-3 text-sm text-text-secondary">
        Una inteligencia artificial para aprender, investigar, programar, trabajar y crear. Vista previa de lanzamiento: los planes, prestaciones y límites todavía no están activados.
        No se realizan cobros.
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="highlander-plan-country" className="text-sm font-medium text-text-primary">
          País y moneda
        </label>
        <select
          id="highlander-plan-country"
          value={country}
          onChange={(event) => {
            const value = event.target.value;
            if (Object.prototype.hasOwnProperty.call(countries, value)) setCountry(value as Country);
          }}
          className="rounded-lg border border-border-light bg-surface-primary px-3 py-2 text-sm text-text-primary"
        >
          {Object.entries(countries).map(([code, { label, currency }]) => (
            <option key={code} value={code}>{label} ({currency})</option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {plans.map((plan) => (
          <section
            key={plan.id}
            aria-label={'Plan ' + plan.name}
            className={'flex flex-col gap-3 rounded-2xl border p-4 ' + (plan.id === 'plus' ? 'border-current text-text-primary' : 'border-border-light text-text-primary')}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-semibold">{plan.name}</h3>
              {plan.id === 'plus' && (
                <span className="rounded-full bg-surface-secondary px-2 py-1 text-xs">Recomendado</span>
              )}
            </div>
            <div>
              <span className="text-2xl font-bold">{formatPrice(plan.prices[country], country)}</span>
              <span className="ml-1 text-xs text-text-secondary">/ mes</span>
            </div>
            <p className="text-xs font-medium text-text-secondary">Prestaciones previstas</p>
            <ul className="flex flex-1 flex-col gap-2 text-sm">
              {plan.features.map((feature) => (
                <li key={feature} className="flex items-start gap-2">
                  <Check size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
            <p className="border-t border-border-light pt-3 text-xs text-text-secondary">
              {plan.id === 'free' ? 'Acceso actual sin suscripción comercial.' : 'Contratación aún no disponible.'}
            </p>
          </section>
        ))}
      </div>
      <p className="text-xs text-text-secondary">
        Precios propuestos de lanzamiento. El país seleccionado solo cambia la visualización;
        no asigna un plan ni cambia la cuenta. Todas las funciones se solicitarán desde el mismo chat. La programación asistida no implica ejecución o publicación automática de código; las herramientas avanzadas requieren integración y pruebas. Los créditos, la duración disponible y la calidad dependen del plan y del modelo; los cupos exactos se definirán después de verificar los costos. No incluye generación ilimitada.
      </p>
    </div>
  );
}

export default function HighlanderPlans({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} className="relative z-[150]">
      <div className="fixed inset-0 bg-black/70" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-3 sm:p-6">
        <DialogPanel className="max-h-[90dvh] w-full max-w-5xl overflow-y-auto rounded-2xl bg-background p-5 shadow-2xl sm:p-7">
          <div className="mb-5 flex items-start justify-between gap-3">
            <div>
              <DialogTitle className="text-xl font-bold text-text-primary">Planes HIGHLANDER AI</DialogTitle>
              <DialogDescription className="mt-1 text-sm text-text-secondary">Elige el país para consultar los precios mensuales.</DialogDescription>
            </div>
            <button type="button" onClick={onClose} aria-label="Cerrar planes" className="rounded-lg p-2 text-text-primary hover:bg-surface-hover">
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <HighlanderPlanCatalog />
        </DialogPanel>
      </div>
    </Dialog>
  );
}
