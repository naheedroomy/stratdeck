import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {isVisibleChannel} from '../core/config.js';
import {displayTitle,deriveTags} from '../core/projection.js';
import type {Category,CategoryVisibility,Strategy} from '../core/types.js';

function parseStored(value:string):any{
  try{return JSON.parse(value);}catch(error){throw new Error('Stored playbook record is invalid JSON',{cause:error});}
}

export interface ManagedCategoryRecord {
  id: string;
  icarusFolderId: string | null;
  name: string;
  position: number;
  visibility: CategoryVisibility;
  discordCategoryId: string | null;
  discordLineupsChannelId: string | null;
  source: 'icarus' | 'discord';
  updatedAt: string;
}

export interface ManagedStrategyRecord {
  id: string;
  categoryId: string;
  icarusStrategyId: string | null;
  icarusRevision: number | null;
  icarusName: string | null;
  side: 'attack' | 'defense';
  discordChannelId: string | null;
  overviewMarkdown: string | null;
  overviewDiscordMessageId: string | null;
  updatedAt: string;
}

export interface ManagedStepNoteRecord {
  strategyId: string;
  stepKey: string;
  markdown: string;
  discordMessageId: string | null;
  updatedAt: string;
}

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS strategies(id TEXT PRIMARY KEY, category_id TEXT NOT NULL, json TEXT NOT NULL, available INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS queue(channel_id TEXT PRIMARY KEY, queued_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0, error TEXT, generation INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, password_version INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'viewer');
CREATE TABLE IF NOT EXISTS attachment_media(attachment_id TEXT PRIMARY KEY,file TEXT NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attempts(ip TEXT PRIMARY KEY,count INTEGER NOT NULL,window_start INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS strategy_media(strategy_id TEXT NOT NULL,file TEXT NOT NULL,PRIMARY KEY(strategy_id,file));
CREATE INDEX IF NOT EXISTS idx_strategy_media_file ON strategy_media(file);
CREATE TABLE IF NOT EXISTS managed_categories(
  id TEXT PRIMARY KEY,
  icarus_folder_id TEXT UNIQUE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  visibility TEXT NOT NULL DEFAULT 'private',
  discord_category_id TEXT,
  discord_lineups_channel_id TEXT,
  source TEXT NOT NULL DEFAULT 'icarus',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS managed_strategies(
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL,
  icarus_strategy_id TEXT UNIQUE,
  side TEXT NOT NULL,
  discord_channel_id TEXT,
  overview_markdown TEXT,
  overview_discord_message_id TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS managed_step_notes(
  strategy_id TEXT NOT NULL,
  step_key TEXT NOT NULL,
  markdown TEXT NOT NULL,
  discord_message_id TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(strategy_id, step_key)
);
CREATE TABLE IF NOT EXISTS discord_only_folders(
  owner_username TEXT NOT NULL,
  icarus_folder_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  folder_name TEXT NOT NULL,
  discord_category_id TEXT,
  discord_lineups_channel_id TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(owner_username, icarus_folder_id)
);
CREATE TABLE IF NOT EXISTS discord_only_strategies(
  owner_username TEXT NOT NULL,
  icarus_strategy_id TEXT NOT NULL,
  icarus_folder_id TEXT NOT NULL,
  side TEXT NOT NULL,
  discord_channel_id TEXT,
  icarus_revision INTEGER,
  icarus_name TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(owner_username, icarus_strategy_id)
);`);
    this.ensureSessionRoleColumn();
    this.ensureManagedStrategyColumns();
    this.backfillStrategyMedia();
  }

  private ensureSessionRoleColumn() {
    const cols = this.db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[];
    if (!cols.some(c => c.name === 'role')) {
      this.db.exec("ALTER TABLE sessions ADD COLUMN role TEXT NOT NULL DEFAULT 'viewer'");
    }
  }

  private ensureManagedStrategyColumns() {
    const cols = this.db.prepare('PRAGMA table_info(managed_strategies)').all() as { name: string }[];
    if (!cols.some(c => c.name === 'icarus_revision')) {
      this.db.exec('ALTER TABLE managed_strategies ADD COLUMN icarus_revision INTEGER');
    }
    if (!cols.some(c => c.name === 'icarus_name')) {
      this.db.exec('ALTER TABLE managed_strategies ADD COLUMN icarus_name TEXT');
    }
  }

  private backfillStrategyMedia() {
    const hasAny = this.db.prepare('SELECT 1 FROM strategy_media LIMIT 1').get();
    if (hasAny) return;
    const rows = this.db.prepare('SELECT id,json FROM strategies WHERE available=1').all() as { id: string; json: string }[];
    for (const row of rows) {
      const strategy = parseStored(row.json);
      this.syncStrategyMedia(row.id, strategy);
    }
  }

  private syncStrategyMedia(id: string, strategy: any) {
    this.db.prepare('DELETE FROM strategy_media WHERE strategy_id=?').run(id);
    if (!isVisibleChannel(strategy?.sourceName ?? '')) return;
    const insert = this.db.prepare('INSERT OR IGNORE INTO strategy_media(strategy_id,file) VALUES(?,?)');
    for (const step of strategy?.steps ?? []) {
      for (const image of step?.images ?? []) {
        if (typeof image?.file === 'string' && image.file.startsWith('images/')) {
          insert.run(id, image.file.slice('images/'.length));
        }
      }
    }
  }

  hasAvailableMedia(file: string, includePrivate = true): boolean {
    if (includePrivate) {
      return Boolean(
        this.db.prepare(
          'SELECT 1 FROM strategy_media sm JOIN strategies s ON s.id=sm.strategy_id WHERE sm.file=? AND s.available=1 LIMIT 1',
        ).get(file),
      );
    }
    return Boolean(
      this.db.prepare(
        `SELECT 1 FROM strategy_media sm
         JOIN strategies s ON s.id=sm.strategy_id
         LEFT JOIN managed_categories mc ON mc.id=s.category_id
         WHERE sm.file=? AND s.available=1 AND (mc.visibility IS NULL OR mc.visibility='visible')
         LIMIT 1`,
      ).get(file),
    );
  }

  mediaFor(id: string) {
    const media = this.db.prepare('SELECT file,width,height FROM attachment_media WHERE attachment_id=?').get(id) as { file: string; width: number; height: number } | undefined;
    return media ? { ...media, hash: media.file.slice(0, 64) } : undefined;
  }

  rememberMedia(id: string, value: { file: string; width: number; height: number }) {
    this.db.prepare('INSERT INTO attachment_media(attachment_id,file,width,height) VALUES(?,?,?,?) ON CONFLICT(attachment_id) DO UPDATE SET file=excluded.file,width=excluded.width,height=excluded.height').run(id, value.file, value.width, value.height);
  }

  setMeta(key: string, value: unknown) {
    this.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
  }

  getMeta<T>(key: string): T | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as { value: string } | undefined;
    return row ? (parseStored(row.value) as T) : null;
  }

  // --- Managed Categories & Visibility ---

  getManagedCategory(id: string): ManagedCategoryRecord | null {
    const row = this.db.prepare('SELECT * FROM managed_categories WHERE id=?').get(id) as any;
    return row ? mapManagedCategory(row) : null;
  }

  getManagedCategoryByIcarusFolder(folderId: string): ManagedCategoryRecord | null {
    const row = this.db.prepare('SELECT * FROM managed_categories WHERE icarus_folder_id=?').get(folderId) as any;
    return row ? mapManagedCategory(row) : null;
  }

  listManagedCategories(): ManagedCategoryRecord[] {
    const rows = this.db.prepare('SELECT * FROM managed_categories ORDER BY position, id').all() as any[];
    return rows.map(mapManagedCategory);
  }

  upsertManagedCategory(input: {
    id: string;
    icarusFolderId?: string | null;
    name: string;
    position: number;
    visibility: CategoryVisibility;
    discordCategoryId?: string | null;
    discordLineupsChannelId?: string | null;
    source: 'icarus' | 'discord';
  }): ManagedCategoryRecord {
    const now = new Date().toISOString();
    this.db.prepare(
      `INSERT INTO managed_categories(id, icarus_folder_id, name, position, visibility, discord_category_id, discord_lineups_channel_id, source, updated_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         icarus_folder_id=COALESCE(excluded.icarus_folder_id, managed_categories.icarus_folder_id),
         name=excluded.name,
         position=excluded.position,
         visibility=excluded.visibility,
         discord_category_id=COALESCE(excluded.discord_category_id, managed_categories.discord_category_id),
         discord_lineups_channel_id=COALESCE(excluded.discord_lineups_channel_id, managed_categories.discord_lineups_channel_id),
         source=excluded.source,
         updated_at=excluded.updated_at`,
    ).run(
      input.id,
      input.icarusFolderId ?? null,
      input.name,
      input.position,
      input.visibility,
      input.discordCategoryId ?? null,
      input.discordLineupsChannelId ?? null,
      input.source,
      now,
    );
    return this.getManagedCategory(input.id)!;
  }

  isCategoryVisible(categoryId: string): boolean {
    const row = this.db.prepare('SELECT visibility FROM managed_categories WHERE id=?').get(categoryId) as { visibility: string } | undefined;
    return !row || row.visibility === 'visible';
  }

  setCategoryVisibility(categoryId: string, visibility: CategoryVisibility): ManagedCategoryRecord | null {
    const existing = this.getManagedCategory(categoryId);
    if (existing) {
      this.db.prepare('UPDATE managed_categories SET visibility=?, updated_at=? WHERE id=?').run(
        visibility,
        new Date().toISOString(),
        categoryId,
      );
      return this.getManagedCategory(categoryId);
    }
    const metaCategories = this.getMeta<Category[]>('categories') ?? [];
    const found = metaCategories.find(c => c.id === categoryId);
    if (!found) return null;
    return this.upsertManagedCategory({
      id: found.id,
      name: found.name,
      position: found.position,
      visibility,
      discordCategoryId: /^\d+$/.test(found.id) ? found.id : null,
      source: 'discord',
    });
  }

  listCategories(includePrivate = true): Category[] {
    const metaCategories = this.getMeta<Category[]>('categories') ?? [];
    const managed = this.listManagedCategories();
    const managedById = new Map(managed.map(m => [m.id, m]));
    const byId = new Map<string, Category>();

    for (const c of metaCategories) {
      const m = managedById.get(c.id);
      byId.set(c.id, {
        id: c.id,
        name: m?.name ?? c.name,
        position: m?.position ?? c.position,
        visibility: m?.visibility ?? 'visible',
        source: m?.source ?? 'discord',
        discordCategoryId: m?.discordCategoryId ?? (/^\d+$/.test(c.id) ? c.id : null),
      });
    }
    for (const m of managed) {
      if (!byId.has(m.id)) {
        byId.set(m.id, {
          id: m.id,
          name: m.name,
          position: m.position,
          visibility: m.visibility,
          source: m.source,
          discordCategoryId: m.discordCategoryId,
        });
      }
    }

    const all = [...byId.values()].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    return includePrivate ? all : all.filter(c => c.visibility !== 'private');
  }

  managedDiscordCategoryIds(): Set<string> {
    const rows = this.db.prepare('SELECT discord_category_id FROM managed_categories WHERE discord_category_id IS NOT NULL').all() as { discord_category_id: string }[];
    return new Set(rows.map(r => r.discord_category_id));
  }

  managedLineupsChannelIds(): Map<string, string> {
    // Maps discord_lineups_channel_id -> category_id
    const rows = this.db.prepare('SELECT id, discord_lineups_channel_id FROM managed_categories WHERE discord_lineups_channel_id IS NOT NULL').all() as { id: string; discord_lineups_channel_id: string }[];
    return new Map(rows.map(r => [r.discord_lineups_channel_id, r.id]));
  }

  // --- Managed Strategies & Persistent Notes ---

  getManagedStrategy(id: string): ManagedStrategyRecord | null {
    const row = this.db.prepare('SELECT * FROM managed_strategies WHERE id=?').get(id) as any;
    return row ? mapManagedStrategy(row) : null;
  }

  getManagedStrategyByIcarusId(icarusStrategyId: string): ManagedStrategyRecord | null {
    const row = this.db.prepare('SELECT * FROM managed_strategies WHERE icarus_strategy_id=?').get(icarusStrategyId) as any;
    return row ? mapManagedStrategy(row) : null;
  }

  listManagedStrategiesForCategory(categoryId: string): ManagedStrategyRecord[] {
    const rows = this.db.prepare('SELECT * FROM managed_strategies WHERE category_id=?').all(categoryId) as any[];
    return rows.map(mapManagedStrategy);
  }

  upsertManagedStrategy(input: {
    id: string;
    categoryId: string;
    icarusStrategyId?: string | null;
    icarusRevision?: number | null;
    icarusName?: string | null;
    side: 'attack' | 'defense';
    discordChannelId?: string | null;
    overviewMarkdown?: string | null;
    overviewDiscordMessageId?: string | null;
  }): ManagedStrategyRecord {
    const now = new Date().toISOString();
    this.db.prepare(
      `INSERT INTO managed_strategies(id, category_id, icarus_strategy_id, icarus_revision, icarus_name, side, discord_channel_id, overview_markdown, overview_discord_message_id, updated_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         category_id=excluded.category_id,
         icarus_strategy_id=COALESCE(excluded.icarus_strategy_id, managed_strategies.icarus_strategy_id),
         icarus_revision=COALESCE(excluded.icarus_revision, managed_strategies.icarus_revision),
         icarus_name=COALESCE(excluded.icarus_name, managed_strategies.icarus_name),
         side=excluded.side,
         discord_channel_id=COALESCE(excluded.discord_channel_id, managed_strategies.discord_channel_id),
         overview_markdown=COALESCE(excluded.overview_markdown, managed_strategies.overview_markdown),
         overview_discord_message_id=COALESCE(excluded.overview_discord_message_id, managed_strategies.overview_discord_message_id),
         updated_at=excluded.updated_at`,
    ).run(
      input.id,
      input.categoryId,
      input.icarusStrategyId ?? null,
      input.icarusRevision ?? null,
      input.icarusName ?? null,
      input.side,
      input.discordChannelId ?? null,
      input.overviewMarkdown ?? null,
      input.overviewDiscordMessageId ?? null,
      now,
    );
    return this.getManagedStrategy(input.id)!;
  }

  getIcarusSyncStatus() {
    const folders: Record<
      string,
      {
        categoryId: string;
        folderName: string;
        visibility: CategoryVisibility;
        strategies: Record<
          string,
          { revision: number | null; name: string | null; side: 'attack' | 'defense' }
        >;
      }
    > = {};

    const managedCats = this.listManagedCategories().filter(c => Boolean(c.icarusFolderId));
    for (const cat of managedCats) {
      const stratRows = this.listManagedStrategiesForCategory(cat.id);
      const strategies: Record<
        string,
        { revision: number | null; name: string | null; side: 'attack' | 'defense' }
      > = {};
      for (const s of stratRows) {
        if (s.icarusStrategyId) {
          strategies[s.icarusStrategyId] = {
            revision: s.icarusRevision,
            name: s.icarusName,
            side: s.side,
          };
        }
      }
      folders[cat.icarusFolderId!] = {
        categoryId: cat.id,
        folderName: cat.name,
        visibility: cat.visibility,
        strategies,
      };
    }
    return { folders };
  }

  // --- Isolated Discord-Only Sync Tables (never exposed in Stratdeck playbook) ---

  getDiscordOnlyFolder(ownerUsername: string, icarusFolderId: string) {
    const row = this.db
      .prepare('SELECT * FROM discord_only_folders WHERE owner_username=? AND icarus_folder_id=?')
      .get(ownerUsername, icarusFolderId) as any;
    return row
      ? {
          ownerUsername: row.owner_username as string,
          icarusFolderId: row.icarus_folder_id as string,
          guildId: row.guild_id as string,
          folderName: row.folder_name as string,
          discordCategoryId: (row.discord_category_id as string | null) ?? null,
          discordLineupsChannelId: (row.discord_lineups_channel_id as string | null) ?? null,
          updatedAt: row.updated_at as string,
        }
      : null;
  }

  upsertDiscordOnlyFolder(input: {
    ownerUsername: string;
    icarusFolderId: string;
    guildId: string;
    folderName: string;
    discordCategoryId: string | null;
    discordLineupsChannelId: string | null;
  }) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO discord_only_folders(owner_username, icarus_folder_id, guild_id, folder_name, discord_category_id, discord_lineups_channel_id, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_username, icarus_folder_id) DO UPDATE SET
           guild_id=excluded.guild_id,
           folder_name=excluded.folder_name,
           discord_category_id=COALESCE(excluded.discord_category_id, discord_only_folders.discord_category_id),
           discord_lineups_channel_id=COALESCE(excluded.discord_lineups_channel_id, discord_only_folders.discord_lineups_channel_id),
           updated_at=excluded.updated_at`,
      )
      .run(
        input.ownerUsername,
        input.icarusFolderId,
        input.guildId,
        input.folderName,
        input.discordCategoryId,
        input.discordLineupsChannelId,
        now,
      );
    return this.getDiscordOnlyFolder(input.ownerUsername, input.icarusFolderId)!;
  }

  deleteDiscordOnlyFolder(ownerUsername: string, icarusFolderId: string) {
    this.db
      .prepare('DELETE FROM discord_only_strategies WHERE owner_username=? AND icarus_folder_id=?')
      .run(ownerUsername, icarusFolderId);
    this.db
      .prepare('DELETE FROM discord_only_folders WHERE owner_username=? AND icarus_folder_id=?')
      .run(ownerUsername, icarusFolderId);
  }

  getDiscordOnlyStrategy(ownerUsername: string, icarusStrategyId: string) {
    const row = this.db
      .prepare('SELECT * FROM discord_only_strategies WHERE owner_username=? AND icarus_strategy_id=?')
      .get(ownerUsername, icarusStrategyId) as any;
    return row
      ? {
          ownerUsername: row.owner_username as string,
          icarusStrategyId: row.icarus_strategy_id as string,
          icarusFolderId: row.icarus_folder_id as string,
          side: (row.side === 'defense' ? 'defense' : 'attack') as 'attack' | 'defense',
          discordChannelId: (row.discord_channel_id as string | null) ?? null,
          icarusRevision: typeof row.icarus_revision === 'number' ? (row.icarus_revision as number) : null,
          icarusName: (row.icarus_name as string | null) ?? null,
        }
      : null;
  }

  listDiscordOnlyStrategiesForFolder(ownerUsername: string, icarusFolderId: string) {
    const rows = this.db
      .prepare('SELECT * FROM discord_only_strategies WHERE owner_username=? AND icarus_folder_id=?')
      .all(ownerUsername, icarusFolderId) as any[];
    return rows.map(row => ({
      ownerUsername: row.owner_username as string,
      icarusStrategyId: row.icarus_strategy_id as string,
      icarusFolderId: row.icarus_folder_id as string,
      side: (row.side === 'defense' ? 'defense' : 'attack') as 'attack' | 'defense',
      discordChannelId: (row.discord_channel_id as string | null) ?? null,
      icarusRevision: typeof row.icarus_revision === 'number' ? (row.icarus_revision as number) : null,
      icarusName: (row.icarus_name as string | null) ?? null,
    }));
  }

  upsertDiscordOnlyStrategy(input: {
    ownerUsername: string;
    icarusStrategyId: string;
    icarusFolderId: string;
    side: 'attack' | 'defense';
    discordChannelId: string | null;
    icarusRevision: number | null;
    icarusName: string | null;
  }) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO discord_only_strategies(owner_username, icarus_strategy_id, icarus_folder_id, side, discord_channel_id, icarus_revision, icarus_name, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_username, icarus_strategy_id) DO UPDATE SET
           icarus_folder_id=excluded.icarus_folder_id,
           side=excluded.side,
           discord_channel_id=COALESCE(excluded.discord_channel_id, discord_only_strategies.discord_channel_id),
           icarus_revision=excluded.icarus_revision,
           icarus_name=excluded.icarus_name,
           updated_at=excluded.updated_at`,
      )
      .run(
        input.ownerUsername,
        input.icarusStrategyId,
        input.icarusFolderId,
        input.side,
        input.discordChannelId,
        input.icarusRevision,
        input.icarusName,
        now,
      );
  }

  deleteDiscordOnlyStrategy(ownerUsername: string, icarusStrategyId: string) {
    this.db
      .prepare('DELETE FROM discord_only_strategies WHERE owner_username=? AND icarus_strategy_id=?')
      .run(ownerUsername, icarusStrategyId);
  }

  getDiscordOnlySyncStatus(ownerUsername: string) {
    const folders: Record<
      string,
      {
        categoryId: string;
        folderName: string;
        visibility: CategoryVisibility;
        strategies: Record<
          string,
          { revision: number | null; name: string | null; side: 'attack' | 'defense' }
        >;
      }
    > = {};

    const folderRows = this.db
      .prepare('SELECT * FROM discord_only_folders WHERE owner_username=?')
      .all(ownerUsername) as any[];

    for (const f of folderRows) {
      const stratRows = this.listDiscordOnlyStrategiesForFolder(ownerUsername, f.icarus_folder_id);
      const strategies: Record<
        string,
        { revision: number | null; name: string | null; side: 'attack' | 'defense' }
      > = {};
      for (const s of stratRows) {
        strategies[s.icarusStrategyId] = {
          revision: s.icarusRevision,
          name: s.icarusName,
          side: s.side,
        };
      }
      folders[f.icarus_folder_id as string] = {
        categoryId: (f.discord_category_id as string) ?? (f.icarus_folder_id as string),
        folderName: f.folder_name as string,
        visibility: 'private',
        strategies,
      };
    }
    return { folders };
  }

  getStepNotesMap(strategyId: string): Map<string, ManagedStepNoteRecord> {
    const rows = this.db.prepare('SELECT * FROM managed_step_notes WHERE strategy_id=?').all(strategyId) as any[];
    return new Map(rows.map(r => [r.step_key as string, mapManagedStepNote(r)]));
  }

  upsertStepNote(input: {
    strategyId: string;
    stepKey: string;
    markdown: string;
    discordMessageId?: string | null;
  }): ManagedStepNoteRecord {
    const now = new Date().toISOString();
    this.db.prepare(
      `INSERT INTO managed_step_notes(strategy_id, step_key, markdown, discord_message_id, updated_at)
       VALUES(?, ?, ?, ?, ?)
       ON CONFLICT(strategy_id, step_key) DO UPDATE SET
         markdown=excluded.markdown,
         discord_message_id=COALESCE(excluded.discord_message_id, managed_step_notes.discord_message_id),
         updated_at=excluded.updated_at`,
    ).run(input.strategyId, input.stepKey, input.markdown, input.discordMessageId ?? null, now);
    const row = this.db.prepare('SELECT * FROM managed_step_notes WHERE strategy_id=? AND step_key=?').get(input.strategyId, input.stepKey) as any;
    return mapManagedStepNote(row);
  }

  setStepDiscordMessageId(strategyId: string, stepKey: string, discordMessageId: string | null) {
    const now = new Date().toISOString();
    this.db.prepare(
      `INSERT INTO managed_step_notes(strategy_id, step_key, markdown, discord_message_id, updated_at)
       VALUES(?, ?, '', ?, ?)
       ON CONFLICT(strategy_id, step_key) DO UPDATE SET
         discord_message_id=excluded.discord_message_id,
         updated_at=excluded.updated_at`,
    ).run(strategyId, stepKey, discordMessageId, now);
  }

  setOverviewDiscordMessageId(strategyId: string, discordMessageId: string | null) {
    this.db.prepare('UPDATE managed_strategies SET overview_discord_message_id=?, updated_at=? WHERE id=?').run(
      discordMessageId,
      new Date().toISOString(),
      strategyId,
    );
  }

  updateStrategyNotes(
    strategyId: string,
    patch: { overview?: string; stepId?: string; stepMarkdown?: string },
  ): { strategy: Strategy; discordChannelId: string | null; discordMessageId: string | null; target: 'overview' | 'step' } | null {
    const strategy = this.getStrategy(strategyId) as Strategy | null;
    if (!strategy) return null;

    const now = new Date().toISOString();
    const managed = this.getManagedStrategy(strategyId);
    const discordChannelId = managed?.discordChannelId ?? (/^\d+$/.test(strategyId) ? strategyId : null);
    let discordMessageId: string | null = null;
    let target: 'overview' | 'step' = 'overview';

    const next: Strategy = {
      ...strategy,
      overview: [...strategy.overview],
      steps: strategy.steps.map(s => ({ ...s, notes: [...s.notes] })),
    };

    if (patch.overview !== undefined) {
      target = 'overview';
      const trimmed = patch.overview.trim();
      const existingMsgId = managed?.overviewDiscordMessageId ?? strategy.overview[0]?.messageId ?? null;
      discordMessageId = existingMsgId && /^\d+$/.test(existingMsgId) ? existingMsgId : null;
      next.overview = trimmed
        ? [{ messageId: existingMsgId ?? `overview-${strategyId}`, markdown: trimmed }]
        : [];
      if (managed) {
        this.db.prepare('UPDATE managed_strategies SET overview_markdown=?, updated_at=? WHERE id=?').run(
          trimmed,
          now,
          strategyId,
        );
      } else {
        const side = strategy.tags.includes('defense') ? 'defense' : 'attack';
        this.upsertManagedStrategy({
          id: strategyId,
          categoryId: strategy.categoryId,
          side,
          discordChannelId,
          overviewMarkdown: trimmed,
          overviewDiscordMessageId: discordMessageId,
        });
      }
    } else if (patch.stepId !== undefined && patch.stepMarkdown !== undefined) {
      target = 'step';
      const stepIdx = next.steps.findIndex(s => s.id === patch.stepId);
      if (stepIdx === -1) return null;
      const step = next.steps[stepIdx]!;
      const trimmed = patch.stepMarkdown.trim();
      const stepNoteRec = this.getStepNotesMap(strategyId).get(step.id);
      const existingMsgId = stepNoteRec?.discordMessageId ?? step.messageIds[0] ?? null;
      discordMessageId = existingMsgId && /^\d+$/.test(existingMsgId) ? existingMsgId : null;
      step.notes = trimmed
        ? [{ messageId: existingMsgId ?? `note-${step.id}`, markdown: trimmed }]
        : [];
      this.upsertStepNote({
        strategyId,
        stepKey: step.id,
        markdown: trimmed,
        discordMessageId,
      });
    } else {
      return null;
    }

    next.sourceUpdatedAt = now;
    next.publishedAt = now;
    next.revision = createHash('sha256')
      .update(JSON.stringify({ id: next.id, overview: next.overview, steps: next.steps }))
      .digest('hex');

    this.publish(next);
    return { strategy: next, discordChannelId, discordMessageId, target };
  }

  // --- Core Strategy Storage ---

  publish(strategy: any) {
    const tx = this.db.prepare('INSERT INTO strategies(id,category_id,json,available,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id,json=excluded.json,available=1,updated_at=excluded.updated_at');
    tx.run(strategy.id, strategy.categoryId, JSON.stringify(strategy), 1, new Date().toISOString());
    this.syncStrategyMedia(strategy.id, strategy);
  }

  markStrategyUnavailable(id: string) {
    this.db.prepare("UPDATE strategies SET available=0,json=json_set(json,'$.syncStatus','unavailable') WHERE id=?").run(id);
    this.db.prepare('DELETE FROM strategy_media WHERE strategy_id=?').run(id);
  }

  deleteStrategy(id: string): boolean {
    const existing = this.db.prepare('SELECT 1 FROM strategies WHERE id=?').get(id);
    this.db.prepare('DELETE FROM strategy_media WHERE strategy_id=?').run(id);
    this.db.prepare('DELETE FROM managed_step_notes WHERE strategy_id=?').run(id);
    this.db.prepare('DELETE FROM managed_strategies WHERE id=?').run(id);
    this.db.prepare('DELETE FROM queue WHERE channel_id=?').run(id);
    this.db.prepare('DELETE FROM strategies WHERE id=?').run(id);
    return Boolean(existing);
  }

  deleteCategory(categoryId: string): boolean {
    const managed = this.getManagedCategory(categoryId);
    const metaCategories = this.getMeta<Category[]>('categories') ?? [];
    const inMeta = metaCategories.some(c => c.id === categoryId);
    const stratRows = this.db.prepare('SELECT id FROM strategies WHERE category_id=?').all(categoryId) as { id: string }[];
    for (const row of stratRows) {
      this.deleteStrategy(row.id);
    }
    this.db.prepare('DELETE FROM managed_strategies WHERE category_id=?').run(categoryId);
    this.db.prepare('DELETE FROM managed_categories WHERE id=?').run(categoryId);
    if (inMeta) {
      this.setMeta('categories', metaCategories.filter(c => c.id !== categoryId));
    }
    return Boolean(managed || inMeta || stratRows.length > 0);
  }

  getStrategy(id: string) {
    const x = this.db.prepare('SELECT json FROM strategies WHERE id=? AND available=1').get(id) as { json: string } | undefined;
    const strategy = x ? parseStored(x.json) : null;
    return strategy && isVisibleChannel(strategy.sourceName ?? '')
      ? {
          ...strategy,
          title: strategy.sourceName ? displayTitle(strategy.sourceName) : strategy.title,
          tags: strategy.sourceName ? deriveTags(strategy.sourceName) : strategy.tags,
        }
      : null;
  }

  listStrategies() {
    return (this.db.prepare("SELECT json FROM strategies WHERE available=1 ORDER BY category_id, json_extract(json,'$.position'),id").all() as { json: string }[])
      .map(x => parseStored(x.json))
      .filter(s => isVisibleChannel(s.sourceName ?? ''))
      .map(s => ({
        ...s,
        title: s.sourceName ? displayTitle(s.sourceName) : s.title,
        tags: s.sourceName ? deriveTags(s.sourceName) : s.tags,
      }));
  }

  revokeOutOfScope(categoryIds: Set<string>, excludedChannelIds: Set<string>) {
    const managedCategoryIds = new Set(this.listManagedCategories().map(c => c.id));
    const allowedCategories = new Set([...categoryIds, ...managedCategoryIds]);
    const all = this.db.prepare('SELECT id,category_id FROM strategies').all() as { id: string; category_id: string }[];
    for (const x of all) {
      if (!allowedCategories.has(x.category_id) || excludedChannelIds.has(x.id)) {
        this.db.prepare("UPDATE strategies SET available=0,json=json_set(json,'$.syncStatus','unavailable') WHERE id=?").run(x.id);
        this.db.prepare('DELETE FROM strategy_media WHERE strategy_id=?').run(x.id);
      }
    }
    const categories = this.getMeta<Category[]>('categories');
    if (categories) {
      this.setMeta('categories', categories.filter(category => allowedCategories.has(category.id)));
    }
  }

  enqueue(id: string, debounceMs = 5000) {
    this.db.prepare("UPDATE strategies SET json=json_set(json,'$.syncStatus','stale') WHERE id=? AND available=1").run(id);
    this.db.prepare('INSERT INTO queue(channel_id,queued_at,next_attempt,generation) VALUES(?,?,?,1) ON CONFLICT(channel_id) DO UPDATE SET queued_at=excluded.queued_at,next_attempt=excluded.next_attempt,generation=queue.generation+1').run(id, new Date().toISOString(), Date.now() + debounceMs);
  }

  due(now = Date.now()) {
    return this.db.prepare('SELECT channel_id,attempts,generation FROM queue WHERE next_attempt<=? ORDER BY queued_at').all(now) as { channel_id: string; attempts: number; generation: number }[];
  }

  markSyncStatus(id: string, generation: number) {
    this.db.prepare("UPDATE strategies SET json=json_set(json,'$.syncStatus',CASE WHEN EXISTS(SELECT 1 FROM queue WHERE channel_id=? AND generation=?) THEN 'current' ELSE 'stale' END) WHERE id=? AND available=1").run(id, generation, id);
  }

  done(id: string, generation?: number) {
    if (generation !== undefined) this.db.prepare('DELETE FROM queue WHERE channel_id=? AND generation=?').run(id, generation);
    else this.db.prepare('DELETE FROM queue WHERE channel_id=?').run(id);
  }

  retry(id: string, attempts: number, error: string) {
    const delay = Math.min(300000, 1000 * 2 ** Math.min(attempts, 8));
    this.db.prepare('UPDATE queue SET attempts=?,next_attempt=?,error=? WHERE channel_id=?').run(attempts + 1, Date.now() + delay, error.slice(0, 300), id);
  }

  close() {
    this.db.close();
  }
}

function mapManagedCategory(row: any): ManagedCategoryRecord {
  return {
    id: row.id,
    icarusFolderId: row.icarus_folder_id ?? null,
    name: row.name,
    position: row.position,
    visibility: row.visibility === 'visible' ? 'visible' : 'private',
    discordCategoryId: row.discord_category_id ?? null,
    discordLineupsChannelId: row.discord_lineups_channel_id ?? null,
    source: row.source === 'discord' ? 'discord' : 'icarus',
    updatedAt: row.updated_at,
  };
}

function mapManagedStrategy(row: any): ManagedStrategyRecord {
  return {
    id: row.id,
    categoryId: row.category_id,
    icarusStrategyId: row.icarus_strategy_id ?? null,
    icarusRevision: typeof row.icarus_revision === 'number' ? row.icarus_revision : null,
    icarusName: row.icarus_name ?? null,
    side: row.side === 'defense' ? 'defense' : 'attack',
    discordChannelId: row.discord_channel_id ?? null,
    overviewMarkdown: row.overview_markdown ?? null,
    overviewDiscordMessageId: row.overview_discord_message_id ?? null,
    updatedAt: row.updated_at,
  };
}

function mapManagedStepNote(row: any): ManagedStepNoteRecord {
  return {
    strategyId: row.strategy_id,
    stepKey: row.step_key,
    markdown: row.markdown,
    discordMessageId: row.discord_message_id ?? null,
    updatedAt: row.updated_at,
  };
}
