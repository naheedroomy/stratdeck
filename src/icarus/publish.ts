import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { displayTitle } from '../core/projection.js';
import type { Strategy } from '../core/types.js';
import type { DiscordPublisher, DiscordStepUpload } from '../discord/writer.js';
import type { Store } from '../storage/database.js';
import type { MediaStore } from '../storage/media.js';
import { resolveIcarusCaller, type ResolveCallerOptions } from './auth.js';

const PublishPageSchema = z.object({
  pageId: z.string().min(1).max(128),
  name: z.string().max(120).optional().default(''),
  sortIndex: z.number().int().min(0),
  imageBase64: z.string().min(1),
  mimeType: z.enum(['image/png', 'image/webp', 'image/jpeg']).optional().default('image/png'),
});

const PublishStrategySchema = z.object({
  strategyId: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  side: z.enum(['attack', 'defense']),
  position: z.number().int().min(0),
  revision: z.number().int().nonnegative().optional(),
  pages: z.array(PublishPageSchema).min(1),
});

export const IcarusPublishSchema = z.object({
  folderId: z.string().min(1).max(128),
  folderName: z.string().min(1).max(100),
  allStrategyIds: z.array(z.string().min(1).max(128)).optional(),
  strategies: z.array(PublishStrategySchema),
});

export type IcarusPublishPayload = z.infer<typeof IcarusPublishSchema>;

export function formatDiscordChannelName(side: 'attack' | 'defense', title: string): string {
  const prefix = side === 'attack' ? 'att' : 'def';
  const stripped = title
    .normalize('NFKC')
    .trim()
    .replace(/^(attack|att|defense|def)[\s\-_.:·/]+/i, '');
  const slug = (stripped || title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);
  return `${prefix}-${slug || 'strategy'}`;
}

export function verifyBearerToken(header: string | undefined, expected: string): boolean {
  if (!expected || !header) return false;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const actual = Buffer.from(match[1]!.trim(), 'utf8');
  const target = Buffer.from(expected, 'utf8');
  return actual.length === target.length && timingSafeEqual(actual, target);
}

export class IcarusPublishService {
  constructor(
    private readonly store: Store,
    private readonly media: MediaStore,
    private readonly discord?: DiscordPublisher,
    private readonly onLineupsChannelReady?: (channelId: string) => void,
  ) {}

  async publishFolder(payload: IcarusPublishPayload) {
    const now = new Date().toISOString();
    const existingCategory = this.store.getManagedCategoryByIcarusFolder(payload.folderId);
    const visibility = existingCategory?.visibility ?? 'private';

    let discordCategoryId = existingCategory?.discordCategoryId ?? null;
    let discordLineupsChannelId = existingCategory?.discordLineupsChannelId ?? null;
    let discordError: string | undefined;

    if (this.discord) {
      try {
        discordCategoryId = await this.discord.ensureCategory({
          name: payload.folderName,
          existingDiscordCategoryId: discordCategoryId,
          visibility,
        });
        discordLineupsChannelId = await this.discord.ensureLineupsChannel({
          discordCategoryId,
          existingChannelId: discordLineupsChannelId,
        });
      } catch (err) {
        discordError = err instanceof Error ? err.message : 'Discord category sync failed';
      }
    }

    const categoryId = existingCategory?.id ?? discordCategoryId ?? `icarus:${payload.folderId}`;
    const existingCategories = this.store.listCategories(true);
    const position = existingCategory?.position ?? existingCategories.length;

    const category = this.store.upsertManagedCategory({
      id: categoryId,
      icarusFolderId: payload.folderId,
      name: payload.folderName,
      position,
      visibility,
      discordCategoryId,
      discordLineupsChannelId,
      source: 'icarus',
    });

    if (discordLineupsChannelId && this.onLineupsChannelReady) {
      this.onLineupsChannelReady(discordLineupsChannelId);
    }

    const publishedStrategyIds: string[] = [];

    // Sort attack strategies first, then defense, preserving their folder order
    const orderedStrategies = [...payload.strategies].sort((a, b) => {
      if (a.side !== b.side) return a.side === 'attack' ? -1 : 1;
      return a.position - b.position;
    });

    for (let sIdx = 0; sIdx < orderedStrategies.length; sIdx++) {
      const stratInput = orderedStrategies[sIdx]!;
      const existingManaged = this.store.getManagedStrategyByIcarusId(stratInput.strategyId);
      const sourceName = formatDiscordChannelName(stratInput.side, stratInput.name);

      let discordChannelId = existingManaged?.discordChannelId ?? null;
      if (this.discord && discordCategoryId && !discordError) {
        try {
          discordChannelId = await this.discord.ensureStrategyChannel({
            discordCategoryId,
            channelName: sourceName,
            existingChannelId: discordChannelId,
            position: stratInput.position + 1,
          });
        } catch (err) {
          discordError = err instanceof Error ? err.message : 'Discord channel sync failed';
        }
      }

      const strategyId = existingManaged?.id ?? discordChannelId ?? `icarus:${stratInput.strategyId}`;
      const currentStrat = this.store.getStrategy(strategyId) as Strategy | null;

      // Preserve Notes (from managed_strategies or current strategy overview if edited on Discord)
      const currentOverviewText = currentStrat?.overview
        ?.map(n => n.markdown.trim())
        .filter(t => t && t.toLowerCase() !== 'notes')
        .join('\n\n');
      const savedOverview =
        existingManaged?.overviewMarkdown?.trim() || currentOverviewText || null;

      const savedStepNotes = this.store.getStepNotesMap(strategyId);
      const orderedPages = [...stratInput.pages].sort((a, b) => a.sortIndex - b.sortIndex);
      const steps: Strategy['steps'] = [];
      const discordUploads: DiscordStepUpload[] = [];

      for (let pIdx = 0; pIdx < orderedPages.length; pIdx++) {
        const page = orderedPages[pIdx]!;
        const raw = Buffer.from(page.imageBase64, 'base64');
        const ext = page.mimeType === 'image/webp' ? 'webp' : page.mimeType === 'image/jpeg' ? 'jpg' : 'png';
        const filename = `step-${pIdx + 1}.${ext}`;
        const saved = await this.media.saveBuffer(raw, page.mimeType, filename);

        // Preserve per-step notes keyed by stable pageId (or fallback to same step index notes)
        const managedNote = savedStepNotes.get(page.pageId)?.markdown?.trim() ?? '';
        const existingStep =
          currentStrat?.steps.find(s => s.id === page.pageId) ?? currentStrat?.steps[pIdx];
        const fallbackNote =
          existingStep?.notes
            .map(n => n.markdown.replace(/^\d+\s*\n?/, '').trim())
            .filter(Boolean)
            .join('\n\n') ?? '';
        const persistedNote = managedNote || fallbackNote;

        const stepNotes = persistedNote
          ? [
              {
                messageId: savedStepNotes.get(page.pageId)?.discordMessageId ?? `note-${page.pageId}`,
                markdown: persistedNote,
              },
            ]
          : [];

        steps.push({
          id: page.pageId,
          messageIds: [page.pageId],
          notes: stepNotes,
          images: [{ attachmentId: `${page.pageId}-${saved.hash.slice(0, 12)}`, file: `images/${saved.file}` }],
        });

        discordUploads.push({
          stepKey: page.pageId,
          markdown: persistedNote,
          image: { name: filename, data: raw },
        });
      }

      let overviewDiscordMessageId = existingManaged?.overviewDiscordMessageId ?? null;
      if (this.discord && discordChannelId && !discordError) {
        try {
          const synced = await this.discord.syncStrategyChannelMessages({
            discordChannelId,
            overviewMarkdown: savedOverview,
            steps: discordUploads,
          });
          overviewDiscordMessageId = synced.overviewMessageId;
          for (const step of steps) {
            const msgId = synced.stepMessageIds[step.id];
            if (msgId) {
              step.messageIds = [msgId];
              if (step.notes[0]) step.notes[0].messageId = msgId;
              this.store.setStepDiscordMessageId(strategyId, step.id, msgId);
            }
          }
        } catch (err) {
          discordError = err instanceof Error ? err.message : 'Discord message sync failed';
        }
      }

      this.store.upsertManagedStrategy({
        id: strategyId,
        categoryId: category.id,
        icarusStrategyId: stratInput.strategyId,
        icarusRevision: stratInput.revision ?? null,
        icarusName: stratInput.name,
        side: stratInput.side,
        discordChannelId,
        overviewMarkdown: savedOverview,
        overviewDiscordMessageId,
      });

      const overview = savedOverview
        ? [{ messageId: overviewDiscordMessageId ?? `overview-${strategyId}`, markdown: savedOverview }]
        : [];

      const revision = createHash('sha256')
        .update(JSON.stringify({ id: strategyId, sourceName, overview, steps }))
        .digest('hex');

      const strategy: Strategy = {
        id: strategyId,
        categoryId: category.id,
        position: stratInput.position,
        sourceName,
        title: displayTitle(sourceName),
        tags: [stratInput.side],
        overview,
        steps,
        sourceMessages: [],
        revision,
        sourceUpdatedAt: now,
        syncStatus: 'current',
        publishedAt: now,
        warnings: [],
        available: true,
      };

      this.store.publish(strategy);
      publishedStrategyIds.push(strategyId);
    }

    // If Icarus sent the full current strategy ID list for this folder, remove any deleted strategies.
    let removedCount = 0;
    if (payload.allStrategyIds) {
      const keepIds = new Set(payload.allStrategyIds);
      const previousManaged = this.store.listManagedStrategiesForCategory(category.id);
      for (const prev of previousManaged) {
        if (prev.icarusStrategyId && !keepIds.has(prev.icarusStrategyId)) {
          if (this.discord && prev.discordChannelId && !discordError) {
            try {
              await this.discord.deleteChannel(prev.discordChannelId);
            } catch (err) {
              discordError = err instanceof Error ? err.message : 'Discord channel delete failed';
            }
          }
          this.store.deleteStrategy(prev.id);
          removedCount++;
        }
      }
    }

    this.store.setMeta('lastSuccessfulSync', now);

    return {
      categoryId: category.id,
      visibility: category.visibility,
      discordCategoryId: category.discordCategoryId,
      discordLineupsChannelId: category.discordLineupsChannelId,
      publishedCount: publishedStrategyIds.length,
      removedCount,
      discordSynced: Boolean(this.discord && !discordError),
      ...(discordError ? { discordError } : {}),
    };
  }
}

/**
 * Publishes an Icarus folder directly to a user's Discord server (Discord-only,
 * never touching Stratdeck's playbook tables or media directory).
 */
export class DiscordOnlyPublishService {
  constructor(
    private readonly store: Store,
    private readonly discord?: DiscordPublisher,
  ) {}

  async publishFolder(input: {
    ownerUsername: string;
    guildId: string;
    payload: IcarusPublishPayload;
  }) {
    const { ownerUsername, guildId, payload } = input;
    if (!this.discord) {
      throw new Error('Discord bot is not connected');
    }

    const existingFolder = this.store.getDiscordOnlyFolder(ownerUsername, payload.folderId);
    // New categories on Discord-only servers default to private (server owner + bot only).
    const discordCategoryId = await this.discord.ensureCategory({
      name: payload.folderName,
      existingDiscordCategoryId: existingFolder?.discordCategoryId ?? null,
      visibility: 'private',
      guildId,
    });
    const discordLineupsChannelId = await this.discord.ensureLineupsChannel({
      discordCategoryId,
      existingChannelId: existingFolder?.discordLineupsChannelId ?? null,
      guildId,
    });

    this.store.upsertDiscordOnlyFolder({
      ownerUsername,
      icarusFolderId: payload.folderId,
      guildId,
      folderName: payload.folderName,
      discordCategoryId,
      discordLineupsChannelId,
    });

    const orderedStrategies = [...payload.strategies].sort((a, b) => {
      if (a.side !== b.side) return a.side === 'attack' ? -1 : 1;
      return a.position - b.position;
    });

    let publishedCount = 0;
    for (const stratInput of orderedStrategies) {
      const existingStrat = this.store.getDiscordOnlyStrategy(ownerUsername, stratInput.strategyId);
      const sourceName = formatDiscordChannelName(stratInput.side, stratInput.name);
      const discordChannelId = await this.discord.ensureStrategyChannel({
        discordCategoryId,
        channelName: sourceName,
        existingChannelId: existingStrat?.discordChannelId ?? null,
        position: stratInput.position + 1,
        guildId,
      });

      // Preserve any opening Notes edited directly in Discord
      const existingOverview =
        existingStrat?.discordChannelId && this.discord.readChannelOpeningNote
          ? await this.discord.readChannelOpeningNote(discordChannelId, guildId).catch(() => null)
          : null;

      const orderedPages = [...stratInput.pages].sort((a, b) => a.sortIndex - b.sortIndex);
      const discordUploads: DiscordStepUpload[] = orderedPages.map((page, pIdx) => {
        const ext = page.mimeType === 'image/webp' ? 'webp' : page.mimeType === 'image/jpeg' ? 'jpg' : 'png';
        return {
          stepKey: page.pageId,
          markdown: '',
          image: {
            name: `step-${pIdx + 1}.${ext}`,
            data: Buffer.from(page.imageBase64, 'base64'),
          },
        };
      });

      await this.discord.syncStrategyChannelMessages({
        discordChannelId,
        overviewMarkdown: existingOverview,
        steps: discordUploads,
        guildId,
      });

      this.store.upsertDiscordOnlyStrategy({
        ownerUsername,
        icarusStrategyId: stratInput.strategyId,
        icarusFolderId: payload.folderId,
        side: stratInput.side,
        discordChannelId,
        icarusRevision: stratInput.revision ?? null,
        icarusName: stratInput.name,
      });
      publishedCount++;
    }

    let removedCount = 0;
    if (payload.allStrategyIds) {
      const keepIds = new Set(payload.allStrategyIds);
      const previous = this.store.listDiscordOnlyStrategiesForFolder(ownerUsername, payload.folderId);
      for (const prev of previous) {
        if (!keepIds.has(prev.icarusStrategyId)) {
          if (prev.discordChannelId) {
            await this.discord.deleteChannel(prev.discordChannelId, guildId).catch(() => undefined);
          }
          this.store.deleteDiscordOnlyStrategy(ownerUsername, prev.icarusStrategyId);
          removedCount++;
        }
      }
    }

    return {
      mode: 'discord-only' as const,
      categoryId: discordCategoryId,
      visibility: 'private' as const,
      discordCategoryId,
      discordLineupsChannelId,
      publishedCount,
      removedCount,
      discordSynced: true,
    };
  }
}

export function createIcarusPublishHandler(options: {
  publishToken: string;
  service: IcarusPublishService;
  discordOnlyService?: DiscordOnlyPublishService;
  gotrueUrl?: string;
  discordOnlyUserGuilds?: Map<string, string>;
  fetchImpl?: typeof fetch;
}) {
  return async (req: Request, res: Response) => {
    if (!options.publishToken) {
      res.status(503).json({ error: 'Icarus publishing is not configured on this server' });
      return;
    }
    const { authorized, caller } = await resolveIcarusCaller(req, options as ResolveCallerOptions);
    if (!authorized) {
      res.status(401).json({ error: 'Unauthorized publish token' });
      return;
    }
    if (caller.mode === 'none') {
      res.status(403).json({ error: 'Publishing is not enabled for this account' });
      return;
    }
    const parsed = IcarusPublishSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid publish payload', details: parsed.error.issues.slice(0, 5) });
      return;
    }
    try {
      if (caller.mode === 'discord-only') {
        if (!options.discordOnlyService) {
          res.status(503).json({ error: 'Discord-only publishing is not available' });
          return;
        }
        const result = await options.discordOnlyService.publishFolder({
          ownerUsername: caller.username,
          guildId: caller.guildId,
          payload: parsed.data,
        });
        res.json(result);
        return;
      }
      const result = await options.service.publishFolder(parsed.data);
      res.json({ mode: 'stratdeck', ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected publish error';
      console.error(
        JSON.stringify({
          event: 'icarus_publish_error',
          mode: caller.mode,
          username: caller.username,
          folderId: parsed.data.folderId,
          folderName: parsed.data.folderName,
          error: message,
          stack: err instanceof Error ? err.stack : undefined,
        }),
      );
      res.status(500).json({ error: message });
    }
  };
}

export function createIcarusSyncStatusHandler(options: {
  publishToken: string;
  store: Store;
  discord?: DiscordPublisher;
  gotrueUrl?: string;
  discordOnlyUserGuilds?: Map<string, string>;
  fetchImpl?: typeof fetch;
}) {
  return async (req: Request, res: Response) => {
    if (!options.publishToken) {
      res.status(503).json({ error: 'Icarus publishing is not configured on this server' });
      return;
    }
    const { authorized, caller } = await resolveIcarusCaller(req, options as ResolveCallerOptions);
    if (!authorized) {
      res.status(401).json({ error: 'Unauthorized publish token' });
      return;
    }
    if (caller.mode === 'none') {
      res.json({ enabled: false, mode: 'none', folders: {} });
      return;
    }
    if (caller.mode === 'discord-only') {
      const status = options.store.getDiscordOnlySyncStatus(caller.username);
      // Prune any folder whose Discord category was manually deleted on the user's server
      if (options.discord?.categoryExists) {
        for (const [folderId, info] of Object.entries(status.folders)) {
          const exists = await options.discord.categoryExists(info.categoryId, caller.guildId).catch(() => true);
          if (!exists) {
            options.store.deleteDiscordOnlyFolder(caller.username, folderId);
            delete status.folders[folderId];
          }
        }
      }
      res.json({ enabled: true, mode: 'discord-only', folders: status.folders });
      return;
    }
    res.json({ enabled: true, mode: 'stratdeck', ...options.store.getIcarusSyncStatus() });
  };
}
