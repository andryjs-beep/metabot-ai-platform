import BotConfig from '../models/BotConfig.js';

/** Store the latest inbound DM processing result for the active tenant. */
export const recordDmOutcome = async (config, platform, outcome, note, user = '') => {
  if (!config?._id) return;
  try {
    await BotConfig.updateOne(
      { _id: config._id },
      {
        $set: {
          metaLastDmAt: new Date(),
          metaLastDmPlatform: platform,
          metaLastDmUser: String(user || '').slice(0, 100),
          metaLastDmOutcome: outcome,
          metaLastDmNote: String(note || '').slice(0, 400),
        },
      }
    );
  } catch (error) {
    console.warn(`⚠️ [${platform} DM] No se pudo guardar el diagnóstico: ${error.message}`);
  }
};
