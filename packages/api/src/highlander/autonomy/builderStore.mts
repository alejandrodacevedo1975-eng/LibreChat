import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rename, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { MAX_CATALOG_PRODUCTS } from './project.mts';

/**
 * BUILDER per-project "database": a small JSON document per (user, project) on the
 * private persistent volume (e.g. /data/highlander-autonomy). No external service,
 * no arbitrary schema: products only, with strict size limits.
 */

export interface Principal { user: string; tenant: string | null }
export interface CatalogProduct {
  id: string;
  name: string;
  price: number;
  description: string;
  category: string;
  available: boolean;
}
export interface Catalog {
  projectId: string;
  version: number;
  updatedAt: number;
  products: CatalogProduct[];
}
export interface CatalogLimits { maxProducts: number; maxProjectsPerUser: number; maxBytes: number }

export const defaultCatalogLimits: CatalogLimits = Object.freeze({
  maxProducts: MAX_CATALOG_PRODUCTS,
  maxProjectsPerUser: 20,
  maxBytes: 128 * 1024,
});

const MAX_PRICE = 100_000_000;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const productIdPattern = /^[A-Za-z0-9_-]{1,40}$/;
const control = /[\u0000-\u001f\u007f]/g;

export const validUuid = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 36 && uuidPattern.test(value);

/** Directory-safe, non-reversible key for a principal (user + tenant). */
export function principalKey({ user, tenant }: Principal) {
  if (typeof user !== 'string' || !user) throw new TypeError('invalid_principal');
  return createHash('sha256').update(JSON.stringify([user, tenant ?? null])).digest('hex').slice(0, 40);
}

// ---------------------------------------------------------------- private files

export async function ensurePrivateDirectory(path: string) {
  const root = resolve(path);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stat = await lstat(root);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || (await realpath(root)) !== root) {
    throw new Error('builder_store_requires_private_directory');
  }
  return root;
}

export async function readPrivateJson<T>(file: string, maxBytes: number): Promise<T | null> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes || (stat.mode & 0o077) !== 0) throw new Error('invalid_builder_file');
    return JSON.parse(await handle.readFile('utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  } finally {
    await handle?.close();
  }
}

/** Atomic replace (temp file + fsync + rename). `exclusive` fails with EEXIST if the target exists. */
export async function writePrivateJson(directory: string, name: string, value: unknown, maxBytes: number, exclusive = false) {
  const payload = JSON.stringify(value);
  if (Buffer.byteLength(payload) > maxBytes) throw new RangeError('builder_record_too_large');
  const target = join(directory, name);
  if (exclusive) {
    const handle = await open(target, 'wx', 0o600);
    try {
      await handle.writeFile(payload);
      await handle.sync();
    } finally {
      await handle.close();
    }
    return;
  }
  const temp = join(directory, '.' + randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(payload);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, target);
  } finally {
    await unlink(temp).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  }
}

// ---------------------------------------------------------------- validation

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(control, ' ').trim().slice(0, max) : '';

/** Normalizes untrusted product input. Returns null when anything is invalid (never substitutes). */
export function normalizeProducts(input: unknown, limits: CatalogLimits = defaultCatalogLimits): CatalogProduct[] | null {
  if (!Array.isArray(input) || input.length > limits.maxProducts) return null;
  const ids = new Set<string>();
  const products: CatalogProduct[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') return null;
    const item = raw as Record<string, unknown>;
    const name = text(item.name, 60);
    const price = typeof item.price === 'string' && /^\d{1,3}(?:\.\d{3})+$|^\d{1,9}$/.test(item.price.trim())
      ? Number(item.price.trim().replace(/\./g, '')) : item.price;
    const id = item.id === undefined || item.id === '' ? randomUUID().slice(0, 8) : item.id;
    if (!name || typeof id !== 'string' || !productIdPattern.test(id) || ids.has(id) ||
        !Number.isSafeInteger(price) || (price as number) < 1 || (price as number) > MAX_PRICE ||
        (item.available !== undefined && typeof item.available !== 'boolean') ||
        (item.description !== undefined && typeof item.description !== 'string') ||
        (item.category !== undefined && typeof item.category !== 'string') ||
        (typeof item.description === 'string' && item.description.length > 300) ||
        (typeof item.category === 'string' && item.category.length > 40) ||
        (typeof item.name === 'string' && item.name.length > 60)) return null;
    ids.add(id);
    products.push({
      id, name, price: price as number,
      description: text(item.description, 300), category: text(item.category, 40),
      available: item.available !== false,
    });
  }
  return products;
}

// ---------------------------------------------------------------- catalog store

export function createCatalogStore(directory: string, limitInput: Partial<CatalogLimits> = {}) {
  const limits = { ...defaultCatalogLimits, ...limitInput };
  const base = join(resolve(directory), 'catalogs');

  async function userDirectory(principal: Principal) {
    await ensurePrivateDirectory(base);
    return ensurePrivateDirectory(join(base, principalKey(principal)));
  }

  async function get(principal: Principal, projectId: string): Promise<Catalog> {
    if (!validUuid(projectId)) throw new TypeError('invalid_project');
    const folder = await userDirectory(principal);
    const stored = await readPrivateJson<Catalog>(join(folder, projectId + '.json'), limits.maxBytes);
    if (stored && (stored.projectId !== projectId || !normalizeProducts(stored.products, limits))) {
      throw new Error('invalid_catalog_record');
    }
    return stored ?? { projectId, version: 0, updatedAt: 0, products: [] };
  }

  /** Replaces the whole product list. `expectedVersion` prevents lost updates between devices. */
  async function put(principal: Principal, projectId: string, input: unknown, expectedVersion: unknown) {
    if (!validUuid(projectId)) return { status: 400 as const, error: 'invalid_project' };
    const products = normalizeProducts(input, limits);
    if (!products) return { status: 400 as const, error: 'invalid_products' };
    const folder = await userDirectory(principal);
    const current = await get(principal, projectId);
    if (expectedVersion !== current.version) return { status: 409 as const, error: 'version_conflict', catalog: current };
    if (current.version === 0) {
      const existing = (await readdir(folder)).filter((name) => name.endsWith('.json')).length;
      if (existing >= limits.maxProjectsPerUser) return { status: 429 as const, error: 'too_many_catalogs' };
    }
    const catalog: Catalog = { projectId, version: current.version + 1, updatedAt: Date.now(), products };
    try {
      await writePrivateJson(folder, projectId + '.json', catalog, limits.maxBytes);
    } catch (error) {
      if (error instanceof RangeError) return { status: 413 as const, error: 'catalog_too_large' };
      throw error;
    }
    return { status: 200 as const, catalog };
  }

  return { get, put, limits };
}
