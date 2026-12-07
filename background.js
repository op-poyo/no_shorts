// Keeps the network-level redirect rules in sync with the popup toggles.
const SITES = ["youtube", "instagram", "facebook", "tiktok"];
const DEFAULTS = { youtube: true, instagram: true, facebook: true, tiktok: true };

let syncing = false;
let sync_pending = false;

async function sync_rulesets() {
  sync_pending = true;
  if (syncing) return;
  syncing = true;
  while (sync_pending) {
    sync_pending = false;
    try {
      const settings = await chrome.storage.sync.get(DEFAULTS);
      await chrome.declarativeNetRequest.updateEnabledRulesets({
        enableRulesetIds: SITES.filter((site) => settings[site]),
        disableRulesetIds: SITES.filter((site) => !settings[site]),
      });
    } catch (error) {
      console.error("no_shorts: could not update blocking rules", error);
    }
  }
  syncing = false;
}

chrome.runtime.onInstalled.addListener(sync_rulesets);
chrome.runtime.onStartup.addListener(sync_rulesets);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && SITES.some((site) => Object.hasOwn(changes, site))) sync_rulesets();
});
