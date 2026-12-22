import crypto from 'node:crypto';
import { isStrongSecuritySecret } from './envConfigService';

export const PREVIEW_CAPABILITY_TTL_MS = 24 * 60 * 60 * 1000;

export function defaultPreviewCapabilityExpiry(updatedAt: string): string {
  const updatedAtMs = Date.parse(updatedAt);
  if (!Number.isFinite(updatedAtMs)) throw new Error('INVALID_PREVIEW_UPDATED_AT');
  return new Date(updatedAtMs + PREVIEW_CAPABILITY_TTL_MS).toISOString();
}

export interface PreviewCapabilityIdentity {
  previewId: string;
  projectId: string;
  ownerUserId: string;
  updatedAt: string;
}

/**
 * Deterministic, server-secret-bound capability credential. Only the stable
 * session identity and update timestamp are inputs; no raw token is persisted.
 */
export function derivePreviewCapabilityToken(
  secret: string,
  identity: PreviewCapabilityIdentity
): string {
  if (!isStrongSecuritySecret(secret)) {
    throw new Error('PREVIEW_CAPABILITY_SECRET_UNAVAILABLE');
  }
  const material = [
    identity.previewId,
    identity.projectId,
    identity.ownerUserId,
    identity.updatedAt
  ].join('\u0000');
  return crypto.createHmac('sha256', secret).update(material).digest('hex');
}
