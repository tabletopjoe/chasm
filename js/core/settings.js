// =====================================================================
// Player settings (edited in menu panel 1), remembered between visits in
// localStorage. Other code reads `settings.x`; the menu calls save().
// =====================================================================
const SETTINGS_KEY = "chasmRun.settings";

export const settings = { sensitivity: 1, invertY: false, fov: 75, showHud: true };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}")); } catch {}

export const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
