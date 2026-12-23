export interface RuntimeHardwareSnapshot {
  totalRamGb: number;
  availableRamGb: number;
  logicalCores: number;
}

export interface AdaptiveHardwareProfile extends RuntimeHardwareSnapshot {
  tier: 'LEGACY' | 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'ULTRA';
  reservedRamGb: number;
  usableRamBudgetGb: number;
  maxParallelTasks: number;
}

export interface LocalModelMemoryInfo {
  name: string;
  size?: number;
  details?: {
    parameter_size?: string;
    quantization_level?: string;
  };
}

function finitePositive(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Read a host snapshot supplied by the server, or conservative browser hints. */
export function readRuntimeHardwareSnapshot(): RuntimeHardwareSnapshot {
  const env = typeof process !== 'undefined' ? process.env : undefined;
  const envTotal = finitePositive(env?.ANNY_HARDWARE_TOTAL_RAM_GB);
  const envAvailable = finitePositive(env?.ANNY_HARDWARE_AVAILABLE_RAM_GB);
  const envCores = finitePositive(env?.ANNY_HARDWARE_LOGICAL_CORES);

  if (envTotal && envAvailable && envCores) {
    return {
      totalRamGb: envTotal,
      availableRamGb: Math.min(envTotal, envAvailable),
      logicalCores: Math.max(1, Math.floor(envCores)),
    };
  }

  const nav = typeof navigator !== 'undefined' ? navigator as Navigator & { deviceMemory?: number } : undefined;
  const browserRam = finitePositive(nav?.deviceMemory) || 4;
  const browserCores = finitePositive(nav?.hardwareConcurrency) || 2;
  return {
    totalRamGb: browserRam,
    // Browser APIs do not expose live free RAM. Keep a conservative headroom estimate.
    availableRamGb: browserRam * 0.65,
    logicalCores: Math.max(1, Math.floor(browserCores)),
  };
}

export function buildAdaptiveHardwareProfile(snapshot: RuntimeHardwareSnapshot): AdaptiveHardwareProfile {
  const total = Math.max(0, snapshot.totalRamGb);
  const available = Math.max(0, Math.min(total, snapshot.availableRamGb));
  const cores = Math.max(1, Math.floor(snapshot.logicalCores));
  const reserve = Math.max(1.5, Math.min(4, total * 0.2));
  const budget = Math.max(0, Math.min(total - reserve, available - 1));

  let tier: AdaptiveHardwareProfile['tier'];
  if (total < 4 || cores < 2) tier = 'LEGACY';
  else if (budget < 2) tier = 'MINIMAL';
  else if (budget < 4) tier = 'LOW';
  else if (budget < 8) tier = 'MEDIUM';
  else if (budget < 16) tier = 'HIGH';
  else tier = 'ULTRA';

  let maxParallelTasks = Math.max(1, Math.min(4, cores - 1));
  if (budget < 4) maxParallelTasks = 1;

  return {
    totalRamGb: Number(total.toFixed(2)),
    availableRamGb: Number(available.toFixed(2)),
    logicalCores: cores,
    tier,
    reservedRamGb: Number(reserve.toFixed(2)),
    usableRamBudgetGb: Number(budget.toFixed(2)),
    maxParallelTasks,
  };
}

/**
 * Estimate peak inference RAM conservatively. Prefer the actual local model file
 * size returned by Ollama; use parameter count and quantization only if size is
 * unavailable. Unknown models receive a conservative 8 GB estimate.
 */
export function estimateLocalModelRamGb(model: LocalModelMemoryInfo): number {
  const sizeBytes = finitePositive(model.size);
  if (sizeBytes) {
    return Number((Math.max(0.5, sizeBytes / (1024 ** 3)) * 1.35 + 1.0).toFixed(2));
  }

  const parameterText = model.details?.parameter_size || model.name;
  const match = String(parameterText).match(/(\d+(?:\.\d+)?)\s*B\b/i);
  if (!match) return 8;

  const parameters = Number(match[1]);
  const quant = String(model.details?.quantization_level || '').toUpperCase();
  const multiplier = quant.includes('Q4') ? 0.85
    : quant.includes('Q5') ? 0.95
    : quant.includes('Q6') ? 1.05
    : quant.includes('Q8') ? 1.25
    : 1.1;
  return Number((parameters * multiplier + 1.5).toFixed(2));
}

export function filterLocalModelsByBudget<T extends LocalModelMemoryInfo>(
  models: T[],
  usableRamBudgetGb: number
): T[] {
  return models.filter(model => estimateLocalModelRamGb(model) <= usableRamBudgetGb);
}

export function getAdaptiveHardwareProfile(): AdaptiveHardwareProfile {
  return buildAdaptiveHardwareProfile(readRuntimeHardwareSnapshot());
}
