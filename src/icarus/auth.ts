import type { Request } from 'express';
import { verifyBearerToken } from './publish.js';

export type ResolvedIcarusCaller =
  | { mode: 'stratdeck'; username: string }
  | { mode: 'discord-only'; username: string; guildId: string }
  | { mode: 'none'; username: string | null };

export interface ResolveCallerOptions {
  publishToken: string;
  gotrueUrl?: string;
  discordOnlyUserGuilds?: Map<string, string>;
  fetchImpl?: typeof fetch;
}

function extractGoTrueUsername(user: any): string | null {
  if (!user || typeof user !== 'object') return null;
  const meta = user.user_metadata && typeof user.user_metadata === 'object' ? user.user_metadata : {};
  for (const key of ['user_name', 'username', 'full_name', 'name']) {
    const val = meta[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim().toLowerCase();
    }
  }
  if (typeof user.email === 'string' && user.email.includes('@')) {
    const localPart = user.email.split('@')[0]?.trim().toLowerCase();
    if (localPart) return localPart;
  }
  return null;
}

/**
 * Authenticates an Icarus publish/sync request.
 * - Requires the shared build publish token (`Authorization: Bearer <token>`).
 * - If `X-Icarus-Auth: Bearer <gotrueJwt>` is provided, verifies the signed-in user
 *   against GoTrue over the private Docker network and routes:
 *     - `xeno` -> full Stratdeck + Discord sync
 *     - user in `DISCORD_ONLY_USER_GUILDS` -> Discord-only sync to their guild
 *     - anyone else -> `mode: 'none'` (hidden in UI, 403 on publish)
 * - If `X-Icarus-Auth` is absent (legacy client / unit tests), falls back to `stratdeck`.
 */
export async function resolveIcarusCaller(
  req: Request,
  options: ResolveCallerOptions,
): Promise<{ authorized: boolean; caller: ResolvedIcarusCaller }> {
  if (!verifyBearerToken(req.get('authorization'), options.publishToken)) {
    return { authorized: false, caller: { mode: 'none', username: null } };
  }

  const userAuthHeader = req.get('x-icarus-auth');
  if (!userAuthHeader) {
    return { authorized: true, caller: { mode: 'stratdeck', username: 'xeno' } };
  }

  const match = userAuthHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { authorized: true, caller: { mode: 'none', username: null } };
  }

  const gotrueUrl = (options.gotrueUrl ?? 'http://icarus-gotrue:9999').replace(/\/+$/, '');
  const fetchFn = options.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${gotrueUrl}/user`, {
      headers: { Authorization: `Bearer ${match[1]!.trim()}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return { authorized: true, caller: { mode: 'none', username: null } };
    }
    const user = await res.json();
    const username = extractGoTrueUsername(user);
    if (!username) {
      return { authorized: true, caller: { mode: 'none', username: null } };
    }
    if (username === 'xeno') {
      return { authorized: true, caller: { mode: 'stratdeck', username } };
    }
    const guildId = options.discordOnlyUserGuilds?.get(username);
    if (guildId) {
      return { authorized: true, caller: { mode: 'discord-only', username, guildId } };
    }
    return { authorized: true, caller: { mode: 'none', username } };
  } catch {
    return { authorized: true, caller: { mode: 'none', username: null } };
  }
}
