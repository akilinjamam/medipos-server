import { Schema, model, Document } from 'mongoose';
import { logger } from '../../utils/logger';

/**
 * Platform-wide settings — a single global document (NOT tenant-scoped),
 * writable only from the owner console. Currently just the maintenance
 * switch: when on, the maintenance guard 503s every tenant-facing API route
 * so the dashboard and POS show their maintenance pages.
 */
interface PlatformSettingDoc extends Document {
  key: string;
  maintenanceMode: boolean;
  maintenanceMessage?: string;
}

const platformSettingSchema = new Schema<PlatformSettingDoc>(
  {
    key: { type: String, required: true, unique: true },
    maintenanceMode: { type: Boolean, default: false },
    maintenanceMessage: { type: String, trim: true },
  },
  { timestamps: true },
);

const PlatformSetting = model<PlatformSettingDoc>('PlatformSetting', platformSettingSchema);

const SETTINGS_KEY = 'platform';

export interface MaintenanceState {
  enabled: boolean;
  message?: string;
}

// The guard runs on every API request — cache the flag briefly so we don't
// hit Mongo each time. Toggles apply instantly in this process (the setter
// overwrites the cache) and within TTL_MS in any other process.
let cached: { value: MaintenanceState; at: number } | null = null;
const TTL_MS = 10_000;

export async function getMaintenance(): Promise<MaintenanceState> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  try {
    const doc = await PlatformSetting.findOne({ key: SETTINGS_KEY });
    const value: MaintenanceState = {
      enabled: doc?.maintenanceMode ?? false,
      message: doc?.maintenanceMessage || undefined,
    };
    cached = { value, at: Date.now() };
    return value;
  } catch (err) {
    // Fail OPEN — a settings read failure must never take the whole API down.
    logger.error(`Failed to read platform settings: ${(err as Error).message}`);
    return cached?.value ?? { enabled: false };
  }
}

export async function setMaintenance(input: MaintenanceState): Promise<MaintenanceState> {
  const doc = await PlatformSetting.findOneAndUpdate(
    { key: SETTINGS_KEY },
    { maintenanceMode: input.enabled, maintenanceMessage: input.message ?? '' },
    { new: true, upsert: true },
  );
  const value: MaintenanceState = {
    enabled: doc.maintenanceMode,
    message: doc.maintenanceMessage || undefined,
  };
  cached = { value, at: Date.now() };
  logger.warn(`Maintenance mode ${value.enabled ? 'ENABLED' : 'disabled'} by super-admin`);
  return value;
}
