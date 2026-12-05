/**
 * The optional AI bridge: the server can route a prompt through an AI endpoint the
 * person configures themselves, so a local or hosted model can draft storyboards,
 * dialogue or inbetween poses for the film tools to use.
 *
 * The configuration is a JSON file passed with `--ai-config`:
 *
 *   {
 *     "provider": "openai-compatible",        // or "anthropic"
 *     "baseUrl": "http://127.0.0.1:11434/v1", // any OpenAI-compatible endpoint
 *     "model": "qwen3:14b",
 *     "apiKey": "..."                          // optional; stays in this file
 *   }
 *
 * The key is read from that file only, is never logged, never returned by a tool and
 * never written into a project. Nothing is sent anywhere until a person runs a tool
 * that asks for it.
 */
import {readFileSync} from 'node:fs';

export class AiBridge {
  constructor({provider, baseUrl, model, apiKey = '', headers = {}, timeout_ms = 120_000}) {
    if (!baseUrl || !model) throw new Error('The AI configuration needs a baseUrl and a model.');
    if (provider !== 'openai-compatible' && provider !== 'anthropic') {
      throw new Error(`Unknown AI provider: ${provider}. Use "openai-compatible" or "anthropic".`);
    }
    this.provider = provider;
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.model = model;
    this.#apiKey = String(apiKey ?? '');
    this.#headers = headers;
    this.timeout_ms = timeout_ms;
  }

  #apiKey;
  #headers;

  static fromFile(path) {
    return new AiBridge(JSON.parse(readFileSync(path, 'utf8')));
  }

  status() {
    return {
      configured: true,
      provider: this.provider,
      base_url: this.baseUrl,
      model: this.model,
      authenticated: Boolean(this.#apiKey),
    };
  }

  /** One completion. `{json: true}` asks for a JSON object and parses it. */
  async complete(prompt, {system = null, json = false} = {}) {
    const body = this.provider === 'anthropic'
      ? {
          model: this.model,
          max_tokens: 4096,
          system: system ?? undefined,
          messages: [{role: 'user', content: prompt}],
        }
      : {
          model: this.model,
          messages: [
            ...(system ? [{role: 'system', content: system}] : []),
            {role: 'user', content: prompt},
          ],
          ...(json ? {response_format: {type: 'json_object'}} : {}),
        };
    const url = this.provider === 'anthropic' ? `${this.baseUrl}/v1/messages` : `${this.baseUrl}/chat/completions`;
    const headers = {
      'content-type': 'application/json',
      ...this.#headers,
      ...(this.#apiKey
        ? this.provider === 'anthropic'
          ? {'x-api-key': this.#apiKey, 'anthropic-version': '2023-06-01'}
          : {authorization: `Bearer ${this.#apiKey}`}
        : {}),
    };
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeout_ms),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`The AI endpoint answered ${response.status}. ${detail.slice(0, 200)}`);
    }
    const data = await response.json();
    const text = this.provider === 'anthropic'
      ? (data.content ?? []).map(block => block.text ?? '').join('')
      : data.choices?.[0]?.message?.content ?? '';
    return json ? JSON.parse(text) : {text, model: data.model ?? this.model};
  }
}
