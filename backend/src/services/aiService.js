/**
 * src/services/aiService.js
 * Unified AI response dispatcher.
 * Loads BotConfig from DB to decide which model/prompt to use.
 */

import BotConfig from '../models/BotConfig.js';
import { generateGeminiResponse } from './geminiService.js';
import { generateOpenAIResponse } from './openaiService.js';

/**
 * Generate an AI reply using the configured model (Gemini or OpenAI).
 *
 * @param {string} userMessage              - The incoming user text.
 * @param {Array<{role, content}>} conversationHistory - Prior turns.
 * @param {string|null} overrideModel       - Force 'gemini' or 'openai'.
 * @returns {Promise<{ reply: string, modelUsed: string }>}
 */
export const generateAIResponse = async (
  userMessage,
  conversationHistory = [],
  overrideModel = null
) => {
  // Fetch the singleton config (created with defaults if missing)
  const config = await BotConfig.getSingleton();

  const modelUsed = overrideModel || config.aiModel || 'gemini';

  // Build a rich system prompt using business context
  let systemPrompt = config.systemPrompt || 'Eres un asistente amable y profesional.';

  if (config.businessName) {
    systemPrompt += `\n\nNegocio: ${config.businessName}.`;
  }

  if (config.businessInfo) {
    systemPrompt += `\nInformación del negocio: ${config.businessInfo}`;
  }

  if (config.language) {
    systemPrompt += `\n\nResponde siempre en el idioma: ${config.language}.`;
  }

  let reply;

  if (modelUsed === 'openai') {
    reply = await generateOpenAIResponse(systemPrompt, conversationHistory, userMessage, {
      apiKey: config.openaiApiKey,
      model: config.openaiModel,
    });
  } else {
    // Default to Gemini
    reply = await generateGeminiResponse(systemPrompt, conversationHistory, userMessage, {
      apiKey: config.geminiApiKey,
      model: config.geminiModel,
    });
  }

  return { reply, modelUsed };
};
