import type { MePayload } from './auth-context';

export function workspaceRole(me: MePayload | null) {
  if (!me) return 'guest';
  if (['PLATFORM_ADMIN', 'MODERATOR', 'SUPPORT'].includes(me.user.platform_role)) return 'admin';
  return me.organizations.length ? 'employer' : 'candidate';
}

export function workspacePath(me: MePayload | null) {
  const role = workspaceRole(me);
  return role === 'guest' ? '/login' : `/${role}`;
}
