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

  if (Number(config.exchangeRateBs) > 0) {
    systemPrompt += `\n\nTasa del día: 1 USD = ${config.exchangeRateBs} Bs. Los precios están en dólares ($), pero si el cliente pregunta el precio en bolívares o desea pagar en Bs., multiplica el precio en dólares por ${config.exchangeRateBs} e indícale el monto exacto en Bs. (también aceptamos pagos en dólares).`;
  }

  if (config.language) {
    systemPrompt += `\n\nResponde siempre en el idioma: ${config.language}.`;
  }

  const estimateTokens = (text) => Math.max(1, Math.ceil((text || '').length / 4));
  const inputText = [
    systemPrompt,
    ...conversationHistory.map((m) => m.content || ''),
    userMessage,
  ].join('\n');
  const inputTokens = estimateTokens(inputText);

  let reply;

  try {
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

    const outputTokens = estimateTokens(reply);
    const inc = {};
    if (modelUsed === 'openai') {
      const modelName = (config.openaiModel || 'gpt-4o-mini').toLowerCase();
      const is4o = modelName.includes('gpt-4o') && !modelName.includes('mini');
      const inRate = is4o ? 2.5 / 1_000_000 : 0.15 / 1_000_000;
      const outRate = is4o ? 10.0 / 1_000_000 : 0.6 / 1_000_000;
      const costUsd = inputTokens * inRate + outputTokens * outRate;
      inc['aiUsage.openaiInputTokens'] = inputTokens;
      inc['aiUsage.openaiOutputTokens'] = outputTokens;
      inc['aiUsage.openaiEstimatedCostUsd'] = costUsd;
    } else {
      // Gemini free tier ($0.00)
      inc['aiUsage.geminiInputTokens'] = inputTokens;
      inc['aiUsage.geminiOutputTokens'] = outputTokens;
    }

    if (config._id) {
      await BotConfig.updateOne(
        { _id: config._id },
        {
          $inc: inc,
          $set: {
            'aiUsage.aiQuotaExhausted': false,
            'aiUsage.aiLastErrorProvider': '',
            'aiUsage.aiLastErrorMessage': '',
          },
        }
      );
    }
  } catch (err) {
    const msg = (err?.message || '').toLowerCase();
    const isQuotaError =
      err?.status === 429 ||
      err?.status === 402 ||
      msg.includes('quota') ||
      msg.includes('insufficient_quota') ||
      msg.includes('billing') ||
      msg.includes('balance') ||
      msg.includes('exceeded') ||
      msg.includes('rate limit');

    if (isQuotaError && config._id) {
      await BotConfig.updateOne(
        { _id: config._id },
        {
          $set: {
            'aiUsage.aiQuotaExhausted': true,
            'aiUsage.aiLastErrorProvider': modelUsed,
            'aiUsage.aiLastErrorMessage': err?.message || 'Cuota o saldo agotado',
            'aiUsage.aiQuotaExhaustedAt': new Date(),
          },
        }
      );
    }
    throw err;
  }

  return { reply, modelUsed };
};
