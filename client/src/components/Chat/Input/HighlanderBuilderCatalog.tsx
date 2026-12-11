import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiBaseUrl, request } from 'librechat-data-provider';
import { HighlanderBuilderPreview } from './HighlanderBuilderPreview';

type Product = { id?: string; name: string; price: number | string; available: boolean };
type Catalog = { projectId: string; version: number; products: Product[] };
type Publication = { slug: string; projectId: string; revision: number; path: string };
type Config = { publishEnabled: boolean; catalog: { maxProducts: number } };

const endpoint = () => apiBaseUrl() + '/api/highlander/builder';
const formatPrice = (value: number | string) =>
  String(value).replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const toPrice = (value: number | string) => Number(String(value).replace(/\D/g, ''));

/**
 * Catálogo editable del proyecto (base de datos simple en el servidor) y publicación
 * de la versión elegida en /p/<dirección>. Se oculta si el servidor no lo tiene activo.
 */
export function HighlanderBuilderCatalog({ jobId, projectId }: { jobId: string; projectId: string }) {
  const queryClient = useQueryClient();
  const [products, setProducts] = useState<Product[]>([]);
  const [slug, setSlug] = useState('');
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<{ html?: string; error: boolean } | null>(null);

  const config = useQuery<Config>({
    queryKey: ['highlanderBuilderConfig'],
    queryFn: ({ signal }) => request.get(endpoint() + '/config', { signal }),
    retry: false,
    staleTime: 60_000,
  });
  const catalog = useQuery<{ catalog: Catalog }>({
    queryKey: ['highlanderBuilderCatalog', jobId],
    queryFn: ({ signal }) => request.get(endpoint() + '/' + jobId + '/catalog', { signal }),
    enabled: config.isSuccess,
    retry: false,
  });
  const publications = useQuery<{ publications: Publication[] }>({
    queryKey: ['highlanderBuilderPublications'],
    queryFn: ({ signal }) => request.get(endpoint() + '/publications', { signal }),
    enabled: config.data?.publishEnabled === true,
    retry: false,
  });

  useEffect(() => {
    if (catalog.data) setProducts(catalog.data.catalog.products);
  }, [catalog.data]);

  const save = useMutation({
    mutationFn: (): Promise<{ catalog: Catalog }> => request.put(endpoint() + '/' + jobId + '/catalog', {
      version: catalog.data?.catalog.version ?? 0,
      products: products.map((product) => ({ ...product, price: toPrice(product.price) })),
    }),
    onSuccess: (result) => {
      queryClient.setQueryData(['highlanderBuilderCatalog', jobId], result);
      setMessage('Catálogo guardado.');
    },
    onError: () => setMessage('No se pudo guardar. Revisa nombres y precios (enteros en pesos) o recarga.'),
  });
  const publish = useMutation({
    mutationFn: (): Promise<{ publication: Publication }> =>
      request.post(endpoint() + '/' + jobId + '/publish', slug ? { slug } : {}),
    onSuccess: () => {
      void queryClient.invalidateQueries(['highlanderBuilderPublications']);
      setMessage('Página publicada.');
    },
    onError: () => setMessage('No se pudo publicar (dirección ocupada o límite de páginas alcanzado).'),
  });
  const unpublish = useMutation({
    mutationFn: (target: string) => request.delete(endpoint() + '/publications/' + encodeURIComponent(target)),
    onSuccess: () => {
      void queryClient.invalidateQueries(['highlanderBuilderPublications']);
      setMessage('Página despublicada.');
    },
  });

  async function openPreview() {
    setPreview({ error: false });
    try {
      const result = await request.get<{ html: string }>(endpoint() + '/' + jobId + '/preview');
      setPreview({ html: result.html, error: false });
    } catch {
      setPreview({ error: true });
    }
  }

  if (!config.isSuccess) return null;
  const max = config.data.catalog.maxProducts;
  const published = publications.data?.publications.find((item) => item.projectId === projectId);
  const update = (index: number, patch: Partial<Product>) =>
    setProducts((list) => list.map((item, position) => (position === index ? { ...item, ...patch } : item)));

  return (
    <details className="highlander-builder-catalog">
      <summary>Catálogo y publicación</summary>
      <p className="text-text-secondary">Productos guardados para este proyecto (precios en pesos colombianos).</p>
      <ul>
        {products.map((product, index) => (
          <li key={product.id ?? 'nuevo-' + index}>
            <input
              aria-label="Nombre del producto"
              value={product.name}
              maxLength={60}
              onChange={(event) => update(index, { name: event.target.value })}
            />
            <input
              aria-label="Precio en pesos"
              inputMode="numeric"
              value={formatPrice(product.price)}
              onChange={(event) => update(index, { price: event.target.value })}
            />
            <label>
              <input
                type="checkbox"
                checked={product.available}
                onChange={(event) => update(index, { available: event.target.checked })}
              />
              Disponible
            </label>
            <button type="button" onClick={() => setProducts((list) => list.filter((_, position) => position !== index))}>
              Quitar
            </button>
          </li>
        ))}
      </ul>
      <div className="highlander-builder-actions">
        <button
          type="button"
          disabled={products.length >= max}
          onClick={() => setProducts((list) => [...list, { name: '', price: '', available: true }])}
        >
          Agregar producto
        </button>
        <button type="button" disabled={save.isLoading} onClick={() => save.mutate()}>Guardar catálogo</button>
        <button type="button" aria-haspopup="dialog" onClick={() => void openPreview()}>Ver con catálogo</button>
      </div>
      {config.data.publishEnabled && (
        <div className="highlander-builder-publish">
          {published ? (
            <p>
              Publicada en{' '}
              <a href={published.path} target="_blank" rel="noopener noreferrer">
                {window.location.origin + published.path}
              </a>{' '}
              (versión {published.revision})
            </p>
          ) : (
            <label>
              Dirección (opcional)
              <input
                value={slug}
                maxLength={48}
                placeholder="mi-tienda"
                onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
              />
            </label>
          )}
          <div className="highlander-builder-actions">
            <button type="button" disabled={publish.isLoading} onClick={() => publish.mutate()}>
              {published ? 'Actualizar con esta versión' : 'Publicar esta versión'}
            </button>
            {published && (
              <button type="button" disabled={unpublish.isLoading} onClick={() => unpublish.mutate(published.slug)}>
                Despublicar
              </button>
            )}
          </div>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {preview && (
        <HighlanderBuilderPreview html={preview.html} error={preview.error} onClose={() => setPreview(null)} />
      )}
    </details>
  );
}
