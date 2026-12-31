import axios from 'axios';
import { envConfigService } from './envConfigService';
import { estimateLocalModelRamGb, filterLocalModelsByBudget, getAdaptiveHardwareProfile } from './adaptiveHardwareProfile';

export interface OllamaModelInfo {
  name: string;
  modified_at?: string;
  size?: number;
  digest?: string;
  details?: {
    format?: string;
    family?: string;
    families?: string[];
    parameter_size?: string;
    quantization_level?: string;
  };
}

export interface OllamaDiscoveryResult {
  reachable: boolean;
  activeEndpoint?: string;
  discoveredModels: OllamaModelInfo[];
  chatModels?: string[];
  inferenceTestPassed: boolean;
  latencyMs: number;
  error?: string;
}

export function isTrustedLanOllamaEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(String(endpoint || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (isLocalOllamaEndpoint(endpoint) || host.endsWith('.local')) return true;

    const octets = host.split('.').map(part => Number(part));
    if (octets.length === 4 && octets.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) {
      const [a, b] = octets;
      return a === 10 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 169 && b === 254);
    }

    return host.includes(':') && (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:'));
  } catch {
    return false;
  }
}

export function isLocalOllamaEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(String(endpoint || '').trim());
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return ['localhost', '127.0.0.1', '::1'].includes(host);
  } catch {
    return false;
  }
}

export function isOllamaChatModel(modelName: string): boolean {
  const name = String(modelName || '').toLowerCase();
  return Boolean(name) && !/(embed|embedding|rerank|reranker|whisper|asr|clip|tts|text-to-speech|speech)/.test(name);
}

export class OllamaDiscoveryService {
  private static instance: OllamaDiscoveryService;
  private lastDiscovery: OllamaDiscoveryResult | null = null;
  private lastDiscoveryAt = 0;

  public static getInstance(): OllamaDiscoveryService {
    if (!OllamaDiscoveryService.instance) {
      OllamaDiscoveryService.instance = new OllamaDiscoveryService();
    }
    return OllamaDiscoveryService.instance;
  }

  public getLastDiscovery(maxAgeMs = 300_000): OllamaDiscoveryResult | null {
    if (!this.lastDiscovery || Date.now() - this.lastDiscoveryAt > maxAgeMs) return null;
    return this.lastDiscovery;
  }

  public invalidateDiscovery(): void {
    this.lastDiscoveryAt = 0;
  }

  /**
   * Discover and test Ollama across candidates:
   * 1. Environment OLLAMA_BASE_URL (or process.env)
   * 2. Localhost defaults (http://127.0.0.1:11434, http://localhost:11434)
   */
  public async discoverAndTest(): Promise<OllamaDiscoveryResult> {
    const config = envConfigService.getConfig();
    const allowRemoteEndpoint = typeof process !== 'undefined' && process.env?.ANNY_ALLOW_LAN_OLLAMA === 'true';
    const configuredEndpoint = config.ollamaBaseUrl &&
      (isLocalOllamaEndpoint(config.ollamaBaseUrl) || (allowRemoteEndpoint && isTrustedLanOllamaEndpoint(config.ollamaBaseUrl)))
      ? config.ollamaBaseUrl
      : '';
    const candidateEndpoints = Array.from(new Set([
      configuredEndpoint,
      'http://127.0.0.1:11434',
      'http://localhost:11434'
    ])).filter(Boolean).map(endpoint => endpoint.replace(/\/+$/, ''));

    for (const endpoint of candidateEndpoints) {
      const startTime = Date.now();
      try {
        const tagsRes = await axios.get(`${endpoint}/api/tags`, { timeout: 2500 });
        if (tagsRes.status === 200 && tagsRes.data) {
          const rawModels: any[] = tagsRes.data.models || [];
          const discoveredModels: OllamaModelInfo[] = rawModels
            .filter((model) => typeof model?.name === 'string' && model.name.trim().length > 0)
            .map((m) => ({
              name: m.name.trim(),
              modified_at: m.modified_at,
              size: m.size,
              digest: m.digest,
              details: m.details
            }));

          const chatModels = discoveredModels.filter(model => isOllamaChatModel(model.name));
          const hardware = getAdaptiveHardwareProfile();
          const eligibleChatModels = filterLocalModelsByBudget(chatModels, hardware.usableRamBudgetGb)
            .sort((a, b) => estimateLocalModelRamGb(a) - estimateLocalModelRamGb(b));
          let inferencePassed = false;
          // Probe the smallest installed model that fits current safe RAM; never
          // risk OOM by blindly testing the first (possibly largest) model tag.
          if (eligibleChatModels.length > 0) {
            try {
              const testModel = eligibleChatModels[0].name;
              const chatRes = await axios.post(`${endpoint}/api/chat`, {
                model: testModel,
                messages: [{ role: 'user', content: 'Return the number 42.' }],
                stream: false
              }, { timeout: 30_000 });
              if (typeof chatRes.data?.message?.content === 'string' && chatRes.data.message.content.trim()) {
                inferencePassed = true;
              }
            } catch (_e) {
              inferencePassed = false;
            }
          }

          const latencyMs = Date.now() - startTime;
          this.lastDiscovery = {
            reachable: true,
            activeEndpoint: endpoint,
            discoveredModels,
            chatModels: chatModels.map(model => model.name),
            inferenceTestPassed: inferencePassed,
            latencyMs,
            ...(!inferencePassed
              ? { error: discoveredModels.length === 0
                  ? 'Ollama is reachable, but no local models are installed.'
                  : chatModels.length === 0
                    ? 'Ollama is reachable, but only embedding/reranking or non-chat models are installed.'
                    : eligibleChatModels.length === 0
                      ? `Ollama is reachable, but no installed chat model fits the current safe RAM budget (${hardware.usableRamBudgetGb} GB).`
                      : 'Ollama endpoint is reachable, but the smallest eligible local chat model did not complete the inference probe.' }
              : {})
          };
          this.lastDiscoveryAt = Date.now();
          return this.lastDiscovery;
        }
      } catch (err: any) {
        // Continue checking candidates
      }
    }

    this.lastDiscovery = {
      reachable: false,
      discoveredModels: [],
      chatModels: [],
      inferenceTestPassed: false,
      latencyMs: 0,
      error: 'Ollama endpoint unreachable on loopback. Remote/LAN Ollama endpoints are blocked by default; set ANNY_ALLOW_LAN_OLLAMA=true only for a private LAN host.'
    };
    this.lastDiscoveryAt = Date.now();
    return this.lastDiscovery;
  }
}

export const ollamaDiscoveryService = OllamaDiscoveryService.getInstance();

export interface OllamaResponse {
  model: string;
  created_at: string;
  response: string;
  done: boolean;
}

/**
 * Checks if local Ollama instance is reachable
 */
export async function checkOllama(host: string = "http://localhost:11434"): Promise<boolean> {
  const allowRemote = typeof process !== 'undefined' && process.env?.ANNY_ALLOW_LAN_OLLAMA === 'true';
  if (!isLocalOllamaEndpoint(host) && !(allowRemote && isTrustedLanOllamaEndpoint(host))) return false;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2000); // 2s timeout

  try {
    const response = await fetch(`${host}/api/tags`, { 
      method: "GET",
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    return response.ok;
  } catch (e) {
    clearTimeout(timeoutId);
    // Silent fail for the periodic check to avoid console noise
    return false;
  }
}

/**
 * Streams generation from local Ollama instance
 */
export async function* chatOllamaStream(
  prompt: string,
  model: string = "llama3.2",
  systemPrompt?: string,
  host: string = "http://localhost:11434"
) {
  const allowRemote = typeof process !== 'undefined' && process.env?.ANNY_ALLOW_LAN_OLLAMA === 'true';
  if (!isLocalOllamaEndpoint(host) && !(allowRemote && isTrustedLanOllamaEndpoint(host))) {
    throw new Error('OFFLINE_UNAVAILABLE: Remote Ollama endpoints are blocked by default.');
  }
  const payload = {
    model: model,
    prompt: prompt,
    stream: true,
    system: systemPrompt,
    options: {
      temperature: 0.7,
      num_predict: 1024,
    }
  };

  try {
    const response = await fetch(`${host}/api/generate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.body) throw new Error("No response body from Ollama");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const json = JSON.parse(line) as OllamaResponse;
          if (json.response) yield json.response;
        } catch (e) {
          console.error("Error parsing Ollama stream chunk:", e);
        }
      }
    }
  } catch (e) {
    console.error("Ollama connection failed:", e);
    throw new Error("LOCAL_ENGINE_DISCONNECTED: Ensure Ollama is running on reachable endpoint");
  }
}

