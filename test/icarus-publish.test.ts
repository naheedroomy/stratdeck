import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { Store } from '../src/storage/database.js';
import { MediaStore } from '../src/storage/media.js';
import { setPassword } from '../src/auth/password.js';
import { createApp } from '../src/server/app.js';
import type { DiscordPublisher } from '../src/discord/writer.js';
import {
  IcarusPublishService,
  createIcarusPublishHandler,
  formatDiscordChannelName,
} from '../src/icarus/publish.js';

describe('Icarus folder publish & Discord mirroring', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
  });

  it('formats Discord channel names with att- and def- prefixes', () => {
    expect(formatDiscordChannelName('attack', 'A Default')).toBe('att-a-default');
    expect(formatDiscordChannelName('defense', 'B Retake (Fast)')).toBe('def-b-retake-fast');
    expect(formatDiscordChannelName('attack', 'Attack - Mid Split')).toBe('att-mid-split');
    expect(formatDiscordChannelName('defense', 'def_a_hold')).toBe('def-a-hold');
  });

  it('publishes each Icarus folder as a fresh private copy with att-/def-/lineups channels', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'stratdeck-icarus-'));
    dirs.push(dir);
    const store = new Store(join(dir, 'test.sqlite'));
    const media = new MediaStore(join(dir, 'media'), 10 * 1024 * 1024);
    const passwordFile = join(dir, 'password.json');
    const adminPasswordFile = join(dir, 'admin-password.json');
    await setPassword(passwordFile, 'team-pass');
    await setPassword(adminPasswordFile, 'admin-pass');

    const png1 = (await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: 20, g: 80, b: 140, alpha: 1 } } }).png().toBuffer()).toString('base64');
    const png2 = (await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: 160, g: 40, b: 40, alpha: 1 } } }).png().toBuffer()).toString('base64');

    const createdCategories: Array<{ id: string; name: string; visibility: string }> = [];
    const createdChannels: string[] = [];
    let lineupsCreated = 0;

    const fakeDiscord: DiscordPublisher = {
      async ensureCategory(input) {
        const id = String(100001 + createdCategories.length);
        createdCategories.push({ id, name: input.name, visibility: input.visibility });
        return id;
      },
      async setCategoryVisibility() {},
      async ensureLineupsChannel() {
        lineupsCreated++;
        return String(100090 + lineupsCreated);
      },
      async ensureStrategyChannel(input) {
        createdChannels.push(input.channelName);
        return String(200000 + createdChannels.length);
      },
      async syncStrategyChannelMessages(input) {
        const stepMessageIds: Record<string, string> = {};
        input.steps.forEach((s, i) => {
          stepMessageIds[s.stepKey] = String(300000 + i);
        });
        return {
          overviewMessageId: '299999',
          stepMessageIds,
        };
      },
      async updateNoteMessage({ discordMessageId }) {
        return { messageId: discordMessageId ?? '399999' };
      },
      async deleteCategoryWithChannels() {},
      async deleteChannel() {},
    };

    const service = new IcarusPublishService(store, media, fakeDiscord);
    const app = createApp({
      store,
      media,
      passwordFile,
      adminPasswordFile,
      sessionSecret: 'test-session-secret-with-at-least-32-chars',
      discordAdmin: fakeDiscord,
      onIcarusPublish: createIcarusPublishHandler({
        publishToken: 'xeno-secret-token',
        service,
      }),
    });

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // Rejects unauthorized publish
      const unauth = await fetch(`${base}/api/icarus/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderId: 'f1', folderName: 'Ascent', strategies: [] }),
      });
      expect(unauth.status).toBe(401);

      const payload = {
        folderId: 'folder-ascent-1',
        folderName: 'Ascent - Jett, Kayo, Killjoy, Omen, Sova',
        strategies: [
          {
            strategyId: 'icarus-s1',
            name: 'A Default',
            side: 'attack' as const,
            position: 0,
            pages: [{ pageId: 'page-1', name: 'Setup', sortIndex: 0, imageBase64: png1 }],
          },
          {
            strategyId: 'icarus-s2',
            name: 'B Retake',
            side: 'defense' as const,
            position: 0,
            pages: [{ pageId: 'page-2', name: 'Flood', sortIndex: 0, imageBase64: png2 }],
          },
        ],
      };

      const pub1 = await fetch(`${base}/api/icarus/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer xeno-secret-token',
        },
        body: JSON.stringify(payload),
      }).then(r => r.json());
      expect(pub1.visibility).toBe('private');
      expect(pub1.publishedCount).toBe(2);
      expect(createdChannels).toEqual(['att-a-default', 'def-b-retake']);
      expect(lineupsCreated).toBe(1);

      // Publishing the same Icarus folder again creates a brand new independent copy
      const pub2 = await fetch(`${base}/api/icarus/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer xeno-secret-token',
        },
        body: JSON.stringify(payload),
      }).then(r => r.json());
      expect(pub2.categoryId).not.toBe(pub1.categoryId);
      expect(createdCategories).toHaveLength(2);
      expect(lineupsCreated).toBe(2);
      expect(store.listCategories(true)).toHaveLength(2);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      store.close();
    }
  });
});
