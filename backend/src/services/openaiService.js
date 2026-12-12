/**
 * src/services/openaiService.js
 * Wraps the OpenAI SDK for chat completions with per-tenant API key & model selection.
 */

import OpenAI from 'openai';

const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

/**
 * Generate a response using OpenAI.
 *
 * @param {string} systemPrompt
 * @param {Array<{role: string, content: string}>} conversationHistory
 * @param {string} userMessage
 * @param {{ apiKey?: string, model?: string }} options
 * @returns {Promise<string>}
 */
export const generateOpenAIResponse = async (
  systemPrompt,
  conversationHistory = [],
  userMessage,
  options = {}
) => {
  const apiKey = options.apiKey || process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not configured.');
  }

  const client = new OpenAI({ apiKey });
  const modelName = options.model || DEFAULT_OPENAI_MODEL;

  const messages = [
    { role: 'system', content: systemPrompt },
    ...conversationHistory.map((msg) => ({
      role: msg.role,
      content: msg.content || '',
    })),
    { role: 'user', content: userMessage },
  ];

  const completion = await client.chat.completions.create({
    model: modelName,
    messages,
    max_tokens: 500,
    temperature: 0.7,
  });

  return completion.choices[0].message.content.trim();
};
