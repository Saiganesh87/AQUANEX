import { generateWithLlm } from "../llm/provider.ts";

function scriptDetect(text: string): string | null {
  if (/[\u0900-\u097F]/.test(text)) return "Hindi";
  if (/[\u0C00-\u0C7F]/.test(text)) return "Telugu";
  if (/[\u0B80-\u0BFF]/.test(text)) return "Tamil";
  if (/[\u0980-\u09FF]/.test(text)) return "Bengali";
  if (/[\u0D00-\u0D7F]/.test(text)) return "Malayalam";
  if (/[\u0C80-\u0CFF]/.test(text)) return "Kannada";
  if (/[\u0A80-\u0AFF]/.test(text)) return "Gujarati";
  if (/[\u0B00-\u0B7F]/.test(text)) return "Odia";
  return null;
}

export async function detectLanguage(text: string): Promise<string> {
  const script = scriptDetect(text);
  if (script) {
    console.log(`[translation] Detected language by script: ${script}`);
    return script;
  }
  const llmRes = await generateWithLlm(
    `Detect the language of this query. Reply with exactly one word: English, Hindi, Telugu, Tamil, Bengali, Malayalam, Kannada, Gujarati, Odia, or Marathi.\n\nQuery: "${text}"`,
    {
      system: "You are a language detector. Reply with exactly one language name, nothing else.",
      temperature: 0,
      maxTokens: 20,
      timeoutMs: 8000,
    },
  );
  const cleaned = (llmRes?.text || "").replace(/[^A-Za-z]/g, "");
  const known = ["English", "Hindi", "Telugu", "Tamil", "Bengali", "Malayalam", "Kannada", "Gujarati", "Odia", "Marathi"];
  const match = known.find((k) => k.toLowerCase() === cleaned.toLowerCase());
  const lang = match ?? "English";
  console.log(`[translation] Detected language: ${lang}`);
  return lang;
}

export async function translateToEnglish(text: string, sourceLang: string): Promise<string> {
  if (sourceLang === "English") return text;
  console.log(`[translation] Translating from ${sourceLang} to English: "${text}"`);
  const llmRes = await generateWithLlm(
    `Translate this ${sourceLang} marine/fisherman query to English. Preserve place names and numbers exactly. Return ONLY the translation.\n\nQuery: "${text}"`,
    {
      system: "You are a translator for Indian marine queries. Return only the English translation.",
      temperature: 0,
      maxTokens: 256,
      timeoutMs: 15000,
    },
  );
  if (llmRes?.text) return llmRes.text.replace(/^["']|["']$/g, "");
  console.error("[translation] to-English failed, passing through original text");
  return text;
}

export async function translateFromEnglish(text: string, targetLang: string): Promise<string> {
  if (!targetLang || targetLang === "English") return text;
  console.log(`[translation] Translating from English to ${targetLang}...`);
  const llmRes = await generateWithLlm(
    `Translate this marine intelligence answer to ${targetLang}. Preserve ALL numbers, units (km, m, km/h, °C, mm), and place names verbatim. Return ONLY the translation.\n\nAnswer: "${text}"`,
    {
      system: `You are a translator to ${targetLang}. Return only the translation, preserving numbers and units exactly.`,
      temperature: 0,
      maxTokens: 900,
      timeoutMs: 20000,
    },
  );
  if (llmRes?.text) return llmRes.text.replace(/^["']|["']$/g, "");
  console.error("[translation] from-English failed, returning English with tag");
  return `[${targetLang} translation unavailable] ${text}`;
}
