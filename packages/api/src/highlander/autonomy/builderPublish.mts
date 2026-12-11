import { readdir, rename } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import type { ProjectFiles, ProjectPlan } from './project.mts';
import type { Principal } from './builderStore.mts';
import { bundle, inspect } from './project.mts';
import {
  ensurePrivateDirectory, principalKey, readPrivateJson, validUuid, writePrivateJson,
} from './builderStore.mts';

/**
 * BUILDER publication: a chosen, verified version is stored as plan + files and served
 * read-only by the app itself at /p/<slug>. The HTML is re-verified and re-bundled from
 * the deterministic compiler on every request, so only checked-in templates with hashed
 * inline scripts can ever be served. Unpublishing moves the record to a private archive.
 */

export interface Publication {
  slug: string;
  owner: string;
  projectId: string;
  jobId: string;
  revision: number;
  title: string;
  plan: ProjectPlan;
  files: ProjectFiles;
  publishedAt: number;
  updatedAt: number;
}
export interface PublicationLimits { maxPerUser: number; maxGlobal: number; maxBytes: number }
export const defaultPublicationLimits: PublicationLimits = Object.freeze({
  maxPerUser: 3,
  maxGlobal: 1000,
  maxBytes: 512 * 1024,
});

const slugPattern = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;
const reserved = new Set([
  'api', 'admin', 'login', 'logout', 'register', 'studio', 'highlander', 'oauth', 'static', 'assets',
  'soporte', 'support', 'pagos', 'payments', 'cuenta', 'account', 'www', 'app', 'p',
]);

export function validSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && slugPattern.test(slug) && !slug.includes('--') && !reserved.has(slug);
}

/** Slug from the page title plus a random suffix, e.g. "mesas-premium-3f9a2c". */
export function suggestSlug(title: string, random: () => string = () => randomBytes(3).toString('hex')) {
  const base = title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/g, '') || 'pagina';
  return base + '-' + random();
}

/** Response headers for a public page: opaque-origin sandbox, no framing, no third parties. */
export function publicHeaders(html: string) {
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ??
    "default-src 'none'";
  return {
    'Content-Type': 'text/html; charset=utf-8',
    // `sandbox allow-scripts` without allow-same-origin gives the page an opaque origin:
    // its scripts cannot read the app's cookies, storage or authenticated APIs.
    'Content-Security-Policy': csp + "; sandbox allow-scripts; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cache-Control': 'public, max-age=60',
    'X-Robots-Tag': 'noindex',
  };
}

export function createPublicationStore(directory: string, limitInput: Partial<PublicationLimits> = {}) {
  const limits = { ...defaultPublicationLimits, ...limitInput };
  const root = resolve(directory);
  const published = join(root, 'published');
  const archive = join(root, 'unpublished');

  async function load(slug: string) {
    if (!validSlug(slug)) return null;
    const folder = await ensurePrivateDirectory(published);
    const record = await readPrivateJson<Publication>(join(folder, slug + '.json'), limits.maxBytes);
    return record?.slug === slug ? record : null;
  }

  async function all() {
    const folder = await ensurePrivateDirectory(published);
    const records: Publication[] = [];
    for (const name of (await readdir(folder)).sort()) {
      const slug = name.slice(0, -5);
      if (!name.endsWith('.json') || !validSlug(slug)) continue;
      const record = await load(slug);
      if (record) records.push(record);
    }
    return records;
  }

  async function list(principal: Principal) {
    const owner = principalKey(principal);
    return (await all()).filter((record) => record.owner === owner).map(({ slug, projectId, jobId, revision, title, publishedAt, updatedAt }) =>
      ({ slug, projectId, jobId, revision, title, publishedAt, updatedAt, path: '/p/' + slug }));
  }

  /**
   * Publishes (or updates) a verified version. A project keeps one slug; publishing another
   * revision of the same project replaces the content behind the same address.
   */
  async function publish(principal: Principal, input: {
    slug?: string; projectId: string; jobId: string; revision: number; plan: ProjectPlan; files: ProjectFiles;
  }) {
    if (!validUuid(input.projectId) || !validUuid(input.jobId)) return { status: 400 as const, error: 'invalid_project' };
    if (inspect(input.plan, input.files, []).length) return { status: 422 as const, error: 'verification_failed' };
    const html = bundle(input.plan, input.files);
    if (Buffer.byteLength(html) > limits.maxBytes / 2) return { status: 413 as const, error: 'page_too_large' };
    const owner = principalKey(principal);
    const records = await all();
    const sameProject = records.find((record) => record.owner === owner && record.projectId === input.projectId);
    const slug = sameProject?.slug ?? input.slug ?? suggestSlug(input.plan.title);
    if (!validSlug(slug)) return { status: 400 as const, error: 'invalid_slug' };
    if (sameProject && input.slug && input.slug !== sameProject.slug) return { status: 409 as const, error: 'project_already_published' };
    const taken = records.find((record) => record.slug === slug);
    if (taken && taken.owner !== owner) return { status: 409 as const, error: 'slug_taken' };
    if (!taken && records.filter((record) => record.owner === owner).length >= limits.maxPerUser) {
      return { status: 429 as const, error: 'publication_limit' };
    }
    if (!taken && records.length >= limits.maxGlobal) return { status: 429 as const, error: 'publication_capacity' };
    const now = Date.now();
    const record: Publication = {
      slug, owner, projectId: input.projectId, jobId: input.jobId, revision: input.revision,
      title: input.plan.title, plan: input.plan, files: input.files,
      publishedAt: taken?.publishedAt ?? now, updatedAt: now,
    };
    const folder = await ensurePrivateDirectory(published);
    try {
      await writePrivateJson(folder, slug + '.json', record, limits.maxBytes, !taken);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { status: 409 as const, error: 'slug_taken' };
      if (error instanceof RangeError) return { status: 413 as const, error: 'page_too_large' };
      throw error;
    }
    return { status: 200 as const, publication: { slug, path: '/p/' + slug, revision: record.revision, updatedAt: now } };
  }

  async function unpublish(principal: Principal, slug: string) {
    const record = await load(slug);
    if (!record || record.owner !== principalKey(principal)) return { status: 404 as const };
    const folder = await ensurePrivateDirectory(archive);
    await rename(join(published, slug + '.json'), join(folder, slug + '-' + Date.now() + '.json'));
    return { status: 200 as const };
  }

  /** Public, read-only. Returns verified HTML or null. */
  async function render(slug: string) {
    const record = await load(slug);
    if (!record || inspect(record.plan, record.files, []).length) return null;
    return bundle(record.plan, record.files);
  }

  /** Jobs behind a live publication must never be cleaned up by the job retention. */
  async function protectedJobs() {
    return new Set((await all()).map((record) => record.jobId));
  }

  return { publish, unpublish, list, render, protectedJobs, load, limits };
}
