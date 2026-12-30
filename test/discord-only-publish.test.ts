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
  DiscordOnlyPublishService,
  IcarusPublishService,
  createIcarusPublishHandler,
  createIcarusSyncStatusHandler,
} from '../src/icarus/publish.js';

describe('Discord-only publishing for allowlisted Icarus users (e.g. blinky)', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
  });

  it('routes blinky to his guild as private Discord-only without touching Stratdeck playbook, and blocks unknown users', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'stratdeck-discord-only-'));
    dirs.push(dir);
    const store = new Store(join(dir, 'test.sqlite'));
    const media = new MediaStore(join(dir, 'media'), 10 * 1024 * 1024);
    const passwordFile = join(dir, 'password.json');
    await setPassword(passwordFile, 'team-pass');

    const png = (await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: 90, g: 50, b: 180, alpha: 1 } } }).png().toBuffer()).toString('base64');

    const guildCalls: Array<{ op: string; guildId?: string; name?: string; visibility?: string; overview?: string | null }> = [];
    const fakeDiscord: DiscordPublisher = {
      async ensureCategory(input) {
        guildCalls.push({ op: 'category', guildId: input.guildId, name: input.name, visibility: input.visibility });
        return input.existingDiscordCategoryId ?? '888001';
      },
      async setCategoryVisibility() {},
      async ensureLineupsChannel(input) {
        guildCalls.push({ op: 'lineups', guildId: input.guildId });
        return input.existingChannelId ?? '888099';
      },
      async ensureStrategyChannel(input) {
        guildCalls.push({ op: 'channel', guildId: input.guildId, name: input.channelName });
        return input.existingChannelId ?? '888101';
      },
      async readChannelOpeningNote() {
        return 'Blinky custom Discord note';
      },
      async syncStrategyChannelMessages(input) {
        guildCalls.push({ op: 'messages', guildId: input.guildId, overview: input.overviewMarkdown });
        return { overviewMessageId: '888201', stepMessageIds: { 'page-1': '888202' } };
      },
      async updateNoteMessage({ discordMessageId }) {
        return { messageId: discordMessageId ?? '888203' };
      },
      async deleteCategoryWithChannels() {},
      async deleteChannel(channelId, guildId) {
        guildCalls.push({ op: 'deleteChannel', guildId, name: channelId });
      },
      async categoryExists() {
        return true;
      },
    };

    const fakeFetch = (async (_url: string, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization ?? '';
      if (auth === 'Bearer jwt-blinky') {
        return new Response(JSON.stringify({ email: 'blinky@icarus.local', user_metadata: { user_name: 'blinky' } }), { status: 200 });
      }
      if (auth === 'Bearer jwt-random') {
        return new Response(JSON.stringify({ email: 'random@icarus.local', user_metadata: { user_name: 'random' } }), { status: 200 });
      }
      return new Response('unauthorized', { status: 401 });
    }) as typeof fetch;

    const userGuilds = new Map([['blinky', '777777777777777777']]);
    const stratdeckService = new IcarusPublishService(store, media, fakeDiscord);
    const discordOnlyService = new DiscordOnlyPublishService(store, fakeDiscord);

    const app = createApp({
      store,
      media,
      passwordFile,
      sessionSecret: 'test-session-secret-with-at-least-32-chars',
      discordAdmin: fakeDiscord,
      onIcarusPublish: createIcarusPublishHandler({
        publishToken: 'shared-token',
        service: stratdeckService,
        discordOnlyService,
        discordOnlyUserGuilds: userGuilds,
        fetchImpl: fakeFetch,
      }),
      onIcarusSyncStatus: createIcarusSyncStatusHandler({
        publishToken: 'shared-token',
        store,
        discord: fakeDiscord,
        discordOnlyUserGuilds: userGuilds,
        fetchImpl: fakeFetch,
      }),
    });

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // Unknown user gets enabled: false on sync-status and 403 on publish
      const randStatus = await fetch(`${base}/api/icarus/sync-status`, {
        headers: { Authorization: 'Bearer shared-token', 'X-Icarus-Auth': 'Bearer jwt-random' },
      }).then(r => r.json());
      expect(randStatus).toEqual({ enabled: false, mode: 'none', folders: {} });

      const randPub = await fetch(`${base}/api/icarus/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer shared-token',
          'X-Icarus-Auth': 'Bearer jwt-random',
        },
        body: JSON.stringify({ folderId: 'f1', folderName: 'Haven - Jett', strategies: [] }),
      });
      expect(randPub.status).toBe(403);

      // Blinky gets enabled: true, mode: discord-only
      const blinkyStatus1 = await fetch(`${base}/api/icarus/sync-status`, {
        headers: { Authorization: 'Bearer shared-token', 'X-Icarus-Auth': 'Bearer jwt-blinky' },
      }).then(r => r.json());
      expect(blinkyStatus1).toEqual({ enabled: true, mode: 'discord-only', folders: {} });

      // Blinky publishes a folder -> goes to blinky's guild as private, NEVER touches Stratdeck tables!
      const pubRes = await fetch(`${base}/api/icarus/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer shared-token',
          'X-Icarus-Auth': 'Bearer jwt-blinky',
        },
        body: JSON.stringify({
          folderId: 'blinky-folder-1',
          folderName: 'Haven - Jett Viper Sova Omen Killjoy',
          allStrategyIds: ['b-s1'],
          strategies: [
            {
              strategyId: 'b-s1',
              name: 'A Exec',
              side: 'attack',
              position: 0,
              revision: 2,
              pages: [{ pageId: 'page-1', name: 'Page 1', sortIndex: 0, imageBase64: png }],
            },
          ],
        }),
      });
      expect(pubRes.status).toBe(200);
      const pubBody = await pubRes.json();
      expect(pubBody.mode).toBe('discord-only');
      expect(pubBody.visibility).toBe('private');
      expect(pubBody.publishedCount).toBe(1);

      // Verified calls targeted blinky's guildId
      expect(guildCalls[0]).toEqual({
        op: 'category',
        guildId: '777777777777777777',
        name: 'Haven - Jett Viper Sova Omen Killjoy',
        visibility: 'private',
      });
      expect(guildCalls[1]).toEqual({ op: 'lineups', guildId: '777777777777777777' });
      expect(guildCalls[2]).toEqual({ op: 'channel', guildId: '777777777777777777', name: 'att-a-exec' });

      // Stratdeck playbook remains completely untouched!
      expect(store.listCategories(true)).toHaveLength(0);
      expect(store.listStrategies()).toHaveLength(0);

      // Blinky's sync-status now reports his synced folder + revision
      const blinkyStatus2 = await fetch(`${base}/api/icarus/sync-status`, {
        headers: { Authorization: 'Bearer shared-token', 'X-Icarus-Auth': 'Bearer jwt-blinky' },
      }).then(r => r.json());
      expect(blinkyStatus2.folders['blinky-folder-1'].strategies['b-s1'].revision).toBe(2);

      // Republishing updates the channel while preserving Blinky's Discord opening note
      const pubRes2 = await fetch(`${base}/api/icarus/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer shared-token',
          'X-Icarus-Auth': 'Bearer jwt-blinky',
        },
        body: JSON.stringify({
          folderId: 'blinky-folder-1',
          folderName: 'Haven - Jett Viper Sova Omen Killjoy',
          allStrategyIds: ['b-s1'],
          strategies: [
            {
              strategyId: 'b-s1',
              name: 'A Exec',
              side: 'attack',
              position: 0,
              revision: 3,
              pages: [{ pageId: 'page-1', name: 'Page 1', sortIndex: 0, imageBase64: png }],
            },
          ],
        }),
      });
      expect(pubRes2.status).toBe(200);
      expect(guildCalls.at(-1)).toEqual({
        op: 'messages',
        guildId: '777777777777777777',
        overview: 'Blinky custom Discord note',
      });
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      store.close();
    }
  });
});
