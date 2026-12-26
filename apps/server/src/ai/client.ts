import { GoogleGenAI } from '@google/genai';
import type { AppConfig } from '../config.ts';
import type { LlmModerationClassifier } from '../moderation/index.ts';

export interface GenerateTextOptions {
  systemInstruction: string;
  prompt: string;
  timeoutMs?: number;
  maxChars?: number;
}

export interface GenerateJsonOptions {
  systemInstruction: string;
  prompt: string;
  schema: Record<string, unknown>;
  timeoutMs?: number;
}

export interface AiTextClient {
  hasProvider(): boolean;
  generateText(opts: GenerateTextOptions): Promise<string | null>;
  generateJson(opts: GenerateJsonOptions): Promise<unknown | null>;
}

const DEPRECATED_MODEL_PREFIXES = ['gemini-1.5-', 'gemini-2.0-', 'gemini-pro'];

function resolveGeminiModel(raw?: string): string {
  const trimmed = raw?.trim();
  if (!trimmed) return 'gemini-helium';
  if (DEPRECATED_MODEL_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return 'gemini-helium';
  }
  return trimmed;
}

function utcDayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export class AiBudgetTracker {
  private readonly dailyLimit: number;
  private day = utcDayKey();
  private readonly used = new Map<string, number>();

  constructor(dailyLimit = 200) {
    this.dailyLimit = Math.max(0, dailyLimit);
  }

  private rollDay(now: number): void {
    const today = utcDayKey(now);
    if (today !== this.day) {
      this.day = today;
      this.used.clear();
    }
  }

  tryConsume(provider: string, now = Date.now()): boolean {
    if (this.dailyLimit <= 0) return false;
    this.rollDay(now);
    const current = this.used.get(provider) ?? 0;
    if (current >= this.dailyLimit) return false;
    this.used.set(provider, current + 1);
    return true;
  }

  getUsed(provider: string, now = Date.now()): number {
    this.rollDay(now);
    return this.used.get(provider) ?? 0;
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('AI_TIMEOUT')), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function extractJsonObject(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

interface OpenAiCompatConfig {
  name: 'groq' | 'openrouter';
  apiKey: string;
  model: string;
  endpoint: string;
}

async function callOpenAiCompat(
  cfg: OpenAiCompatConfig,
  systemInstruction: string,
  prompt: string,
  timeoutMs: number,
  expectJson: boolean,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  try {
    const body: Record<string, unknown> = {
      model: cfg.model,
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: prompt },
      ],
      max_tokens: 240,
    };
    if (expectJson) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(cfg.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content?.trim();
    return text ? text : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function createAiClient(config: Partial<AppConfig>): AiTextClient {
  const budget = new AiBudgetTracker(config.AI_DAILY_BUDGET_PER_PROVIDER ?? 200);
  const geminiKey = config.GEMINI_API_KEY?.trim() || undefined;
  const geminiModel = resolveGeminiModel(config.GEMINI_MODEL);
  const gemini = geminiKey
    ? new GoogleGenAI({
        apiKey: geminiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      })
    : null;

  const fallbackProviders: OpenAiCompatConfig[] = [];
  if (config.GROQ_API_KEY?.trim() && config.GROQ_MODEL?.trim()) {
    fallbackProviders.push({
      name: 'groq',
      apiKey: config.GROQ_API_KEY.trim(),
      model: config.GROQ_MODEL.trim(),
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    });
  }
  if (config.OPENROUTER_API_KEY?.trim() && config.OPENROUTER_MODEL?.trim()) {
    fallbackProviders.push({
      name: 'openrouter',
      apiKey: config.OPENROUTER_API_KEY.trim(),
      model: config.OPENROUTER_MODEL.trim(),
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    });
  }

  const runGemini = async (
    opts: {
      systemInstruction: string;
      prompt: string;
      timeoutMs: number;
      schema?: Record<string, unknown>;
    },
  ): Promise<string | null> => {
    if (!gemini || !budget.tryConsume('gemini')) return null;

    try {
      const generationConfig =
        geminiModel === 'gemini-helium' || geminiModel === 'gemini-3.5-flash-lite'
          ? { thinking_level: 'minimal' as const }
          : geminiModel.startsWith('gemini-4-')
            ? { thinking_level: 'low' as const }
            : undefined;

      const interaction = await withTimeout(
        gemini.interactions.create({
          model: geminiModel,
          input: opts.prompt,
          system_instruction: opts.systemInstruction,
          ...(generationConfig ? { generation_config: generationConfig } : {}),
          store: false,
          ...(opts.schema
            ? {
                response_format: {
                  type: 'text' as const,
                  mime_type: 'application/json',
                  schema: opts.schema,
                },
              }
            : {}),
        }),
        opts.timeoutMs,
      );

      const text = interaction.output_text?.trim();
      return text ? text : null;
    } catch {
      return null;
    }
  };

  return {
    hasProvider(): boolean {
      return Boolean(gemini || fallbackProviders.length > 0);
    },

    async generateText(opts: GenerateTextOptions): Promise<string | null> {
      const timeoutMs = opts.timeoutMs ?? 4000;
      const fromGemini = await runGemini({
        systemInstruction: opts.systemInstruction,
        prompt: opts.prompt,
        timeoutMs,
      });
      if (fromGemini) {
        return opts.maxChars ? fromGemini.slice(0, opts.maxChars) : fromGemini;
      }

      for (const provider of fallbackProviders) {
        if (!budget.tryConsume(provider.name)) continue;
        const text = await callOpenAiCompat(
          provider,
          opts.systemInstruction,
          opts.prompt,
          timeoutMs,
          false,
        );
        if (text) {
          return opts.maxChars ? text.slice(0, opts.maxChars) : text;
        }
      }

      return null;
    },

    async generateJson(opts: GenerateJsonOptions): Promise<unknown | null> {
      const timeoutMs = opts.timeoutMs ?? 4000;
      const fromGemini = await runGemini({
        systemInstruction: opts.systemInstruction,
        prompt: opts.prompt,
        timeoutMs,
        schema: opts.schema,
      });
      if (fromGemini) {
        const parsed = extractJsonObject(fromGemini);
        if (parsed !== null) return parsed;
      }

      for (const provider of fallbackProviders) {
        if (!budget.tryConsume(provider.name)) continue;
        const text = await callOpenAiCompat(
          provider,
          `${opts.systemInstruction}\nReturn valid JSON matching this schema: ${JSON.stringify(opts.schema)}`,
          opts.prompt,
          timeoutMs,
          true,
        );
        if (text) {
          const parsed = extractJsonObject(text);
          if (parsed !== null) return parsed;
        }
      }

      return null;
    },
  };
}

export function createLlmModerationClassifier(aiClient: AiTextClient): LlmModerationClassifier {
  return {
    async classify(text: string): Promise<{ abusive: boolean } | null> {
      if (!aiClient.hasProvider()) return null;

      const result = await aiClient.generateJson({
        systemInstruction:
          'You are a strict live-sports fan chat moderator. Classify whether the message contains hate speech, slurs, harassment, threats, sexual abuse, or severe profanity in English, Hindi, or Hinglish. Normal cricket banter, cheering, or frustration about a shot/wicket is NOT abusive. Return JSON only.',
        prompt: JSON.stringify({ message: text }),
        schema: {
          type: 'object',
          properties: {
            abusive: { type: 'boolean' },
          },
          required: ['abusive'],
        },
        timeoutMs: 1500,
      });

      if (
        result &&
        typeof result === 'object' &&
        'abusive' in result &&
        typeof (result as { abusive: unknown }).abusive === 'boolean'
      ) {
        return { abusive: (result as { abusive: boolean }).abusive };
      }

      return null;
    },
  };
}
