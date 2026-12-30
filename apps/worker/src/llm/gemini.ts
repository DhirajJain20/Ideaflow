import { workerEnv } from "../env.js";

export interface SchemaParser<T> {
  parse: (data: unknown) => T;
}

export interface GenerateStructuredJsonOptions<T> {
  prompt: string;
  systemInstruction?: string;
  responseSchema: Record<string, unknown>;
  zodSchema: SchemaParser<T>;
  mockFactory: () => T;
}

const MAX_RETRIES = 2;
const RETRYABLE_STATUSES = new Set([429, 503]);

interface GeminiCandidatePart {
  text?: string;
}

interface GeminiResponseBody {
  candidates?: Array<{
    content?: {
      parts?: GeminiCandidatePart[];
    };
  }>;
  error?: {
    message?: string;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function generateStructuredJson<T>(
  options: GenerateStructuredJsonOptions<T>
): Promise<T> {
  if (workerEnv.AI_PROVIDER === "mock") {
    return options.mockFactory();
  }

  const apiKey = workerEnv.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your_gemini_api_key_here") {
    throw new Error(
      "GEMINI_API_KEY is missing or still set to placeholder in .env (or set AI_PROVIDER=mock for local mock mode)."
    );
  }

  const model = workerEnv.GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const body: Record<string, unknown> = {
    contents: [
      {
        role: "user",
        parts: [{ text: options.prompt }],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: options.responseSchema,
    },
  };

  if (options.systemInstruction) {
    body.systemInstruction = {
      parts: [{ text: options.systemInstruction }],
    };
  }

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        if (RETRYABLE_STATUSES.has(response.status) && attempt < MAX_RETRIES) {
          await sleep(400 * Math.pow(2, attempt));
          continue;
        }
        throw new Error(
          `Gemini API error (${response.status}): ${errText.slice(0, 300) || response.statusText}`
        );
      }

      const json = (await response.json()) as GeminiResponseBody;
      const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        throw new Error("Gemini API returned an empty response payload.");
      }

      const parsedJson: unknown = JSON.parse(rawText);
      return options.zodSchema.parse(parsedJson);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const isJsonOrZod =
        err instanceof SyntaxError || lastError.name === "ZodError";
      if (isJsonOrZod && attempt < MAX_RETRIES) {
        await sleep(300 * Math.pow(2, attempt));
        continue;
      }
      if (!isJsonOrZod || attempt >= MAX_RETRIES) {
        throw lastError;
      }
    }
  }

  throw lastError ?? new Error("Gemini structured generation failed.");
}
