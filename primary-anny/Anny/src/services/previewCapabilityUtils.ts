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
  capabilityExpiresAt: string;
}

/**
 * Deterministic, server-secret-bound capability credential. The expiry timestamp
 * is the capability generation marker: refresh rotates it, while stop can advance
 * the session state timestamp without changing the URL's credential.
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
    identity.capabilityExpiresAt
  ].join('\u0000');
  return crypto.createHmac('sha256', secret).update(material).digest('hex');
}
