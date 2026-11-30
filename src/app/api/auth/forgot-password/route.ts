import type { NextRequest } from 'next/server';
import { ok, route } from '@/lib/http/response';
import { extractSessionMeta } from '@/lib/auth/session-meta';
import { AuthService } from '@/services/internal/auth/auth';
import { forgotPasswordSchema } from '@/schemas/auth.schema';

export const POST = route(async (request: NextRequest) => {
  const body = forgotPasswordSchema.parse(await request.json());
  await AuthService.forgotPassword(body.email, extractSessionMeta(request.headers).ip);
  return ok({ message: 'If an account exists, a reset code has been sent.' });
});
