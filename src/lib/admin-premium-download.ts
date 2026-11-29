import { HTTPException } from 'hono/http-exception';
import type { AppContext } from '../types';
import { requireAdminSession } from './admin-security';
import { getPremiumGame } from './premium-games';

export async function downloadAdminPremiumArchive(c: AppContext) {
  await requireAdminSession(c);
  const game = await getPremiumGame(c, c.req.param('appId')!);
  if (!game) throw new HTTPException(404, { message: 'Jogo Premium não encontrado.' });
  const object = await c.env.MERLIN_ACTIVATIONS.get(game.archiveKey);
  if (!object) throw new HTTPException(404, { message: 'O ZIP deste jogo não foi encontrado no armazenamento.' });
  // Stream the existing archive without buffering it or consuming activations.
  return new Response(object.body, { headers: {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${game.appId}.zip"`,
    'Content-Length': String(object.size),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  } });
}
