import {
  ChannelType,
  PermissionFlagsBits as P,
  type CategoryChannel,
  type Guild,
  type TextChannel,
} from 'discord.js';
import { randomBytes } from 'node:crypto';
import type { CategoryVisibility } from '../core/types.js';
import type { DiscordAdminBridge } from '../server/app.js';
import type { DiscordClient } from './client.js';

export interface DiscordStepUpload {
  stepKey: string;
  markdown: string;
  image?: { name: string; data: Buffer };
}

export interface DiscordPublisher extends DiscordAdminBridge {
  ensureCategory(input: {
    name: string;
    existingDiscordCategoryId: string | null;
    visibility: CategoryVisibility;
    guildId?: string;
  }): Promise<string>;
  ensureLineupsChannel(input: {
    discordCategoryId: string;
    existingChannelId: string | null;
    guildId?: string;
  }): Promise<string>;
  ensureStrategyChannel(input: {
    discordCategoryId: string;
    channelName: string;
    existingChannelId: string | null;
    position: number;
    guildId?: string;
  }): Promise<string>;
  syncStrategyChannelMessages(input: {
    discordChannelId: string;
    overviewMarkdown: string | null;
    steps: DiscordStepUpload[];
    guildId?: string;
  }): Promise<{
    overviewMessageId: string | null;
    stepMessageIds: Record<string, string>;
  }>;
  readChannelOpeningNote?(discordChannelId: string, guildId?: string): Promise<string | null>;
  categoryExists?(discordCategoryId: string, guildId?: string): Promise<boolean>;
  deleteChannel(discordChannelId: string, guildId?: string): Promise<void>;
}

const BOT_OVERWRITE_PERMISSIONS =
  P.ViewChannel |
  P.ManageChannels |
  P.SendMessages |
  P.AttachFiles |
  P.EmbedLinks |
  P.ReadMessageHistory |
  P.ManageMessages;

const NO_MENTIONS = { parse: [], users: [], roles: [], repliedUser: false } as const;
const PRIVATE_PREFIX = '<<Private>> ';

export function stripPrivatePrefix(name: string): string {
  return name.replace(/^<<Private>>\s*/i, '').trim();
}

export function formatDiscordCategoryName(name: string, visibility: CategoryVisibility): string {
  const clean = stripPrivatePrefix(name);
  return (visibility === 'private' ? `${PRIVATE_PREFIX}${clean}` : clean).slice(0, 100);
}

function makeNonce(): string {
  // Discord nonces must be <= 25 chars
  return randomBytes(12).toString('hex');
}

function splitContent(text: string, maxLen = 1950): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxLen) {
    let cut = remaining.lastIndexOf('\n', maxLen);
    if (cut < maxLen / 2) cut = maxLen;
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

/**
 * Discord write/management engine adapted from discord-personal-bot's Discord class.
 * Handles private/visible category overwrites, default #lineups creation, att-/def-
 * strategy channels, and safe in-place note updates.
 */
export class DiscordWriter implements DiscordPublisher {
  constructor(private readonly discord: DiscordClient) {}

  private async getGuild(guildId?: string): Promise<Guild> {
    return this.discord.guild(guildId);
  }

  private async privateOverwrites(guild: Guild) {
    const me = guild.members.me ?? (await guild.members.fetchMe());
    // Deny @everyone ViewChannel, explicitly allow the bot member so it never locks itself out.
    // Server owner always retains access regardless of overwrites.
    return [
      { id: guild.id, type: 0, allow: 0n, deny: P.ViewChannel },
      { id: me.id, type: 1, allow: BOT_OVERWRITE_PERMISSIONS, deny: 0n },
    ];
  }

  async categoryExists(discordCategoryId: string, guildId?: string): Promise<boolean> {
    const guild = await this.getGuild(guildId);
    const existing = await guild.channels.fetch(discordCategoryId).catch(() => null);
    return Boolean(existing && existing.type === ChannelType.GuildCategory);
  }

  async ensureCategory(input: {
    name: string;
    existingDiscordCategoryId: string | null;
    visibility: CategoryVisibility;
    guildId?: string;
  }): Promise<string> {
    const guild = await this.getGuild(input.guildId);
    const targetName = formatDiscordCategoryName(input.name, input.visibility);
    if (input.existingDiscordCategoryId) {
      const existing = await guild.channels.fetch(input.existingDiscordCategoryId).catch(() => null);
      if (existing && existing.type === ChannelType.GuildCategory) {
        if (existing.name !== targetName) {
          await existing.setName(targetName, 'Stratdeck sync');
        }
        return existing.id;
      }
    }

    const permissionOverwrites =
      input.visibility === 'private' ? await this.privateOverwrites(guild) : [];
    const created = await guild.channels.create({
      name: targetName,
      type: ChannelType.GuildCategory,
      permissionOverwrites,
      reason: 'Stratdeck Icarus publish',
    });
    return created.id;
  }

  async setCategoryVisibility(discordCategoryId: string, visibility: CategoryVisibility): Promise<void> {
    const guild = await this.getGuild();
    const channel = await guild.channels.fetch(discordCategoryId).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildCategory) {
      throw new Error('Discord category not found');
    }
    const category = channel as CategoryChannel;
    const overwrites = visibility === 'private' ? await this.privateOverwrites(guild) : [];
    await category.permissionOverwrites.set(overwrites, `Stratdeck visibility: ${visibility}`);

    const targetName = formatDiscordCategoryName(category.name, visibility);
    if (category.name !== targetName) {
      await category.setName(targetName, `Stratdeck visibility: ${visibility}`);
    }

    // Sync child channels so they inherit the updated category visibility.
    const allChannels = await guild.channels.fetch();
    for (const child of allChannels.values()) {
      if (child && child.parentId === category.id && 'lockPermissions' in child) {
        await child.lockPermissions().catch(() => undefined);
      }
    }
  }

  async ensureLineupsChannel(input: {
    discordCategoryId: string;
    existingChannelId: string | null;
    guildId?: string;
  }): Promise<string> {
    const guild = await this.getGuild(input.guildId);
    if (input.existingChannelId) {
      const existing = await guild.channels.fetch(input.existingChannelId).catch(() => null);
      if (existing && existing.type === ChannelType.GuildText && existing.parentId === input.discordCategoryId) {
        return existing.id;
      }
    }
    const all = await guild.channels.fetch();
    const byName = [...all.values()].find(
      c => c?.type === ChannelType.GuildText && c.parentId === input.discordCategoryId && c.name.toLowerCase() === 'lineups',
    );
    if (byName) return byName.id;

    const created = await guild.channels.create({
      name: 'lineups',
      type: ChannelType.GuildText,
      parent: input.discordCategoryId,
      reason: 'Stratdeck default lineups channel',
    });
    await created.lockPermissions().catch(() => undefined);
    return created.id;
  }

  async ensureStrategyChannel(input: {
    discordCategoryId: string;
    channelName: string;
    existingChannelId: string | null;
    position: number;
    guildId?: string;
  }): Promise<string> {
    const guild = await this.getGuild(input.guildId);
    const safeName = input.channelName.slice(0, 100);
    if (input.existingChannelId) {
      const existing = await guild.channels.fetch(input.existingChannelId).catch(() => null);
      if (existing && existing.type === ChannelType.GuildText) {
        if (existing.name !== safeName || existing.parentId !== input.discordCategoryId) {
          await existing.edit({
            name: safeName,
            parent: input.discordCategoryId,
            reason: 'Stratdeck Icarus publish',
          });
          await existing.lockPermissions().catch(() => undefined);
        }
        return existing.id;
      }
    }

    const created = await guild.channels.create({
      name: safeName,
      type: ChannelType.GuildText,
      parent: input.discordCategoryId,
      position: input.position,
      reason: 'Stratdeck Icarus publish',
    });
    await created.lockPermissions().catch(() => undefined);
    return created.id;
  }

  async readChannelOpeningNote(discordChannelId: string, guildId?: string): Promise<string | null> {
    const guild = await this.getGuild(guildId);
    const fetched = await guild.channels.fetch(discordChannelId).catch(() => null);
    if (!fetched || fetched.type !== ChannelType.GuildText) return null;
    const channel = fetched as TextChannel;
    const messages = await channel.messages.fetch({ limit: 50 }).catch(() => null);
    if (!messages || messages.size === 0) return null;
    const oldest = [...messages.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp)[0];
    if (!oldest || oldest.attachments.size > 0) return null;
    const text = oldest.content.trim();
    if (!text || text.toLowerCase() === 'notes') return null;
    return text;
  }

  async syncStrategyChannelMessages(input: {
    discordChannelId: string;
    overviewMarkdown: string | null;
    steps: DiscordStepUpload[];
    guildId?: string;
  }): Promise<{
    overviewMessageId: string | null;
    stepMessageIds: Record<string, string>;
  }> {
    const guild = await this.getGuild(input.guildId);
    const fetched = await guild.channels.fetch(input.discordChannelId).catch(() => null);
    if (!fetched || fetched.type !== ChannelType.GuildText) {
      throw new Error('Discord strategy channel not found');
    }
    const channel = fetched as TextChannel;
    const me = guild.members.me ?? (await guild.members.fetchMe());

    // Remove previous bot-authored messages in this managed strategy channel so steps stay in order.
    const existing = await channel.messages.fetch({ limit: 100 });
    for (const msg of existing.values()) {
      if (msg.author.id === me.id) {
        await msg.delete().catch(() => undefined);
      }
    }

    // First message is always the Notes slot ("Notes" placeholder when empty)
    let overviewMessageId: string | null = null;
    const overview = input.overviewMarkdown?.trim() || 'Notes';
    const parts = splitContent(overview);
    for (let i = 0; i < parts.length; i++) {
      const sent = await channel.send({
        content: parts[i],
        allowedMentions: NO_MENTIONS,
        nonce: makeNonce(),
        enforceNonce: true,
      });
      if (i === 0) overviewMessageId = sent.id;
    }

    // Each page message starts with its 1-based page number ("1", "2", ...), followed by any step notes
    const stepMessageIds: Record<string, string> = {};
    for (let i = 0; i < input.steps.length; i++) {
      const step = input.steps[i]!;
      const pageNum = i + 1;
      const text = step.markdown.trim();
      const content = text ? `${pageNum}\n${text}`.slice(0, 1950) : String(pageNum);
      const sent = await channel.send({
        content,
        files: step.image ? [{ attachment: step.image.data, name: step.image.name }] : [],
        allowedMentions: NO_MENTIONS,
        nonce: makeNonce(),
        enforceNonce: true,
      });
      stepMessageIds[step.stepKey] = sent.id;
    }

    return { overviewMessageId, stepMessageIds };
  }

  async updateNoteMessage(input: {
    discordChannelId: string;
    discordMessageId: string | null;
    markdown: string;
    target?: 'overview' | 'step';
    stepNumber?: number;
  }): Promise<{ messageId: string | null }> {
    const guild = await this.getGuild();
    const fetched = await guild.channels.fetch(input.discordChannelId).catch(() => null);
    if (!fetched || fetched.type !== ChannelType.GuildText) {
      throw new Error('Discord channel not found');
    }
    const channel = fetched as TextChannel;
    const trimmed = input.markdown.trim();
    const content =
      input.target === 'overview'
        ? (trimmed || 'Notes').slice(0, 1950)
        : input.target === 'step' && input.stepNumber !== undefined
          ? (trimmed ? `${input.stepNumber}\n${trimmed}` : String(input.stepNumber)).slice(0, 1950)
          : trimmed.slice(0, 1950);

    if (input.discordMessageId) {
      const msg = await channel.messages.fetch(input.discordMessageId).catch(() => null);
      if (msg) {
        if (!content && msg.attachments.size === 0) {
          await msg.delete();
          return { messageId: null };
        }
        await msg.edit({
          content,
          allowedMentions: NO_MENTIONS,
        });
        return { messageId: msg.id };
      }
    }

    if (!content) return { messageId: null };
    const sent = await channel.send({
      content,
      allowedMentions: NO_MENTIONS,
      nonce: makeNonce(),
      enforceNonce: true,
    });
    return { messageId: sent.id };
  }

  async deleteCategoryWithChannels(discordCategoryId: string): Promise<void> {
    const guild = await this.getGuild();
    const allChannels = await guild.channels.fetch();
    // Delete child channels before the parent category (borrowed from discord-personal-bot)
    for (const child of allChannels.values()) {
      if (child && child.parentId === discordCategoryId) {
        await child.delete('Stratdeck admin delete');
      }
    }
    const category = allChannels.get(discordCategoryId) ?? (await guild.channels.fetch(discordCategoryId).catch(() => null));
    if (category) {
      await category.delete('Stratdeck admin delete');
    }
  }

  async deleteChannel(discordChannelId: string, guildId?: string): Promise<void> {
    const guild = await this.getGuild(guildId);
    const channel = await guild.channels.fetch(discordChannelId).catch(() => null);
    if (channel) {
      await channel.delete('Stratdeck admin delete');
    }
  }
}
