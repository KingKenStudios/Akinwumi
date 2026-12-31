export type ExecutionMode = 'LOCAL_FIRST' | 'OFFLINE_ONLY' | 'ONLINE' | 'AUTO';

export const DEFAULT_EXECUTION_MODE: ExecutionMode = 'OFFLINE_ONLY';

/**
 * Unknown or legacy mode values fail closed to OFFLINE_ONLY.
 * Online modes require an explicit, valid operator setting.
 */
export function resolveExecutionMode(value: unknown): ExecutionMode {
  const normalized = String(value ?? '').trim().toUpperCase();
  if (
    normalized === 'LOCAL_FIRST' ||
    normalized === 'OFFLINE_ONLY' ||
    normalized === 'ONLINE' ||
    normalized === 'AUTO'
  ) {
    return normalized;
  }
  return DEFAULT_EXECUTION_MODE;
}
