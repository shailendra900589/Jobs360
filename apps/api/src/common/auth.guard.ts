import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { DatabaseService } from './database.service';

export interface AuthUser {
  id: string;
  platformRole: 'USER' | 'MODERATOR' | 'SUPPORT' | 'PLATFORM_ADMIN';
  locale: 'en' | 'hi';
  status: string;
}

export function getAccessSecret(): string {
  return process.env.JWT_ACCESS_SECRET || 'dev-access-secret-change-in-production-min-32-chars';
}

export function extractTokenFromRequest(req: any): string | null {
  const authHeader = req.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.cookies?.kaamsetu_access) {
    return req.cookies.kaamsetu_access;
  }
  return null;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const token = extractTokenFromRequest(req);
    if (!token) {
      throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'Authentication required.' });
    }
    try {
      const payload = jwt.verify(token, getAccessSecret()) as { sub: string };
      const user = await this.db.oneOrNull<{
        id: string;
        platform_role: AuthUser['platformRole'];
        locale: 'en' | 'hi';
        status: string;
      }>('SELECT id, platform_role, locale, status FROM users WHERE id = $1', [payload.sub]);

      if (!user || user.status !== 'ACTIVE') {
        throw new UnauthorizedException({ code: 'ACCOUNT_INACTIVE', message: 'User account is not active.' });
      }
      req.user = {
        id: user.id,
        platformRole: user.platform_role,
        locale: user.locale,
        status: user.status,
      } satisfies AuthUser;
      return true;
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Invalid or expired access token.' });
    }
  }
}

@Injectable()
export class OptionalAuthGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const token = extractTokenFromRequest(req);
    if (!token) {
      req.user = null;
      return true;
    }
    try {
      const payload = jwt.verify(token, getAccessSecret()) as { sub: string };
      const user = await this.db.oneOrNull<{
        id: string;
        platform_role: AuthUser['platformRole'];
        locale: 'en' | 'hi';
        status: string;
      }>('SELECT id, platform_role, locale, status FROM users WHERE id = $1', [payload.sub]);
      if (user && user.status === 'ACTIVE') {
        req.user = {
          id: user.id,
          platformRole: user.platform_role,
          locale: user.locale,
          status: user.status,
        } satisfies AuthUser;
      } else {
        req.user = null;
      }
    } catch {
      req.user = null;
    }
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const user: AuthUser | undefined = req.user;
    if (!user) {
      throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'Authentication required.' });
    }
    if (!['PLATFORM_ADMIN', 'MODERATOR', 'SUPPORT'].includes(user.platformRole)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_ADMIN',
        message: 'Platform staff privileges are required for this operation.',
      });
    }
    return true;
  }
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest();
  return req.user;
});
