import { auth } from '../config/firebase';

export type ShareDuration = 1 | 7 | 30;
export type ShareStatus = 'active' | 'expired' | 'revoked' | 'locked';

export interface CreatedShare {
  id: string;
  code: string;
  expiresAt: string;
  fileCount: number;
}

export interface ShareSummary {
  id: string;
  code: string;
  status: ShareStatus;
  createdAt: string;
  expiresAt: string;
  files: string[];
}

export interface OpenedShare {
  ownerName: string;
  expiresAt: string;
  files: Array<{ name: string; size: number; contentType: string; available: boolean; url: string | null }>;
}

export class ShareApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ShareApiError';
    this.status = status;
  }
}

async function callShareApi<T>(payload: Record<string, unknown>): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new ShareApiError('Serveur injoignable, vérifiez la connexion', 0);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ShareApiError(typeof body?.error === 'string' ? body.error : 'Le partage a échoué', response.status);
  }
  return body as T;
}

async function ownerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new ShareApiError('Session expirée, reconnectez-vous', 401);
  return await user.getIdToken();
}

export function formatShareDate(iso: string): string {
  return new Date(iso).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
}

export function formatShareCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code;
}

export function shareUrl(id: string): string {
  return `${window.location.origin}/partage/${id}`;
}

export async function createShare(paths: string[], days: ShareDuration): Promise<CreatedShare> {
  return await callShareApi<CreatedShare>({ action: 'create', idToken: await ownerToken(), paths, days });
}

export async function listShares(): Promise<ShareSummary[]> {
  const body = await callShareApi<{ shares: ShareSummary[] }>({ action: 'list', idToken: await ownerToken() });
  return body.shares;
}

export async function revokeShare(id: string): Promise<void> {
  await callShareApi({ action: 'revoke', idToken: await ownerToken(), id });
}

export async function openShare(id: string, code: string): Promise<OpenedShare> {
  return await callShareApi<OpenedShare>({ action: 'open', id, code });
}
