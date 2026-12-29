import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { displayTitle } from '../core/projection.js';
import type { Strategy } from '../core/types.js';
import type { DiscordPublisher, DiscordStepUpload } from '../discord/writer.js';
import type { Store } from '../storage/database.js';
import type { MediaStore } from '../storage/media.js';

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
  pages: z.array(PublishPageSchema).min(1),
});

export const IcarusPublishSchema = z.object({
  folderId: z.string().min(1).max(128),
  folderName: z.string().min(1).max(100),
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
    // Icarus is stateless: every publish always creates a fresh private copy on Discord & Stratdeck.
    const visibility = 'private' as const;

    let discordCategoryId: string | null = null;
    let discordLineupsChannelId: string | null = null;
    let discordError: string | undefined;

    if (this.discord) {
      try {
        discordCategoryId = await this.discord.ensureCategory({
          name: payload.folderName,
          existingDiscordCategoryId: null,
          visibility,
        });
        discordLineupsChannelId = await this.discord.ensureLineupsChannel({
          discordCategoryId,
          existingChannelId: null,
        });
      } catch (err) {
        discordError = err instanceof Error ? err.message : 'Discord category sync failed';
      }
    }

    const uniqueSuffix = createHash('sha256').update(`${payload.folderId}:${now}:${Math.random()}`).digest('hex').slice(0, 10);
    const categoryId = discordCategoryId ?? `icarus:${payload.folderId}:${uniqueSuffix}`;
    const existingCategories = this.store.listCategories(true);
    const position = existingCategories.length;

    const category = this.store.upsertManagedCategory({
      id: categoryId,
      icarusFolderId: null,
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
      const sourceName = formatDiscordChannelName(stratInput.side, stratInput.name);

      let discordChannelId: string | null = null;
      if (this.discord && discordCategoryId && !discordError) {
        try {
          discordChannelId = await this.discord.ensureStrategyChannel({
            discordCategoryId,
            channelName: sourceName,
            existingChannelId: null,
            position: sIdx + 1,
          });
        } catch (err) {
          discordError = err instanceof Error ? err.message : 'Discord channel sync failed';
        }
      }

      const strategyId = discordChannelId ?? `icarus:${stratInput.strategyId}:${uniqueSuffix}`;
      const orderedPages = [...stratInput.pages].sort((a, b) => a.sortIndex - b.sortIndex);
      const steps: Strategy['steps'] = [];
      const discordUploads: DiscordStepUpload[] = [];

      for (let pIdx = 0; pIdx < orderedPages.length; pIdx++) {
        const page = orderedPages[pIdx]!;
        const raw = Buffer.from(page.imageBase64, 'base64');
        const ext = page.mimeType === 'image/webp' ? 'webp' : page.mimeType === 'image/jpeg' ? 'jpg' : 'png';
        const filename = `step-${pIdx + 1}.${ext}`;
        const saved = await this.media.saveBuffer(raw, page.mimeType, filename);

        steps.push({
          id: page.pageId,
          messageIds: [page.pageId],
          notes: [],
          images: [{ attachmentId: `${page.pageId}-${saved.hash.slice(0, 12)}`, file: `images/${saved.file}` }],
        });

        discordUploads.push({
          stepKey: page.pageId,
          markdown: '',
          image: { name: filename, data: raw },
        });
      }

      let overviewDiscordMessageId: string | null = null;
      if (this.discord && discordChannelId && !discordError) {
        try {
          const synced = await this.discord.syncStrategyChannelMessages({
            discordChannelId,
            overviewMarkdown: null,
            steps: discordUploads,
          });
          overviewDiscordMessageId = synced.overviewMessageId;
          for (const step of steps) {
            const msgId = synced.stepMessageIds[step.id];
            if (msgId) {
              step.messageIds = [msgId];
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
        icarusStrategyId: null,
        side: stratInput.side,
        discordChannelId,
        overviewMarkdown: null,
        overviewDiscordMessageId,
      });

      const revision = createHash('sha256')
        .update(JSON.stringify({ id: strategyId, sourceName, overview: [], steps }))
        .digest('hex');

      const strategy: Strategy = {
        id: strategyId,
        categoryId: category.id,
        position: sIdx,
        sourceName,
        title: displayTitle(sourceName),
        tags: [stratInput.side],
        overview: [],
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

    this.store.setMeta('lastSuccessfulSync', now);

    return {
      categoryId: category.id,
      visibility: category.visibility,
      discordCategoryId: category.discordCategoryId,
      discordLineupsChannelId: category.discordLineupsChannelId,
      publishedCount: publishedStrategyIds.length,
      discordSynced: Boolean(this.discord && !discordError),
      ...(discordError ? { discordError } : {}),
    };
  }
}

export function createIcarusPublishHandler(options: {
  publishToken: string;
  service: IcarusPublishService;
}) {
  return async (req: Request, res: Response) => {
    if (!options.publishToken) {
      res.status(503).json({ error: 'Icarus publishing is not configured on this server' });
      return;
    }
    if (!verifyBearerToken(req.get('authorization'), options.publishToken)) {
      res.status(401).json({ error: 'Unauthorized publish token' });
      return;
    }
    const parsed = IcarusPublishSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid publish payload', details: parsed.error.issues.slice(0, 5) });
      return;
    }
    try {
      const result = await options.service.publishFolder(parsed.data);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected publish error';
      console.error(
        JSON.stringify({
          event: 'icarus_publish_error',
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
