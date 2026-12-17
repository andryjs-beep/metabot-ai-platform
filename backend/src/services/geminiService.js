/**
 * src/services/geminiService.js
 * Wraps Google Gemini AI for chat completions with per-tenant API key & model selection.
 */

import { GoogleGenerativeAI } from '@google/generative-ai';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const LEGACY_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
]);

/**
 * Generate a response using Google Gemini.
 *
 * @param {string} systemPrompt
 * @param {Array<{role: string, content: string}>} conversationHistory
 * @param {string} userMessage
 * @param {{ apiKey?: string, model?: string }} options
 * @returns {Promise<string>}
 */
export const generateGeminiResponse = async (
  systemPrompt,
  conversationHistory = [],
  userMessage,
  options = {}
) => {
  const apiKey = options.apiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured.');
  }

  let modelName = options.model || DEFAULT_GEMINI_MODEL;
  if (LEGACY_MODELS.has(modelName)) {
    modelName = DEFAULT_GEMINI_MODEL;
  }

  const client = new GoogleGenerativeAI(apiKey);
  const contents = conversationHistory.map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content || '' }],
  }));
  contents.push({
    role: 'user',
    parts: [{ text: userMessage }],
  });

  const generateWithModel = async (name) => {
    const model = client.getGenerativeModel({
      model: name,
      systemInstruction: systemPrompt,
    });
    const result = await model.generateContent({ contents });
    return result.response.text();
  };

  try {
    return await generateWithModel(modelName);
  } catch (err) {
    if (!/404|not found/i.test(err.message || '')) throw err;

    // If the configured model is unavailable (404), try the current default
    // and then well-known fallback models.
    const candidates = [DEFAULT_GEMINI_MODEL, 'gemini-2.5-flash-lite', 'gemini-2.0-flash-lite'].filter(
      (name) => name !== modelName
    );
    let lastError = err;
    for (const candidate of candidates) {
      try {
        console.warn(`⚠️ [Gemini] Modelo ${modelName} no disponible; probando ${candidate}`);
        return await generateWithModel(candidate);
      } catch (fallbackErr) {
        lastError = fallbackErr;
        if (!/404|not found/i.test(fallbackErr.message || '')) throw fallbackErr;
      }
    }
    throw lastError;
  }
};
