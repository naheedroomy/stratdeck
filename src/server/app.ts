import express, { type Request, type Response, type NextFunction } from 'express';
import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { Store } from '../storage/database.js';
import { MediaStore } from '../storage/media.js';
import { loadPassword, verifyPassword, tokenHash } from '../auth/password.js';
import { ExportSchema, type CategoryVisibility, type SessionRole } from '../core/types.js';

export interface DiscordAdminBridge {
  setCategoryVisibility(discordCategoryId: string, visibility: CategoryVisibility): Promise<void>;
  updateNoteMessage(input: {
    discordChannelId: string;
    discordMessageId: string | null;
    markdown: string;
    target?: 'overview' | 'step';
    stepNumber?: number;
  }): Promise<{ messageId: string | null }>;
  deleteCategoryWithChannels(discordCategoryId: string): Promise<void>;
  deleteChannel(discordChannelId: string): Promise<void>;
}

export interface CreateAppOptions {
  store: Store;
  media: MediaStore;
  passwordFile: string;
  adminPasswordFile?: string;
  sessionSecret: string;
  sessionDays?: number;
  secureCookies?: boolean;
  publicDir?: string;
  discordAdmin?: DiscordAdminBridge;
  onIcarusPublish?: (req: Request, res: Response) => Promise<void> | void;
  onIcarusSyncStatus?: (req: Request, res: Response) => Promise<void> | void;
}

export function createApp(options: CreateAppOptions) {
  const app = express();
  app.set('trust proxy', process.env.NODE_ENV === 'production' ? 1 : false);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob: https://i.ytimg.com; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    );
    next();
  });

  // Icarus publish & sync-status endpoints
  if (options.onIcarusPublish) {
    app.post(
      '/api/icarus/publish',
      express.json({ limit: '150mb' }),
      (req, res, next) => {
        privateResponse(res);
        Promise.resolve(options.onIcarusPublish!(req, res)).catch(next);
      },
    );
  }
  if (options.onIcarusSyncStatus) {
    app.get('/api/icarus/sync-status', (req, res, next) => {
      privateResponse(res);
      Promise.resolve(options.onIcarusSyncStatus!(req, res)).catch(next);
    });
  }

  app.use(express.json({ limit: '64kb' }));

  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'ok' });
  });

  app.post('/api/session', async (req, res) => {
    privateResponse(res);
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Request rejected' });
    const ip = req.ip ?? 'unknown';
    const now = Date.now();
    for (const key of [ip, '*']) {
      const row = options.store.db.prepare('SELECT count,window_start FROM attempts WHERE ip=?').get(key) as any;
      if (row && now - row.window_start < 15 * 60_000 && row.count >= (key === '*' ? 80 : 20)) {
        return res.status(429).json({ error: 'Unable to sign in. Try again later.' });
      }
    }
    for (const key of [ip, '*']) {
      options.store.db
        .prepare(
          'INSERT INTO attempts(ip,count,window_start) VALUES(?,1,?) ON CONFLICT(ip) DO UPDATE SET count=CASE WHEN ?-window_start>900000 THEN 1 ELSE count+1 END,window_start=CASE WHEN ?-window_start>900000 THEN ? ELSE window_start END',
        )
        .run(key, now, now, now, now);
    }

    const mode: SessionRole = req.body?.mode === 'admin' ? 'admin' : 'viewer';
    const passwordFile = mode === 'admin' ? options.adminPasswordFile : options.passwordFile;
    const record = passwordFile ? await loadPassword(passwordFile) : null;
    const valid = typeof req.body?.password === 'string' && record ? await verifyPassword(req.body.password, record) : false;
    if (!valid) {
      return res.status(401).json({ error: 'Unable to sign in. Check the password and try again.' });
    }

    options.store.db.prepare('DELETE FROM attempts WHERE ip IN (?,?)').run(ip, '*');
    const token = randomBytes(32).toString('base64url');
    const expires = now + (options.sessionDays ?? 7) * 86400_000;
    options.store.db
      .prepare('INSERT INTO sessions(token_hash,expires_at,password_version,role) VALUES(?,?,?,?)')
      .run(tokenHash(token, options.sessionSecret), expires, record!.version, mode);
    res.cookie('playbook_session', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: options.secureCookies ?? false,
      path: '/',
      maxAge: expires - now,
    });
    return res.json({ authenticated: true, role: mode, expiresAt: new Date(expires).toISOString() });
  });

  const auth = async (req: Request, res: Response, nextFn: NextFunction) => {
    privateResponse(res);
    const token = cookie(req, 'playbook_session');
    if (!token) return res.status(401).json({ error: 'Authentication required' });
    const hash = tokenHash(token, options.sessionSecret);
    const session = options.store.db
      .prepare('SELECT expires_at,password_version,role FROM sessions WHERE token_hash=?')
      .get(hash) as { expires_at: number; password_version: number; role?: string } | undefined;
    const role: SessionRole = session?.role === 'admin' ? 'admin' : 'viewer';
    const passwordFile = role === 'admin' ? options.adminPasswordFile : options.passwordFile;
    const record = passwordFile ? await loadPassword(passwordFile) : null;
    if (!session || session.expires_at <= Date.now() || !record || session.password_version !== record.version) {
      options.store.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash);
      return res.status(401).json({ error: 'Authentication required' });
    }
    res.locals.tokenHash = hash;
    res.locals.role = role;
    nextFn();
  };

  const requireAdmin = (_req: Request, res: Response, nextFn: NextFunction) => {
    if (res.locals.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    nextFn();
  };

  app.delete('/api/session', auth, (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Request rejected' });
    options.store.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(res.locals.tokenHash);
    res.clearCookie('playbook_session', {
      httpOnly: true,
      sameSite: 'lax',
      secure: options.secureCookies ?? false,
      path: '/',
    });
    res.status(204).end();
  });

  app.get('/api/session', auth, (_req, res) => {
    res.json({ authenticated: true, role: res.locals.role as SessionRole });
  });

  app.get('/api/library', auth, (_req, res) => {
    const isAdmin = res.locals.role === 'admin';
    const categories = options.store.listCategories(isAdmin);
    const allowedCatIds = new Set(categories.map(c => c.id));
    const strategies = options.store
      .listStrategies()
      .filter((s: any) => hasContent(s) && allowedCatIds.has(s.categoryId))
      .map((s: any) => ({
        id: s.id,
        categoryId: s.categoryId,
        position: s.position,
        sourceName: s.sourceName,
        title: s.title,
        syncStatus: s.syncStatus,
        tags: s.tags,
        revision: s.revision,
        overview: s.overview,
        stepCount: s.steps.length,
      }));
    res.json({
      guildId: options.store.getMeta<{ id: string }>('guild')?.id ?? null,
      categories,
      strategies,
    });
  });

  app.get('/api/status', auth, (_req, res) => {
    const isAdmin = res.locals.role === 'admin';
    const allowedCatIds = new Set(options.store.listCategories(isAdmin).map(c => c.id));
    res.json({
      lastSuccessfulReconciliation: options.store.getMeta('lastSuccessfulReconciliation'),
      lastSuccessfulSync: options.store.getMeta('lastSuccessfulSync'),
      strategyCount: options.store
        .listStrategies()
        .filter((s: any) => hasContent(s) && allowedCatIds.has(s.categoryId)).length,
    });
  });

  app.get('/api/search', auth, (req, res) => {
    const isAdmin = res.locals.role === 'admin';
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200).toLocaleLowerCase() : '';
    if (!query) return res.json({ results: [] });
    const categoriesList = options.store.listCategories(isAdmin);
    const categories = new Map(categoriesList.map(c => [c.id, c.name]));
    const results = options.store
      .listStrategies()
      .filter((s: any) => hasContent(s) && categories.has(s.categoryId))
      .filter((s: any) =>
        [
          categories.get(s.categoryId) ?? '',
          s.sourceName,
          s.title,
          ...s.overview.map((n: any) => n.markdown),
          ...s.steps.flatMap((step: any) => step.notes.map((n: any) => n.markdown)),
        ].some(text => String(text).toLocaleLowerCase().includes(query)),
      )
      .map((s: any) => ({
        id: s.id,
        categoryId: s.categoryId,
        position: s.position,
        sourceName: s.sourceName,
        title: s.title,
        syncStatus: s.syncStatus,
        tags: s.tags,
        revision: s.revision,
        overview: s.overview,
        stepCount: s.steps.length,
      }));
    res.json({ results });
  });

  app.get('/api/strategies/:id', auth, (req, res) => {
    const isAdmin = res.locals.role === 'admin';
    const s = options.store.getStrategy(String(req.params.id));
    if (!s || !hasContent(s)) return res.status(404).json({ error: 'Strategy unavailable' });
    if (!isAdmin && !options.store.isCategoryVisible(s.categoryId)) {
      return res.status(404).json({ error: 'Strategy unavailable' });
    }
    res.json(s);
  });

  app.get('/api/media/:file', auth, async (req, res) => {
    try {
      const isAdmin = res.locals.role === 'admin';
      const file = String(req.params.file);
      if (!options.store.hasAvailableMedia(file, isAdmin)) return res.status(404).end();
      const path = options.media.path(file);
      await stat(path);
      privateResponse(res);
      res.type(file.endsWith('.jpg') ? 'image/jpeg' : file.endsWith('.webp') ? 'image/webp' : 'image/png');
      res.send(await readFile(path));
    } catch {
      return res.status(404).end();
    }
  });

  app.get('/api/export', auth, (_req, res) => {
    const isAdmin = res.locals.role === 'admin';
    const categories = options.store.listCategories(isAdmin);
    const allowedCatIds = new Set(categories.map(c => c.id));
    const body = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      guild: options.store.getMeta('guild') ?? { id: 'unavailable', name: 'Unavailable' },
      categories: categories.map(({ id, name, position }) => ({ id, name, position })),
      strategies: options.store.listStrategies().filter((s: any) => allowedCatIds.has(s.categoryId)),
    };
    const checked = ExportSchema.safeParse(body);
    if (!checked.success) return res.status(503).json({ error: 'Export is not available' });
    res.json(checked.data);
  });

  // --- Admin Endpoints ---

  app.patch('/api/admin/categories/:id/visibility', auth, requireAdmin, async (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Request rejected' });
    const visibility = req.body?.visibility;
    if (visibility !== 'private' && visibility !== 'visible') {
      return res.status(400).json({ error: 'Visibility must be "private" or "visible"' });
    }
    const updated = options.store.setCategoryVisibility(String(req.params.id), visibility);
    if (!updated) return res.status(404).json({ error: 'Category not found' });

    let discordSynced = false;
    let discordError: string | undefined;
    if (options.discordAdmin && updated.discordCategoryId) {
      try {
        await options.discordAdmin.setCategoryVisibility(updated.discordCategoryId, visibility);
        discordSynced = true;
      } catch (err) {
        discordError = err instanceof Error ? err.message : 'Unable to update Discord category permissions';
      }
    }
    res.json({
      id: updated.id,
      visibility: updated.visibility,
      discordSynced,
      ...(discordError ? { discordError } : {}),
    });
  });

  app.put('/api/admin/strategies/:id/notes', auth, requireAdmin, async (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Request rejected' });
    const strategyId = String(req.params.id);
    const overview = typeof req.body?.overview === 'string' ? req.body.overview : undefined;
    const stepId = typeof req.body?.stepId === 'string' ? req.body.stepId : undefined;
    const stepMarkdown = typeof req.body?.stepMarkdown === 'string' ? req.body.stepMarkdown : undefined;

    if (overview === undefined && (stepId === undefined || stepMarkdown === undefined)) {
      return res.status(400).json({ error: 'Provide either overview or stepId + stepMarkdown' });
    }

    const result = options.store.updateStrategyNotes(strategyId, { overview, stepId, stepMarkdown });
    if (!result) return res.status(404).json({ error: 'Strategy or step not found' });

    let discordSynced = false;
    let discordError: string | undefined;
    if (options.discordAdmin && result.discordChannelId) {
      try {
        const markdown = result.target === 'overview' ? (overview ?? '').trim() : (stepMarkdown ?? '').trim();
        const stepIdx =
          result.target === 'step' && stepId
            ? result.strategy.steps.findIndex(s => s.id === stepId)
            : -1;
        const synced = await options.discordAdmin.updateNoteMessage({
          discordChannelId: result.discordChannelId,
          discordMessageId: result.discordMessageId,
          markdown,
          target: result.target,
          ...(stepIdx >= 0 ? { stepNumber: stepIdx + 1 } : {}),
        });
        if (synced.messageId !== result.discordMessageId) {
          if (result.target === 'overview') {
            options.store.setOverviewDiscordMessageId(strategyId, synced.messageId);
          } else if (stepId) {
            options.store.setStepDiscordMessageId(strategyId, stepId, synced.messageId);
          }
        }
        discordSynced = true;
      } catch (err) {
        discordError = err instanceof Error ? err.message : 'Unable to sync notes to Discord';
      }
    }

    res.json({
      strategy: result.strategy,
      discordSynced,
      ...(discordError ? { discordError } : {}),
    });
  });

  app.delete('/api/admin/categories/:id', auth, requireAdmin, async (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Request rejected' });
    const categoryId = String(req.params.id);
    const managed = options.store.getManagedCategory(categoryId);
    const discordCategoryId = managed?.discordCategoryId ?? (/^\d+$/.test(categoryId) ? categoryId : null);

    let discordDeleted = false;
    let discordError: string | undefined;
    if (options.discordAdmin && discordCategoryId) {
      try {
        await options.discordAdmin.deleteCategoryWithChannels(discordCategoryId);
        discordDeleted = true;
      } catch (err) {
        discordError = err instanceof Error ? err.message : 'Unable to delete category on Discord';
      }
    }

    const removed = options.store.deleteCategory(categoryId);
    if (!removed && !discordDeleted) {
      return res.status(404).json({ error: 'Category not found' });
    }
    res.json({
      deleted: true,
      id: categoryId,
      discordDeleted,
      ...(discordError ? { discordError } : {}),
    });
  });

  app.delete('/api/admin/strategies/:id', auth, requireAdmin, async (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Request rejected' });
    const strategyId = String(req.params.id);
    const managed = options.store.getManagedStrategy(strategyId);
    const discordChannelId = managed?.discordChannelId ?? (/^\d+$/.test(strategyId) ? strategyId : null);

    let discordDeleted = false;
    let discordError: string | undefined;
    if (options.discordAdmin && discordChannelId) {
      try {
        await options.discordAdmin.deleteChannel(discordChannelId);
        discordDeleted = true;
      } catch (err) {
        discordError = err instanceof Error ? err.message : 'Unable to delete channel on Discord';
      }
    }

    const removed = options.store.deleteStrategy(strategyId);
    if (!removed && !discordDeleted) {
      return res.status(404).json({ error: 'Strategy not found' });
    }
    res.json({
      deleted: true,
      id: strategyId,
      discordDeleted,
      ...(discordError ? { discordError } : {}),
    });
  });

  if (options.publicDir) {
    app.use(
      express.static(options.publicDir, {
        index: 'index.html',
        etag: true,
        setHeaders(res, filePath) {
          if (/[\\/](assets|agents)[\\/]/.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          } else {
            res.setHeader('Cache-Control', 'no-store');
          }
        },
      }),
    );
  }

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
    privateResponse(res);
    res.type('html').sendFile('index.html', { root: options.publicDir ?? 'public' });
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    void _next;
    const status = typeof (err as any)?.status === 'number' ? (err as any).status : 500;
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error(
      JSON.stringify({
        event: 'http_error',
        method: req.method,
        path: req.path,
        status,
        error: message,
      }),
    );
    if (res.headersSent) return;
    res.status(status).json({ error: status >= 500 ? message : message });
  });

  return app;
}

function hasContent(s: any) {
  return Boolean(s?.overview?.length || s?.steps?.length);
}
function cookie(req: Request, name: string) {
  const raw = req.headers.cookie ?? '';
  for (const part of raw.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return decodeURIComponent(value.join('='));
  }
  return null;
}
function privateResponse(res: Response) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
}
function sameOrigin(req: Request) {
  const origin = req.get('origin');
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.origin === `${req.protocol}://${req.get('host')}`;
  } catch {
    return false;
  }
}
