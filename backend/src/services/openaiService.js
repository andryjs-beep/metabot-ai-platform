/**
 * src/services/openaiService.js
 * Wraps the OpenAI SDK (gpt-4o-mini) for chat completions.
 */

import OpenAI from 'openai';

// Lazy-initialise to avoid crashing on startup if key is missing
let openaiClient = null;

const getClient = () => {
  if (!openaiClient) {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error('OPENAI_API_KEY is not set in environment variables.');
    }
    openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return openaiClient;
};

/**
 * Generate a response using OpenAI gpt-4o-mini.
 *
 * @param {string} systemPrompt   - System-level instructions for the AI.
 * @param {Array<{role: string, content: string}>} conversationHistory
 *   Previous messages (role: 'user' | 'assistant').
 * @param {string} userMessage    - The latest user message.
 * @returns {Promise<string>}     - The AI-generated reply text.
 */
export const generateOpenAIResponse = async (
  systemPrompt,
  conversationHistory = [],
  userMessage
) => {
  const client = getClient();

  // Build messages array: system + history + new user turn
  const messages = [
    { role: 'system', content: systemPrompt },
    ...conversationHistory.map((msg) => ({
      role: msg.role, // already 'user' or 'assistant'
      content: msg.content || '',
    })),
    { role: 'user', content: userMessage },
  ];

  const completion = await client.chat.completions.create({
    model: 'gpt-4o-mini',
    messages,
    max_tokens: 500,
    temperature: 0.7,
  });

  return completion.choices[0].message.content.trim();
};
