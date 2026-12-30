import 'dotenv/config';
import { existsSync } from 'node:fs';
import { ChannelType, type Client } from 'discord.js';
import { resolve } from 'node:path';
import { loadConfig } from './core/config.js';
import { Store } from './storage/database.js';
import { MediaStore } from './storage/media.js';
import { createApp } from './server/app.js';
import { DiscordClient } from './discord/client.js';
import { DiscordWriter } from './discord/writer.js';
import { SyncWorker } from './discord/sync.js';
import {
  DiscordOnlyPublishService,
  IcarusPublishService,
  createIcarusPublishHandler,
  createIcarusSyncStatusHandler,
} from './icarus/publish.js';

const config = loadConfig();
if (process.env.NODE_ENV !== 'production' && !['127.0.0.1', '::1', 'localhost'].includes(config.HOST)) {
  throw new Error('Non-loopback binding requires NODE_ENV=production and HTTPS termination.');
}

const store = new Store(config.DATABASE_PATH);
store.revokeOutOfScope(config.includedCategoryIds, config.excludedChannelIds);
const media = new MediaStore(config.MEDIA_DIR, config.MAX_MEDIA_BYTES);
const discord = new DiscordClient(config.DISCORD_GUILD_ID);
const discordWriter = new DiscordWriter(discord);
const worker = new SyncWorker(
  discord,
  store,
  media,
  config,
  (event, data) => console.info(JSON.stringify({ event, ...data })),
  config.PUBLISH_DEBOUNCE_SECONDS * 1000,
);

const publishService = new IcarusPublishService(store, media, discordWriter, (lineupsChannelId) => {
  worker.enqueue(lineupsChannelId);
});
const discordOnlyPublishService = new DiscordOnlyPublishService(store, discordWriter);

const app = createApp({
  store,
  media,
  passwordFile: process.env.PASSWORD_FILE ?? './data/password.json',
  adminPasswordFile: process.env.ADMIN_PASSWORD_FILE ?? './data/admin-password.json',
  sessionSecret: config.SESSION_SECRET,
  secureCookies: process.env.NODE_ENV === 'production',
  publicDir: existsSync(resolve('site-dist/index.html')) ? 'site-dist' : 'public',
  discordAdmin: discordWriter,
  onIcarusPublish: createIcarusPublishHandler({
    publishToken: config.ICARUS_PUBLISH_TOKEN,
    service: publishService,
    discordOnlyService: discordOnlyPublishService,
    gotrueUrl: config.ICARUS_GOTRUE_URL,
    discordOnlyUserGuilds: config.discordOnlyUserGuilds,
  }),
  onIcarusSyncStatus: createIcarusSyncStatusHandler({
    publishToken: config.ICARUS_PUBLISH_TOKEN,
    store,
    discord: discordWriter,
    gotrueUrl: config.ICARUS_GOTRUE_URL,
    discordOnlyUserGuilds: config.discordOnlyUserGuilds,
  }),
});

const server = app.listen(config.PORT, config.HOST, () =>
  console.info(JSON.stringify({ event: 'web_listening', host: config.HOST, port: config.PORT })),
);

let reconcileEventTimer: NodeJS.Timeout | undefined;
function bindDiscordEvents(client: Client) {
  client.on('messageCreate', m => worker.enqueue(m.channelId));
  client.on('messageUpdate', (_old, m) => worker.enqueue(m.channelId));
  client.on('messageDelete', m => worker.enqueue(m.channelId));
  client.on('messageDeleteBulk', messages => {
    for (const id of new Set(messages.map(m => m.channelId))) worker.enqueue(id);
  });
  const onChannelChange = (channel: { guildId?: string; type: ChannelType; id: string }) => {
    if (channel.guildId !== config.DISCORD_GUILD_ID) return;
    if (channel.type === ChannelType.GuildText) worker.enqueue(channel.id);
    clearTimeout(reconcileEventTimer);
    reconcileEventTimer = setTimeout(() => void reconcile(), 500);
  };
  client.on('channelCreate', onChannelChange);
  client.on('channelUpdate', (_old, channel) => onChannelChange(channel));
  client.on('channelDelete', onChannelChange);
  client.on('guildUpdate', guild => {
    if (guild.id === config.DISCORD_GUILD_ID) void reconcile();
  });
  client.on('shardDisconnect', () => console.warn(JSON.stringify({ event: 'discord_disconnected' })));
  client.on('shardResume', () => void reconcile());
}

let closed = false;
let connectionAttempts = 0;
let loginRetry: NodeJS.Timeout | undefined;
let timer: NodeJS.Timeout | undefined;
let reconciliation: NodeJS.Timeout | undefined;
const redact = (error: Error) =>
  error.message
    .replaceAll(config.DISCORD_BOT_TOKEN, '[redacted]')
    .replaceAll(config.SESSION_SECRET, '[redacted]')
    .replaceAll(config.ICARUS_PUBLISH_TOKEN || '__never__', '[redacted]');
const reconcile = () =>
  worker.reconcile().catch(error => console.error(JSON.stringify({ event: 'reconcile_failed', error: redact(error) })));
const runDue = () =>
  worker.runDue().catch(error => console.error(JSON.stringify({ event: 'sync_failed', error: redact(error) })));

async function startSync() {
  if (closed) return;
  try {
    await discord.start(config.DISCORD_BOT_TOKEN, bindDiscordEvents);
  } catch (error) {
    if (closed) return;
    const delay = 1000 * 2 ** Math.min(++connectionAttempts, 8);
    console.error(JSON.stringify({ event: 'discord_start_failed', retryInMs: delay, error: redact(error as Error) }));
    loginRetry = setTimeout(() => void startSync(), delay);
    loginRetry.unref();
    return;
  }
  if (closed) return;
  console.info(JSON.stringify({ event: 'discord_connected' }));
  // Reconciliation errors must never trigger another gateway login.
  await reconcile();
  if (closed) return;
  void runDue();
  timer = setInterval(() => void runDue(), 1000);
  reconciliation = setInterval(() => void reconcile(), config.RECONCILE_INTERVAL_SECONDS * 1000);
}

if (
  config.includedCategoryIds.size > 0 ||
  store.listManagedCategories().length > 0 ||
  Boolean(config.ICARUS_PUBLISH_TOKEN)
) {
  void startSync();
}

async function shutdown() {
  if (closed) return;
  closed = true;
  clearTimeout(loginRetry);
  clearTimeout(reconcileEventTimer);
  clearInterval(timer);
  clearInterval(reconciliation);
  server.close();
  await discord.destroy();
  store.close();
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
