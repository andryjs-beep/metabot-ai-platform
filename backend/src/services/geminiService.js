/**
 * src/services/geminiService.js
 * Wraps Google Gemini AI (gemini-1.5-flash) for chat completions.
 */

import { GoogleGenerativeAI } from '@google/generative-ai';

// Lazy-initialise the client so the module can be imported even if the
// key is not set (the route will return a helpful error at request time).
let genAI = null;

const getClient = () => {
  if (!genAI) {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY is not set in environment variables.');
    }
    genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  }
  return genAI;
};

/**
 * Generate a response using Google Gemini.
 *
 * @param {string} systemPrompt   - Instructions that define the AI's persona.
 * @param {Array<{role: string, content: string}>} conversationHistory
 *   Prior turns in the conversation (role: 'user' | 'assistant').
 * @param {string} userMessage    - The latest user message.
 * @returns {Promise<string>}     - The AI-generated reply text.
 */
export const generateGeminiResponse = async (
  systemPrompt,
  conversationHistory = [],
  userMessage
) => {
  const client = getClient();
  const model = client.getGenerativeModel({
    model: 'gemini-1.5-flash',
    systemInstruction: systemPrompt,
  });

  // Build the contents array from history
  // Gemini uses 'user' and 'model' roles (not 'assistant')
  const contents = conversationHistory.map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content || '' }],
  }));

  // Append the current user message
  contents.push({
    role: 'user',
    parts: [{ text: userMessage }],
  });

  const result = await model.generateContent({ contents });
  const response = result.response;
  return response.text();
};
