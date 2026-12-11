import { readdir, rename, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ProjectFiles, ProjectPlan, Section } from './project.mts';
import type { Principal } from './builderStore.mts';
import { applyCatalog, bundle, compile, inspect } from './project.mts';
import { createCatalogStore, ensurePrivateDirectory, validUuid } from './builderStore.mts';
import { createPublicationStore } from './builderPublish.mts';

/**
 * BUILDER services on top of the chat job memory: per-project catalogs, preview with the
 * stored catalog, publication at /p/<slug> and safe job retention. Read-only toward the
 * chat jobs: it never changes a job record.
 */

interface ProjectJob {
  id: string;
  status: string;
  owner: Principal;
  project?: { id: string; revision: number; plan?: ProjectPlan; files?: ProjectFiles; required: Section[] };
}
interface JobReader { load: (id: string) => Promise<ProjectJob | null> }

export interface BuilderServiceOptions {
  /** Persistent private directory, e.g. /data/highlander-autonomy. */
  directory: string;
  memory: JobReader;
  publishEnabled: boolean;
  catalogLimits?: Parameters<typeof createCatalogStore>[1];
  publicationLimits?: Parameters<typeof createPublicationStore>[1];
}

const owns = (job: ProjectJob, principal: Principal) =>
  job.owner.user === principal.user && job.owner.tenant === principal.tenant;

export function createBuilderService({
  directory, memory, publishEnabled, catalogLimits, publicationLimits,
}: BuilderServiceOptions) {
  const root = resolve(directory);
  const catalogs = createCatalogStore(join(root, 'builder'), catalogLimits);
  const publications = createPublicationStore(join(root, 'builder'), publicationLimits);

  /** Completed, owned and verified project job, or null (callers answer 404). */
  async function verifiedJob(principal: Principal, jobId: unknown) {
    if (!validUuid(jobId)) return null;
    const job = await memory.load(jobId);
    const project = job?.project;
    if (!job || !owns(job, principal) || job.status !== 'completed' || !project?.plan || !project.files ||
        inspect(project.plan, project.files, project.required ?? []).length) return null;
    return { job, project: { ...project, plan: project.plan, files: project.files } };
  }

  async function getCatalog(principal: Principal, jobId: unknown) {
    const verified = await verifiedJob(principal, jobId);
    if (!verified) return { status: 404 as const };
    return { status: 200 as const, catalog: await catalogs.get(principal, verified.project.id) };
  }

  async function putCatalog(principal: Principal, jobId: unknown, products: unknown, expectedVersion: unknown) {
    const verified = await verifiedJob(principal, jobId);
    if (!verified) return { status: 404 as const };
    return catalogs.put(principal, verified.project.id, products, expectedVersion);
  }

  /** Plan + files of the version with the stored catalog applied (verified). */
  async function withCatalog(principal: Principal, jobId: unknown) {
    const verified = await verifiedJob(principal, jobId);
    if (!verified) return null;
    const catalog = await catalogs.get(principal, verified.project.id);
    const plan = applyCatalog(verified.project.plan, catalog.products);
    const files = plan === verified.project.plan ? verified.project.files : compile(plan);
    if (inspect(plan, files, verified.project.required ?? []).length) return null;
    return { ...verified, plan, files, catalog };
  }

  async function preview(principal: Principal, jobId: unknown) {
    const result = await withCatalog(principal, jobId);
    return result ? { status: 200 as const, html: bundle(result.plan, result.files) } : { status: 404 as const };
  }

  async function publish(principal: Principal, jobId: unknown, slug?: unknown) {
    if (!publishEnabled) return { status: 404 as const };
    if (slug !== undefined && typeof slug !== 'string') return { status: 400 as const, error: 'invalid_slug' };
    const result = await withCatalog(principal, jobId);
    if (!result) return { status: 404 as const };
    return publications.publish(principal, {
      slug: slug || undefined, projectId: result.project.id, jobId: result.job.id,
      revision: result.project.revision, plan: result.plan, files: result.files,
    });
  }

  async function unpublish(principal: Principal, slug: unknown) {
    if (!publishEnabled || typeof slug !== 'string') return { status: 404 as const };
    return publications.unpublish(principal, slug);
  }

  async function listPublications(principal: Principal) {
    if (!publishEnabled) return { status: 404 as const };
    return { status: 200 as const, publications: await publications.list(principal) };
  }

  async function renderPublic(slug: unknown) {
    if (!publishEnabled || typeof slug !== 'string') return null;
    return publications.render(slug);
  }

  return {
    getCatalog, putCatalog, preview, publish, unpublish, listPublications, renderPublic,
    protectedJobs: () => publications.protectedJobs(),
    config: () => ({ publishEnabled, catalog: catalogs.limits, publication: publications.limits }),
  };
}

/**
 * Recoverable cleanup for chat job records: moves `<jobs>/<id>.json` into a private
 * sibling archive. The archive keeps at most `maxArchived` files; only the oldest
 * archived files beyond that are deleted.
 */
export function createJobArchiver(jobsDirectory: string, { maxArchived = 2000 } = {}) {
  const jobs = resolve(jobsDirectory);
  const archive = jobs + '-archive';
  return async function archiveJob(id: string) {
    if (!validUuid(id)) throw new TypeError('invalid_job_id');
    const folder = await ensurePrivateDirectory(archive);
    await rename(join(jobs, id + '.json'), join(folder, id + '.json'));
    const names = (await readdir(folder)).filter((name) => name.endsWith('.json'));
    if (names.length <= maxArchived) return;
    const dated = await Promise.all(names.map(async (name) => ({ name, time: (await stat(join(folder, name))).mtimeMs })));
    for (const { name } of dated.sort((a, b) => a.time - b.time).slice(0, names.length - maxArchived)) {
      await unlink(join(folder, name)).catch(() => undefined);
    }
  };
}
