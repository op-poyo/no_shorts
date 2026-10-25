// Keeps the network-level redirect rules in sync with the popup toggles.
const SITES = ["youtube", "instagram", "facebook", "tiktok"];
const DEFAULTS = { youtube: true, instagram: true, facebook: true, tiktok: true, allowSingleReels: true };

async function syncRulesets() {
  const settings = await chrome.storage.sync.get(DEFAULTS);
  const enable = SITES.filter((s) => settings[s]);
  const disable = SITES.filter((s) => !settings[s]);
  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds: enable,
    disableRulesetIds: disable,
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  // Write defaults for any keys not yet stored.
  const current = await chrome.storage.sync.get(null);
  await chrome.storage.sync.set({ ...DEFAULTS, ...current });
  syncRulesets();
});

chrome.runtime.onStartup.addListener(syncRulesets);
chrome.storage.onChanged.addListener((_, area) => {
  if (area === "sync") syncRulesets();
});
