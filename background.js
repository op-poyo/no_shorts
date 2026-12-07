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

async function save_site(site, enabled) {
  await chrome.declarativeNetRequest.updateEnabledRulesets(
    enabled ? { enableRulesetIds: [site] } : { disableRulesetIds: [site] },
  );
  try {
    await chrome.storage.sync.set({ [site]: enabled });
  } catch (error) {
    await reconcile_rulesets();
    throw error;
  }
}

chrome.runtime.onInstalled.addListener(sync_rulesets);
chrome.runtime.onStartup.addListener(sync_rulesets);
chrome.runtime.onMessage.addListener((message, _, respond) => {
  if (message?.type !== "set_site" || !SITES.includes(message.site) || typeof message.enabled !== "boolean") return;
  enqueue(() => save_site(message.site, message.enabled)).then(
    () => respond({ ok: true }),
    () => respond({ ok: false }),
  );
  return true;
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && SITES.some((site) => Object.hasOwn(changes, site))) sync_rulesets();
});
