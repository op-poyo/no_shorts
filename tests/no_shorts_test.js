const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const tick = () => new Promise(setImmediate);
const source = (path) => readFileSync(new URL("../" + path, "file://" + __filename), "utf8");

function content(initial_url, { navigation_api = false, fail_traversal = false } = {}) {
  const saved = deferred();
  const redirects = [];
  const intervals = new Set();
  const attributes = new Map();
  const events = {};
  const traversals = [];
  const allowed_entry = { key: "allowed", url: initial_url };
  let changed;
  const location = { replace: (url) => redirects.push(url) };
  const navigation = {
    currentEntry: allowed_entry,
    addEventListener: (name, handler) => { events[name] = handler; },
    traverseTo(key) {
      traversals.push(key);
      if (fail_traversal) return { finished: Promise.reject(new Error("Cancelled")) };
      const from = navigation.currentEntry;
      navigation.currentEntry = allowed_entry;
      move(allowed_entry.url);
      events.currententrychange({ navigationType: "traverse", from });
      return { finished: Promise.resolve() };
    },
  };
  function move(url) {
    const { href, hostname, pathname } = new URL(url, location.href);
    Object.assign(location, { href, hostname, pathname });
  }
  move(initial_url);
  const context = vm.createContext({
    URL,
    location,
    document: {
      addEventListener: (name, handler) => { events[name] = handler; },
      documentElement: {
        getAttribute: (name) => attributes.get(name),
        setAttribute: (name, value) => attributes.set(name, value),
        removeAttribute: (name) => attributes.delete(name),
      },
    },
    window: {
      navigation: navigation_api ? navigation : undefined,
      addEventListener: (name, handler) => { events[name] = handler; },
    },
    history: { back: () => assert.fail("The guard must not traverse history") },
    MutationObserver: class { observe() {} },
    setInterval: (handler) => (intervals.add(handler), handler),
    clearInterval: (handler) => intervals.delete(handler),
    chrome: {
      runtime: { getURL: (path) => "chrome-extension://test/" + path },
      storage: {
        sync: { get: (defaults) => saved.promise.then((values) => ({ ...defaults, ...values })) },
        onChanged: { addListener: (handler) => { changed = handler; } },
      },
    },
  });
  vm.runInContext(source("content.js"), context);
  vm.runInContext("toast = () => {}", context);
  function move_entry(url, navigation_type, from = navigation.currentEntry) {
    move(url);
    navigation.currentEntry = { key: navigation_type === "replace" ? from.key : "next", url: location.href };
    events.currententrychange({ navigationType: navigation_type, from });
  }
  return { saved, redirects, intervals, attributes, events, move, move_entry, traversals,
    change: (values) => changed(values, "sync") };
}

test("waits for saved settings before enabling blocking, CSS, or polling", async () => {
  const page = content("https://www.youtube.com/shorts/example");
  assert.deepEqual(page.redirects, []);
  assert.equal(page.intervals.size, 0);
  assert.equal(page.attributes.has("data-no_shorts"), false);
  page.events.click({ target: { closest: () => assert.fail("Disabled click guard ran") } });
  page.saved.resolve({ youtube: false });
  await tick();
  assert.deepEqual(page.redirects, []);
  assert.equal(page.intervals.size, 0);
  assert.equal(page.attributes.has("data-no_shorts"), false);
  page.change({ youtube: { newValue: true } });
  assert.deepEqual(page.redirects, ["chrome-extension://test/blocked.html?from=youtube"]);
});

test("a preference event during initialization wins over the storage snapshot", async () => {
  const page = content("https://www.youtube.com/shorts/example");
  page.change({ youtube: { newValue: false } });
  page.saved.resolve({ youtube: true });
  await tick();
  assert.deepEqual(page.redirects, []);
  assert.equal(page.intervals.size, 0);
});

test("disabling blocking stops the navigation poll and clears the CSS marker", async () => {
  const page = content("https://www.youtube.com/watch?v=regular");
  page.saved.resolve({});
  await tick();
  assert.equal(page.intervals.size, 1);
  assert.equal(page.attributes.get("data-no_shorts"), "youtube allow_single");
  page.change({ youtube: { newValue: false } });
  assert.equal(page.intervals.size, 0);
  assert.equal(page.attributes.has("data-no_shorts"), false);
  page.move("/shorts/example");
  page.events.popstate();
  assert.deepEqual(page.redirects, []);
});

test("restores the last allowed full URL for polled and history navigations", async () => {
  const allowed = "https://www.youtube.com/watch?v=regular#details";
  for (const via_event of [false, true]) {
    const page = content(allowed);
    page.saved.resolve({});
    await tick();
    page.move("/shorts/example");
    if (via_event) page.events.popstate();
    else for (const poll of page.intervals) poll();
    assert.deepEqual(page.redirects, [allowed]);
  }
});

test("a blocked reel pushed over the allowed reel returns to its entry without a reload", async () => {
  const page = content("https://www.instagram.com/reel/first/", { navigation_api: true });
  page.saved.resolve({});
  await tick();
  page.move_entry("/reel/second/", "push");
  await tick();
  assert.deepEqual(page.traversals, ["allowed"]);
  assert.deepEqual(page.redirects, []);
  page.move_entry("/reel/third/", "push");
  await tick();
  assert.deepEqual(page.traversals, ["allowed", "allowed"]);
  assert.deepEqual(page.redirects, []);
});

test("a replaced or traversed entry and an unverified push do not trigger another traversal", async () => {
  const allowed = "https://www.instagram.com/reel/first/";
  for (const navigation_type of ["replace", "traverse", "push"]) {
    const page = content(allowed, { navigation_api: true });
    page.saved.resolve({});
    await tick();
    page.move_entry("/reel/second/", navigation_type,
      navigation_type === "push" ? { key: "unverified" } : undefined);
    await tick();
    assert.deepEqual(page.traversals, []);
    assert.deepEqual(page.redirects, [allowed]);
  }
});

test("a cancelled traversal restores the allowed URL", async () => {
  const allowed = "https://www.instagram.com/reel/first/";
  const page = content(allowed, { navigation_api: true, fail_traversal: true });
  page.saved.resolve({});
  await tick();
  page.move_entry("/reel/second/", "push");
  await tick();
  assert.deepEqual(page.traversals, ["allowed"]);
  assert.deepEqual(page.redirects, [allowed]);
});

test("rechecks the current reel when the legacy single-reel preference changes", async () => {
  const page = content("https://www.instagram.com/reel/example/");
  page.saved.resolve({ allowSingleReels: true });
  await tick();
  assert.deepEqual(page.redirects, []);
  page.change({ allowSingleReels: { newValue: false } });
  assert.deepEqual(page.redirects, ["chrome-extension://test/blocked.html?from=instagram"]);
});

test("Instagram audio routes match in both blocking layers without matching other reels", async () => {
  const [{ condition }] = JSON.parse(source("rules/instagram.json"));
  const network = new RegExp(condition.regexFilter);
  for (const [path, blocked] of [
    ["/reels/audio", true], ["/reels/audio/", true], ["/reels/audio/123?source=home", true],
    ["/reels/audio?source=home", true], ["/reels/audio123/", false], ["/reel/123/", false],
  ]) {
    const url = "https://www.instagram.com" + path;
    assert.equal(network.test(url), blocked, path);
    const page = content(url);
    page.saved.resolve({});
    await tick();
    assert.equal(page.redirects.length > 0, blocked, path);
  }
});

test("ruleset reconciliation serializes and coalesces updates after a failed write", async () => {
  const first_update = deferred();
  const events = {};
  const updates = [];
  const errors = [];
  let saved = { youtube: true };
  const event = (name) => ({ addListener: (handler) => { events[name] = handler; } });
  vm.runInNewContext(source("background.js"), {
    console: { error: (...args) => errors.push(args) },
    chrome: {
      runtime: { onStartup: event("startup"), onInstalled: event("installed") },
      storage: {
        sync: { get: async (defaults) => ({ ...defaults, ...saved }) },
        onChanged: event("changed"),
      },
      declarativeNetRequest: {
        updateEnabledRulesets: async (update) => {
          updates.push(update);
          if (updates.length === 1) await first_update.promise;
        },
      },
    },
  });
  const reconcile = events.startup();
  await tick();
  saved = { youtube: false };
  events.changed({ youtube: { newValue: false } }, "sync");
  saved = { youtube: false, instagram: false };
  events.changed({ instagram: { newValue: false } }, "sync");
  assert.equal(updates.length, 1);
  first_update.reject(new Error("temporary failure"));
  await reconcile;
  await tick();
  assert.equal(errors.length, 1);
  assert.equal(updates.length, 2);
  assert.deepEqual(Array.from(updates[1].disableRulesetIds), ["youtube", "instagram"]);
  events.changed({ allowSingleReels: { newValue: false } }, "sync");
  await tick();
  assert.equal(updates.length, 2);
});

test("popup toggles off, on, and off without a worker, applying network rules before saving", async () => {
  const update = deferred();
  const writes = [];
  const rules = [];
  let change;
  const box = {
    dataset: { site: "youtube" },
    addEventListener: (_, handler) => { change = handler; },
  };
  vm.runInNewContext(source("popup.js"), {
    setTimeout,
    clearTimeout,
    document: { querySelectorAll: () => [box], getElementById: () => ({}) },
    chrome: {
      storage: {
        sync: { get: async () => ({ youtube: true }), set: async (settings) => writes.push(settings) },
      },
      declarativeNetRequest: {
        updateEnabledRulesets: (options) => {
          assert.deepEqual(Array.from(options.disableRulesetIds ?? options.enableRulesetIds), ["youtube"]);
          rules.push(Boolean(options.enableRulesetIds));
          return rules.length === 1 ? update.promise : Promise.resolve();
        },
      },
    },
  });
  await tick();
  const toggle = (enabled) => {
    box.checked = enabled;
    return change();
  };
  const response = toggle(false);
  await tick();
  assert.deepEqual(writes, []);
  update.resolve();
  await response;
  assert.equal(writes.length, 1);
  assert.equal(writes[0].youtube, false);
  await toggle(true);
  await toggle(false);
  assert.equal(box.checked, false);
  assert.equal(box.disabled, false);
  assert.deepEqual(rules, [false, true, false]);
  assert.deepEqual(writes.map(({ youtube }) => youtube), rules);
});

test("popup rolls back a failed save and reports it", async () => {
  const load = deferred();
  const save = deferred();
  const status = { hidden: true };
  let change;
  let written;
  const box = {
    checked: false,
    dataset: { site: "allowSingleReels" },
    addEventListener: (_, handler) => { change = handler; },
  };
  vm.runInNewContext(source("popup.js"), {
    setTimeout,
    clearTimeout,
    document: { querySelectorAll: () => [box], getElementById: () => status },
    chrome: {
      storage: { sync: { get: () => load.promise, set: (values) => (written = values, save.promise) } },
    },
  });
  assert.equal(box.disabled, true);
  load.resolve({ allowSingleReels: true });
  await tick();
  assert.equal(box.checked, true);
  assert.equal(box.disabled, false);
  box.checked = false;
  const write = change();
  assert.equal(written.allowSingleReels, false);
  assert.equal(box.disabled, true);
  save.reject(new Error("failed write"));
  await write;
  assert.equal(box.checked, true);
  assert.equal(box.disabled, false);
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /Couldn't save/);
});

test("popup recovers when the network-rule update never finishes", async () => {
  const timers = new Set();
  const status = { hidden: true };
  let change;
  const box = {
    dataset: { site: "youtube" },
    addEventListener: (_, handler) => { change = handler; },
  };
  vm.runInNewContext(source("popup.js"), {
    setTimeout: (handler) => (timers.add(handler), handler),
    clearTimeout: (handler) => timers.delete(handler),
    document: { querySelectorAll: () => [box], getElementById: () => status },
    chrome: {
      declarativeNetRequest: { updateEnabledRulesets: () => new Promise(() => {}) },
      storage: { sync: { get: async () => ({ youtube: false }) } },
    },
  });
  await tick();
  assert.equal(timers.size, 0);
  assert.equal(box.checked, false);
  box.checked = true;
  const write = change();
  assert.equal(box.disabled, true);
  assert.equal(timers.size, 1);
  for (const timer of timers) timer();
  await write;
  assert.equal(timers.size, 0);
  assert.equal(box.checked, false);
  assert.equal(box.disabled, false);
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /timed out/);
});

test("popup restores the previous network state when a site preference cannot be saved", async () => {
  const rules = [];
  const status = {};
  let change;
  const box = {
    dataset: { site: "youtube" },
    addEventListener: (_, handler) => { change = handler; },
  };
  vm.runInNewContext(source("popup.js"), {
    setTimeout,
    clearTimeout,
    document: { querySelectorAll: () => [box], getElementById: () => status },
    chrome: {
      declarativeNetRequest: {
        updateEnabledRulesets: async (options) => rules.push(Boolean(options.enableRulesetIds)),
      },
      storage: {
        sync: {
          get: async () => ({ youtube: false }),
          set: async () => { throw new Error("failed write"); },
        },
      },
    },
  });
  await tick();
  box.checked = true;
  await change();
  assert.deepEqual(rules, [true, false]);
  assert.equal(box.checked, false);
  assert.equal(box.disabled, false);
  assert.match(status.textContent, /Couldn't save/);
});
