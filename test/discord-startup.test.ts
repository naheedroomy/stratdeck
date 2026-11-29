import {afterEach,expect,it,vi} from 'vitest';
import type {Store} from '../src/storage/database.js';

const fixture = vi.hoisted(() => ({
  store: undefined as Store | undefined,
  login: vi.fn(),
  guild: vi.fn(),
  categories: vi.fn(),
  channels: vi.fn(),
  history: vi.fn(),
}));

vi.mock('../src/core/config.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/core/config.js')>(),
  loadConfig: () => ({
    HOST: '127.0.0.1', PORT: 0, DATABASE_PATH: ':memory:', MEDIA_DIR: '.', MAX_MEDIA_BYTES: 1024,
    DISCORD_GUILD_ID: '1', DISCORD_BOT_TOKEN: 'fixture-token', SESSION_SECRET: 'fixture-secret',
    includedCategoryIds: new Set(['2','4']), excludedChannelIds: new Set<string>(),
    PUBLISH_DEBOUNCE_SECONDS: 0, RECONCILE_INTERVAL_SECONDS: 10,
  }),
}));
vi.mock('../src/discord/client.js', () => ({
  DiscordClient: class {
    destroy = vi.fn();
    start = fixture.login;
    guild = fixture.guild;
    categories = fixture.categories;
    channels = fixture.channels;
    history = fixture.history;
  },
}));
vi.mock('../src/server/app.js', () => ({
  createApp: ({store}: {store: Store}) => {
    fixture.store = store;
    return {listen: () => ({close: vi.fn()})};
  },
}));

afterEach(() => {
  fixture.store?.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('retries failed login without reconnecting on sync errors or missing category access', async () => {
  vi.useFakeTimers();
  // Remove only this server instance's listeners when done.
  const signals = ['SIGINT','SIGTERM'] as const;
  const original = signals.map(signal => new Set(process.listeners(signal)));
  const login = fixture.login.mockResolvedValue(undefined).mockRejectedValueOnce(new Error('temporary login failure'));
  fixture.guild.mockResolvedValue({id:'1',name:'Fixture Guild'});
  const openCategory = {id:'2',name:'Readable',position:0};
  const restoredCategory = {id:'4',name:'Restored',position:1};
  let canView = false;
  fixture.categories
    .mockRejectedValueOnce(new Error('temporary Discord API failure'))
    .mockImplementation(async () => canView ? [openCategory,restoredCategory] : [openCategory]);
  fixture.channels.mockImplementation(async () => [
    {id:'3',categoryId:'2',name:'strategy-one',position:0},
    ...(canView ? [{id:'5',categoryId:'4',name:'strategy-two',position:0}] : []),
  ]);
  fixture.history.mockResolvedValue([]);

  try {
    await import('../src/server.js');
    await vi.advanceTimersByTimeAsync(9_000);
    expect(login).toHaveBeenCalledTimes(2);
    expect(fixture.store?.getMeta('categories')).toBeNull();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(login).toHaveBeenCalledTimes(2);
    expect(fixture.store?.getMeta('categories')).toEqual([openCategory]);
    expect(fixture.store?.listStrategies().map(strategy => strategy.id)).toEqual(['3']);

    canView = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(login).toHaveBeenCalledTimes(2);
    expect(fixture.store?.getMeta('categories')).toEqual([openCategory,restoredCategory]);
    expect(fixture.store?.listStrategies().map(strategy => strategy.id)).toEqual(['3','5']);
  } finally {
    signals.forEach((signal,index) => {
      for (const listener of process.listeners(signal)) {
        if (!original[index]?.has(listener)) process.off(signal,listener);
      }
    });
  }
});
