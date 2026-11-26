// bench/llamaServer.ts
// The PC "planner": llama.cpp's llama-server running the SAME model file (Qwen3-1.7B-Q4_K_M.gguf)
// as the phone. This object looks like llama.rn's context to runCommand() in src/llm/complete.ts,
// so the bench calls the app's own function with the app's own prompt, grammar and settings:
//   messages (system prompt + text), n_predict 128, temperature 0, the model's chat template
//   (jinja), thinking off, and the B3 grammar.
// Start the server first (tools/s8_setup.ps1 does it):
//   llama-server -m Qwen3-1.7B-Q4_K_M.gguf -c 1024 -t 4 --jinja --port 8080
import type { LlamaCtx } from '../src/llm/complete';

type CompletionParams = {
  messages: { role: string; content: string }[];
  n_predict?: number;
  temperature?: number;
  jinja?: boolean;
  enable_thinking?: boolean;
  grammar?: string;
};

export type ServerInfo = { model: string; nCtx: number; build: string };

export function serverContext(baseUrl: string): LlamaCtx {
  const url = baseUrl.replace(/\/+$/, '');
  const ctx = {
    async completion(p: CompletionParams) {
      const body: Record<string, unknown> = {
        messages: p.messages,
        max_tokens: p.n_predict ?? 128,
        temperature: p.temperature ?? 0,
        stream: false,
        cache_prompt: true, // reuse the system prompt between calls (speed only; same answer)
        chat_template_kwargs: { enable_thinking: p.enable_thinking ?? false },
      };
      if (p.grammar) body.grammar = p.grammar;
      const res = await fetch(`${url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`llama-server answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const json: any = await res.json();
      const content: string = json?.choices?.[0]?.message?.content ?? '';
      const t = json?.timings ?? {};
      return {
        content,
        text: content,
        timings: { prompt_n: t.prompt_n ?? 0, cache_n: t.cache_n ?? 0, predicted_n: t.predicted_n ?? 0 },
      };
    },
    async stopCompletion() {
      // one request at a time; nothing to stop
    },
  };
  return ctx as unknown as LlamaCtx;
}

// Which model and settings is the server running? Saved with every result, so a run can be checked later.
export async function serverInfo(baseUrl: string): Promise<ServerInfo> {
  const url = baseUrl.replace(/\/+$/, '');
  const health = await fetch(`${url}/health`).catch(() => null);
  if (!health || !health.ok) throw new Error(`llama-server is not answering at ${url}. Start it first (see bench/README.md).`);
  const props: any = await fetch(`${url}/props`)
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  return {
    model: String(props?.model_path ?? props?.default_generation_settings?.model ?? 'unknown'),
    nCtx: Number(props?.default_generation_settings?.n_ctx ?? props?.n_ctx ?? 0),
    build: String(props?.build_info ?? ''),
  };
}
