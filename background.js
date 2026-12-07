// Keeps the network-level redirect rules in sync with the popup toggles.
const SITES = ["youtube", "instagram", "facebook", "tiktok"];
const DEFAULTS = { youtube: true, instagram: true, facebook: true, tiktok: true };

let pending = Promise.resolve();
let sync_pending = false;

function enqueue(update) {
  const result = pending.then(update);
  pending = result.catch((error) => console.error("no_shorts: could not update blocking rules", error));
  return result;
}

async function reconcile_rulesets() {
  const settings = await chrome.storage.sync.get(DEFAULTS);
  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds: SITES.filter((site) => settings[site]),
    disableRulesetIds: SITES.filter((site) => !settings[site]),
  });
}

function sync_rulesets() {
  if (sync_pending) return pending;
  sync_pending = true;
  enqueue(async () => {
    sync_pending = false;
    await reconcile_rulesets();
  });
  return pending;
}

chrome.runtime.onInstalled.addListener(sync_rulesets);
chrome.runtime.onStartup.addListener(sync_rulesets);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && SITES.some((site) => Object.hasOwn(changes, site))) sync_rulesets();
});
