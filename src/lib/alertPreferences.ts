export type AlertPreferences = {
  sounds: boolean;
  lowStock: boolean;
  outOfStock: boolean;
};

const KEYS = {
  sounds: 'pm-alert-sounds',
  lowStock: 'pm-low-stock-alerts',
  outOfStock: 'pm-out-of-stock-alerts',
} as const;

const enabled = (key: string) => {
  try { return typeof window === 'undefined' || window.localStorage.getItem(key) !== 'off'; }
  catch { return true; }
};

export function getAlertPreferences(): AlertPreferences {
  return {
    sounds: enabled(KEYS.sounds),
    lowStock: enabled(KEYS.lowStock),
    outOfStock: enabled(KEYS.outOfStock),
  };
}

export function saveAlertPreferences(patch: Partial<AlertPreferences>): AlertPreferences {
  try {
    if (patch.sounds !== undefined) window.localStorage.setItem(KEYS.sounds, patch.sounds ? 'on' : 'off');
    if (patch.lowStock !== undefined) window.localStorage.setItem(KEYS.lowStock, patch.lowStock ? 'on' : 'off');
    if (patch.outOfStock !== undefined) window.localStorage.setItem(KEYS.outOfStock, patch.outOfStock ? 'on' : 'off');
  } catch {
    throw new Error('Could not save alert preferences on this device.');
  }
  return getAlertPreferences();
}
