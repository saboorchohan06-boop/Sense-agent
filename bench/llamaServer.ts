// bench/llamaServer.ts
// The PC "model": llama.cpp's llama-server running the SAME files as the phone:
//   Qwen3-1.7B-Q4_K_M.gguf + senseagent-v31-lora.gguf (the fine-tune).
// This object looks like llama.rn's context to understand() in src/agent/understand.ts, so the bench
// calls the app's own function with the app's own prompt (raw text, byte-identical to training),
// grammar, n_predict and temperature.
// Start the server first (tools/s8_setup.ps1 does it):
//   llama-server -m Qwen3-1.7B-Q4_K_M.gguf --lora senseagent-v31-lora.gguf -c 2048 -t 4 --port 8080
import type { LlamaCtx } from '../src/llm/complete';

type CompletionParams = { prompt: string; n_predict?: number; temperature?: number; grammar?: string; stop?: string[] };

export type ServerInfo = { model: string; nCtx: number; build: string; lora: string };

export function serverContext(baseUrl: string): LlamaCtx {
  const url = baseUrl.replace(/\/+$/, '');
  const ctx = {
    async completion(p: CompletionParams) {
      const body: Record<string, unknown> = {
        prompt: p.prompt,
        n_predict: p.n_predict ?? 160,
        temperature: p.temperature ?? 0,
        stop: p.stop ?? [],
        stream: false,
        cache_prompt: true,
      };
      if (p.grammar) body.grammar = p.grammar;
      const res = await fetch(`${url}/completion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`llama-server answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const json: any = await res.json();
      const content: string = json?.content ?? '';
      return { content, text: content };
    },
    async stopCompletion() {
      // one request at a time; nothing to stop
    },
  };
  return ctx as unknown as LlamaCtx;
}

// Which model and add-on is the server running? Saved with every result, so a run can be checked later.
export async function serverInfo(baseUrl: string): Promise<ServerInfo> {
  const url = baseUrl.replace(/\/+$/, '');
  const health = await fetch(`${url}/health`).catch(() => null);
  if (!health || !health.ok) throw new Error(`llama-server is not answering at ${url}. Start it first (see bench/README.md).`);
  const props: any = await fetch(`${url}/props`)
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  const adapters: any = await fetch(`${url}/lora-adapters`)
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => []);
  const lora = Array.isArray(adapters) ? adapters.map((a: any) => `${a.path} (scale ${a.scale})`).join(', ') : '';
  return {
    model: String(props?.model_path ?? props?.default_generation_settings?.model ?? 'unknown'),
    nCtx: Number(props?.default_generation_settings?.n_ctx ?? props?.n_ctx ?? 0),
    build: String(props?.build_info ?? ''),
    lora: lora || 'NONE (start llama-server with --lora senseagent-v31-lora.gguf)',
  };
}
