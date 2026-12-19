/**
 * src/models/Counter.js
 * Per-tenant atomic sequences (for example order numbers: PED-000001).
 */

import mongoose from 'mongoose';

const counterSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    key: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    seq: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true }
);

counterSchema.index({ ownerId: 1, key: 1 }, { unique: true, name: 'owner_key_unique' });

/** Atomically increments and returns the next sequence value for a tenant. */
counterSchema.statics.next = async function (ownerId, key = 'order') {
  if (!ownerId) throw new Error('ownerId es requerido para generar la secuencia.');
  const counter = await this.findOneAndUpdate(
    { ownerId, key },
    { $inc: { seq: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return counter.seq;
};

const Counter = mongoose.model('Counter', counterSchema);
export default Counter;
