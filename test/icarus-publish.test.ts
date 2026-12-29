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
  createIcarusSyncStatusHandler,
  formatDiscordChannelName,
} from '../src/icarus/publish.js';

describe('Icarus incremental folder sync & Discord mirroring', () => {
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

  it('tracks synced folders/revisions, updates only changed strategies while preserving notes, and deletes removed ones', async () => {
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

    const createdCategories: string[] = [];
    const createdChannels: string[] = [];
    const deletedChannels: string[] = [];
    const syncedMessages: Array<{ channelId: string; overview: string | null; stepNotes: string[] }> = [];

    const fakeDiscord: DiscordPublisher = {
      async ensureCategory(input) {
        if (input.existingDiscordCategoryId) return input.existingDiscordCategoryId;
        const id = String(100001 + createdCategories.length);
        createdCategories.push(id);
        return id;
      },
      async setCategoryVisibility() {},
      async ensureLineupsChannel(input) {
        return input.existingChannelId ?? '100099';
      },
      async ensureStrategyChannel(input) {
        if (input.existingChannelId) return input.existingChannelId;
        createdChannels.push(input.channelName);
        return String(200000 + createdChannels.length);
      },
      async syncStrategyChannelMessages(input) {
        syncedMessages.push({
          channelId: input.discordChannelId,
          overview: input.overviewMarkdown,
          stepNotes: input.steps.map(s => s.markdown),
        });
        const stepMessageIds: Record<string, string> = {};
        input.steps.forEach((s, i) => {
          stepMessageIds[s.stepKey] = String(300000 + i);
        });
        return { overviewMessageId: '299999', stepMessageIds };
      },
      async updateNoteMessage({ discordMessageId }) {
        return { messageId: discordMessageId ?? '399999' };
      },
      async deleteCategoryWithChannels() {},
      async deleteChannel(channelId) {
        deletedChannels.push(channelId);
      },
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
      onIcarusSyncStatus: createIcarusSyncStatusHandler({
        publishToken: 'xeno-secret-token',
        store,
      }),
    });

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // Initial publish
      const pub1 = await fetch(`${base}/api/icarus/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer xeno-secret-token',
        },
        body: JSON.stringify({
          folderId: 'folder-ascent-1',
          folderName: 'Ascent - Jett, Kayo, Killjoy, Omen, Sova',
          allStrategyIds: ['icarus-s1', 'icarus-s2'],
          strategies: [
            {
              strategyId: 'icarus-s1',
              name: 'A Default',
              side: 'attack',
              position: 0,
              revision: 5,
              pages: [{ pageId: 'page-1', name: 'Setup', sortIndex: 0, imageBase64: png1 }],
            },
            {
              strategyId: 'icarus-s2',
              name: 'B Retake',
              side: 'defense',
              position: 1,
              revision: 3,
              pages: [{ pageId: 'page-2', name: 'Flood', sortIndex: 0, imageBase64: png2 }],
            },
          ],
        }),
      }).then(r => r.json());

      expect(pub1.publishedCount).toBe(2);
      expect(createdCategories).toHaveLength(1);
      expect(createdChannels).toEqual(['att-a-default', 'def-b-retake']);

      // Sync status reports the folder + strategy revisions
      const status = await fetch(`${base}/api/icarus/sync-status`, {
        headers: { Authorization: 'Bearer xeno-secret-token' },
      }).then(r => r.json());
      expect(status.folders['folder-ascent-1'].strategies['icarus-s1'].revision).toBe(5);
      expect(status.folders['folder-ascent-1'].strategies['icarus-s2'].revision).toBe(3);

      // Admin edits notes on strat 1
      const s1Id = store.getManagedStrategyByIcarusId('icarus-s1')!.id;
      const s2Id = store.getManagedStrategyByIcarusId('icarus-s2')!.id;
      store.updateStrategyNotes(s1Id, { overview: 'Play slow for info' });
      store.updateStrategyNotes(s1Id, { stepId: 'page-1', stepMarkdown: 'Flash tree first' });

      const syncCountBefore = syncedMessages.length;

      // Delta sync: ONLY s1 changed (revision 6), s2 was removed from folder!
      const pub2 = await fetch(`${base}/api/icarus/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer xeno-secret-token',
        },
        body: JSON.stringify({
          folderId: 'folder-ascent-1',
          folderName: 'Ascent - Jett, Kayo, Killjoy, Omen, Sova',
          allStrategyIds: ['icarus-s1'],
          strategies: [
            {
              strategyId: 'icarus-s1',
              name: 'A Default',
              side: 'attack',
              position: 0,
              revision: 6,
              pages: [{ pageId: 'page-1', name: 'Setup v2', sortIndex: 0, imageBase64: png2 }],
            },
          ],
        }),
      }).then(r => r.json());

      expect(pub2.publishedCount).toBe(1);
      expect(pub2.removedCount).toBe(1);
      expect(createdCategories).toHaveLength(1); // Reused existing category
      expect(deletedChannels).toEqual([s2Id]); // Deleted removed strat on Discord
      expect(syncedMessages.length).toBe(syncCountBefore + 1); // Only touched s1!

      // Preserved both opening notes and step notes on s1
      const reloaded = store.getStrategy(s1Id);
      expect(reloaded?.overview[0]?.markdown).toBe('Play slow for info');
      expect(reloaded?.steps[0]?.notes[0]?.markdown).toBe('Flash tree first');
      const lastMsg = syncedMessages.at(-1)!;
      expect(lastMsg.overview).toBe('Play slow for info');
      expect(lastMsg.stepNotes).toEqual(['Flash tree first']);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      store.close();
    }
  });
});
