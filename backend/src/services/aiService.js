/**
 * src/services/aiService.js
 * Unified AI response dispatcher.
 * Loads BotConfig from DB to decide which model/prompt to use.
 */

import BotConfig from '../models/BotConfig.js';
import Product from '../models/Product.js';
import { generateGeminiResponse } from './geminiService.js';
import { generateOpenAIResponse } from './openaiService.js';

/**
 * Generate an AI reply using the configured model (Gemini or OpenAI).
 *
 * @param {string} userMessage              - The incoming user text.
 * @param {Array<{role, content}>} conversationHistory - Prior turns.
 * @param {string|null} overrideModel       - Force 'gemini' or 'openai'.
 * @param {string} extraInstructions        - Optional task-specific rules (e.g. public comment replies).
 * @returns {Promise<{ reply: string, modelUsed: string }>}
 */
import { getTenantOwnerId } from '../utils/tenantContext.js';

export const generateAIResponse = async (
  userMessage,
  conversationHistory = [],
  overrideModel = null,
  extraInstructions = '',
  explicitOwnerId = null
) => {
  // HARD TENANT BARRIER: AI must never run without an owner, and it must never
  // use the config/catalog from another platform account.
  const ownerId = explicitOwnerId || getTenantOwnerId();
  if (!ownerId) {
    throw new Error('IA bloqueada: no hay una cuenta/tenant explícita para generar la respuesta.');
  }

  const config = await BotConfig.getForUser(ownerId);
  if (!config || String(config.ownerId) !== String(ownerId)) {
    throw new Error('IA bloqueada: el BotConfig no pertenece al tenant activo.');
  }

  const requestedModel = overrideModel || config.aiModel || 'gemini';
  const hasGeminiKey = Boolean(config.geminiApiKey || process.env.GEMINI_API_KEY);
  const hasOpenAIKey = Boolean(config.openaiApiKey || process.env.OPENAI_API_KEY);

  // If the selected provider has no API key but the other one does, fall back
  // to the available provider so a misconfigured tenant does not go silent.
  let modelUsed = requestedModel;
  if (!overrideModel) {
    if (requestedModel === 'openai' && !hasOpenAIKey && hasGeminiKey) {
      modelUsed = 'gemini';
    } else if (requestedModel === 'gemini' && !hasGeminiKey && hasOpenAIKey) {
      modelUsed = 'openai';
    }
    if (modelUsed !== requestedModel) {
      console.warn(
        `⚠️ [AI] ${requestedModel} no tiene API key para la cuenta ${config.ownerId}; usando ${modelUsed}.`
      );
    }
  }

  // Build the tenant-owned system prompt from scratch. No global prompt,
  // catalog or user history may leak from another platform account.
  let systemPrompt = String(config.systemPrompt || 'Eres un asistente amable y profesional.').trim();

  systemPrompt += `\n\nIDENTIDAD OBLIGATORIA: Eres el asistente exclusivo de este negocio. No menciones ni uses información de otra tienda, y no supongas productos o servicios que no aparezcan en Catálogos y productos disponibles para este tenant.`;

  if (config.businessName) {
    systemPrompt += `\n\nNegocio: ${config.businessName}.`;
  }

  if (config.businessInfo) {
    systemPrompt += `\nInformación del negocio: ${config.businessInfo}`;
  }

  if (Number(config.exchangeRateBs) > 0) {
    systemPrompt += `\n\nTasa del día: 1 USD = ${config.exchangeRateBs} Bs. Los precios están en dólares ($), pero si el cliente pregunta el precio en bolívares o desea pagar en Bs., multiplica el precio en dólares por ${config.exchangeRateBs} e indícale el monto exacto en Bs. (también aceptamos pagos en dólares).`;
  }

  // Inject only the catalog explicitly owned by this tenant.
  const tenantOwnerId = String(config.ownerId);
  const products = await Product.find({
    ownerId: tenantOwnerId,
    isActive: true,
  })
    .select('name description price currency link category')
    .lean();

  if (products.length > 0) {
    const catalogLines = products.map((p) => {
      let line = `- ${p.name}`;
      if (p.category) line += ` [${p.category}]`;
      if (p.description) line += `: ${p.description}`;
      if (p.price) line += ` | Precio: ${p.price} ${p.currency || 'USD'}`;
      if (p.link) line += ` | Link: ${p.link}`;
      return line;
    });
    systemPrompt += `\n\nCatálogos y productos disponibles:\n${catalogLines.join('\n')}\n\nREGLA DE CATÁLOGOS: NO envíes todos los catálogos juntos de golpe a menos que el cliente los pida todos. Si el cliente pregunta si tienes catálogo, pregúntale cuál le gustaría ver (mencionando las opciones). Si pregunta por un tema o producto específico (ej. Snoopy, tazas, etc.), busca en la lista y envíale ÚNICAMENTE el catálogo/link que coincide con lo que pidió.`;
  }

  if (config.language) {
    systemPrompt += `\n\nResponde siempre en el idioma: ${config.language}.`;
  }

  if (extraInstructions) {
    systemPrompt += `\n\n${extraInstructions}`;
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
            'aiUsage.aiLastErrorAt': null,
            'aiUsage.aiQuotaExhaustedAt': null,
          },
        }
      );
    }
  } catch (err) {
    const errorMessage = err?.message || 'Error generando respuesta de IA';
    const msg = errorMessage.toLowerCase();
    const isQuotaError =
      err?.status === 429 ||
      err?.status === 402 ||
      msg.includes('quota') ||
      msg.includes('insufficient_quota') ||
      msg.includes('billing') ||
      msg.includes('balance') ||
      msg.includes('exceeded') ||
      msg.includes('rate limit');

    if (config._id) {
      // Record any AI failure (not only quota errors) so Settings can show
      // the real reason a tenant stopped replying to DMs/comments.
      const set = {
        'aiUsage.aiLastErrorProvider': modelUsed,
        'aiUsage.aiLastErrorMessage': errorMessage,
        'aiUsage.aiLastErrorAt': new Date(),
      };
      if (isQuotaError) {
        set['aiUsage.aiQuotaExhausted'] = true;
        set['aiUsage.aiQuotaExhaustedAt'] = new Date();
      }
      try {
        await BotConfig.updateOne({ _id: config._id }, { $set: set });
      } catch {
        // Never mask the original AI error with a logging failure.
      }
    }
    console.error(
      `❌ [AI] Error respondiendo con ${modelUsed} para la cuenta ${config.ownerId}: ${errorMessage}`
    );
    throw err;
  }

  return { reply, modelUsed };
};
