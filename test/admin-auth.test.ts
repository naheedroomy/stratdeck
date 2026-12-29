import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { Store } from '../src/storage/database.js';
import { MediaStore } from '../src/storage/media.js';
import { setPassword } from '../src/auth/password.js';
import { createApp } from '../src/server/app.js';

describe('admin auth, category visibility, and notes editing', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
  });

  async function setup() {
    const dir = await mkdtemp(join(tmpdir(), 'stratdeck-admin-'));
    dirs.push(dir);
    const store = new Store(join(dir, 'test.sqlite'));
    const media = new MediaStore(join(dir, 'media'), 10 * 1024 * 1024);
    const passwordFile = join(dir, 'password.json');
    const adminPasswordFile = join(dir, 'admin-password.json');
    await setPassword(passwordFile, 'team-secret');
    await setPassword(adminPasswordFile, 'admin-secret');

    store.upsertManagedCategory({
      id: 'cat-1',
      icarusFolderId: 'folder-1',
      name: 'Ascent - Jett, Sova, Omen, Kayo, Killjoy',
      position: 0,
      visibility: 'private',
      discordCategoryId: '999001',
      source: 'icarus',
    });

    store.publish({
      id: 'strat-1',
      categoryId: 'cat-1',
      position: 0,
      sourceName: 'att-a-default',
      title: 'A Default',
      tags: ['attack'],
      overview: [{ messageId: 'ov-1', markdown: 'Initial plan' }],
      steps: [
        {
          id: 'step-1',
          messageIds: ['msg-1'],
          notes: [],
          images: [],
        },
      ],
      sourceMessages: [],
      revision: 'a'.repeat(64),
      sourceUpdatedAt: new Date().toISOString(),
      syncStatus: 'current',
      publishedAt: new Date().toISOString(),
      warnings: [],
      available: true,
    });

    const visibilityCalls: Array<{ id: string; visibility: string }> = [];
    const noteCalls: Array<{ channelId: string; messageId: string | null; markdown: string }> = [];

    const app = createApp({
      store,
      media,
      passwordFile,
      adminPasswordFile,
      sessionSecret: 'test-session-secret-with-at-least-32-chars',
      discordAdmin: {
        async setCategoryVisibility(discordCategoryId, visibility) {
          visibilityCalls.push({ id: discordCategoryId, visibility });
        },
        async updateNoteMessage({ discordChannelId, discordMessageId, markdown }) {
          noteCalls.push({ channelId: discordChannelId, messageId: discordMessageId, markdown });
          return { messageId: discordMessageId ?? '777001' };
        },
        async deleteCategoryWithChannels() {},
        async deleteChannel() {},
      },
    });

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    return {
      store,
      base,
      visibilityCalls,
      noteCalls,
      close: () =>
        new Promise<void>((resolve) => {
          server.close(() => {
            store.close();
            resolve();
          });
        }),
    };
  }

  async function login(base: string, password: string, mode: 'viewer' | 'admin') {
    const res = await fetch(`${base}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, mode }),
    });
    const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
    return { status: res.status, cookie, body: await res.json() };
  }

  it('hides private categories from viewers, exposes them to admins, and syncs visibility + notes', async () => {
    const ctx = await setup();
    try {
      // Viewer cannot log in with admin password in viewer mode, and vice versa
      expect((await login(ctx.base, 'admin-secret', 'viewer')).status).toBe(401);
      expect((await login(ctx.base, 'team-secret', 'admin')).status).toBe(401);

      // Viewer login sees 0 categories (cat-1 is private) and gets 403 on admin endpoints
      const viewer = await login(ctx.base, 'team-secret', 'viewer');
      expect(viewer.status).toBe(200);
      expect(viewer.body.role).toBe('viewer');

      const viewerLib = await fetch(`${ctx.base}/api/library`, {
        headers: { Cookie: viewer.cookie },
      }).then(r => r.json());
      expect(viewerLib.categories).toHaveLength(0);
      expect(viewerLib.strategies).toHaveLength(0);

      const viewerStrat = await fetch(`${ctx.base}/api/strategies/strat-1`, {
        headers: { Cookie: viewer.cookie },
      });
      expect(viewerStrat.status).toBe(404);

      const forbidden = await fetch(`${ctx.base}/api/admin/categories/cat-1/visibility`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: viewer.cookie },
        body: JSON.stringify({ visibility: 'visible' }),
      });
      expect(forbidden.status).toBe(403);

      // Admin login sees private category
      const admin = await login(ctx.base, 'admin-secret', 'admin');
      expect(admin.status).toBe(200);
      expect(admin.body.role).toBe('admin');

      const adminLib = await fetch(`${ctx.base}/api/library`, {
        headers: { Cookie: admin.cookie },
      }).then(r => r.json());
      expect(adminLib.categories).toHaveLength(1);
      expect(adminLib.categories[0].visibility).toBe('private');

      // Admin toggles visibility -> visible (syncs to Discord)
      const toggleRes = await fetch(`${ctx.base}/api/admin/categories/cat-1/visibility`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({ visibility: 'visible' }),
      });
      expect(toggleRes.status).toBe(200);
      expect(ctx.visibilityCalls).toEqual([{ id: '999001', visibility: 'visible' }]);

      // Viewer now sees category & strategy
      const viewerLibAfter = await fetch(`${ctx.base}/api/library`, {
        headers: { Cookie: viewer.cookie },
      }).then(r => r.json());
      expect(viewerLibAfter.categories).toHaveLength(1);
      expect(viewerLibAfter.strategies).toHaveLength(1);

      // Admin edits opening notes and step notes
      const noteRes = await fetch(`${ctx.base}/api/admin/strategies/strat-1/notes`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({ overview: 'Updated opening call' }),
      });
      expect(noteRes.status).toBe(200);
      const noteBody = await noteRes.json();
      expect(noteBody.strategy.overview[0].markdown).toBe('Updated opening call');

      const stepRes = await fetch(`${ctx.base}/api/admin/strategies/strat-1/notes`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({ stepId: 'step-1', stepMarkdown: 'Smoke heaven first' }),
      });
      expect(stepRes.status).toBe(200);
      const stepBody = await stepRes.json();
      expect(stepBody.strategy.steps[0].notes[0].markdown).toBe('Smoke heaven first');
    } finally {
      await ctx.close();
    }
  });
});
