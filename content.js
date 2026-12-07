// YouTube, Instagram and Facebook are single-page apps: clicking a Short or Reel
// changes the URL with JavaScript, which never hits the network rules.
// This script:
//   1. cancels clicks on blocked links and shows a small, rate-limited notice
//   2. watches the URL and bounces back if a blocked page is reached anyway
//   3. toggles the CSS classes that hide Shorts/Reels entry points
//
// Instagram/Facebook "single reel" mode: one reel opened from DMs, the home feed
// or a link is allowed. The Reels feed is blocked, and so is going straight from
// one reel to another (the swipe-to-next-reel loop).

const DEFAULTS = { youtube: true, instagram: true, facebook: true, allowSingleReels: true };
const BLOCKED_URL = chrome.runtime.getURL("blocked.html");

const host = location.hostname;
const site = host.includes("youtube.com")
  ? "youtube"
  : host.includes("instagram.com")
  ? "instagram"
  : host.includes("facebook.com")
  ? "facebook"
  : null;

// feed:   always blocked (the endless-scroll surfaces)
// single: one reel; allowed unless single reels are switched off or you came from another reel
const RULES = {
  youtube: {
    feed: /^\/shorts(\/|$)/,
    feed_msg: "Shorts are blocked",
  },
  instagram: {
    // The Reels tab (/reels/), audio pages (/reels/audio/...) and profile Reels tabs.
    feed: /^\/(reels\/?$|reels\/audio(\/|$)|[^/]+\/reels\/?$)/,
    // One reel: /reel/<id> (DMs) or /reels/<id> (home feed). Checked after `feed`.
    single: /^\/reels?\/([^/]+)/,
    feed_msg: "The Reels feed is blocked",
  },
  facebook: {
    feed: /^\/(reels|watch\/reels?|[^/]+\/reels)(\/|$)/,
    single: /^\/reel\/([^/?]+)/,
    feed_msg: "The Reels feed is blocked",
  },
};
const CHAIN_MSG = "One reel at a time: swiping to the next is blocked";
const SINGLE_OFF_MSG = "Reels are blocked";

let settings;
const rule = site && RULES[site];

// Returns a message if going from `prev` to `path` should be blocked, else null.
function verdict(path, prev) {
  if (!rule || !settings?.[site]) return null;
  if (rule.feed.test(path)) return rule.feed_msg;
  const m = rule.single && path.match(rule.single);
  if (m) {
    if (!settings.allowSingleReels) return SINGLE_OFF_MSG;
    const p = prev && prev.match(rule.single);
    if (p && p[1] !== m[1]) return CHAIN_MSG; // a different reel straight after a reel
  }
  return null;
}

// ---------- Toast with rate limiting ----------
// One toast at a time. Repeat blocks while it's showing just bump a counter
// (no new animation). After that, at most one new toast every COOLDOWN_MS.
const TOAST_MS = 3000;
const COOLDOWN_MS = 8000;
let toast_host, toast_text, toast_box, hide_timer, last_shown = 0, count = 0, visible = false, last_msg = "";

function build_toast() {
  toast_host = document.createElement("div");
  toast_host.id = "no_shorts_toast";
  // Shadow DOM so the site's CSS can't restyle or hide it.
  const shadow = toast_host.attachShadow({ mode: "closed" });
  shadow.innerHTML = `
    <style>
      .t { position: fixed; left: 50%; bottom: 32px; z-index: 2147483647;
           transform: translate(-50%, 12px); opacity: 0; pointer-events: none;
           display: flex; align-items: center; gap: 10px; max-width: calc(100vw - 32px);
           padding: 11px 16px; border-radius: 10px; box-sizing: border-box;
           background: #1f1f1f; color: #f2f2f2; box-shadow: 0 4px 16px rgba(0,0,0,.25);
           font: 500 14px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
           transition: opacity .18s ease, transform .18s ease; }
      .t.on { opacity: 1; transform: translate(-50%, 0); }
      .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #ff5a4f; }
      @media (prefers-reduced-motion: reduce) { .t { transition: none; } }
    </style>
    <div class="t" role="status" aria-live="polite"><span class="dot"></span><span class="m"></span></div>`;
  toast_text = shadow.querySelector(".m");
  toast_box = shadow.querySelector(".t");
}

function toast(msg) {
  const now = Date.now();
  if (visible) {
    count = msg === last_msg ? count + 1 : 1;
    last_msg = msg;
    toast_text.textContent = count > 1 ? `${msg} (×${count})` : msg;
    clearTimeout(hide_timer);
    hide_timer = setTimeout(hide_toast, TOAST_MS);
    return;
  }
  if (now - last_shown < COOLDOWN_MS) return; // rate limited: stay quiet
  if (!toast_host) build_toast();
  if (!toast_host.isConnected) (document.body || document.documentElement).appendChild(toast_host);
  last_shown = now;
  count = 1;
  last_msg = msg;
  toast_text.textContent = msg;
  visible = true;
  requestAnimationFrame(() => toast_box.classList.add("on"));
  clearTimeout(hide_timer);
  hide_timer = setTimeout(hide_toast, TOAST_MS);
}

function hide_toast() {
  visible = false;
  if (toast_box) toast_box.classList.remove("on");
}

// ---------- Click guard ----------
document.addEventListener(
  "click",
  (e) => {
    if (!settings?.[site]) return;
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    let url;
    try {
      url = new URL(a.href, location.href);
    } catch {
      return;
    }
    if (url.hostname !== location.hostname) return;
    const msg = verdict(url.pathname, location.pathname);
    if (msg) {
      e.preventDefault();
      e.stopImmediatePropagation();
      toast(msg);
    }
  },
  true
);

// ---------- Navigation watcher ----------
const session_navigation = window.navigation;
let last_allowed_url;
let last_allowed_key;
let redirecting = false;
let poll_timer;

async function restore_entry(allowed_key, blocked_entry) {
  await Promise.resolve();
  try {
    if (settings?.[site] && session_navigation.currentEntry === blocked_entry) {
      await session_navigation.traverseTo(allowed_key).finished;
    }
  } catch {
    // A cancelled traversal falls back to restoring the allowed URL.
  } finally {
    redirecting = false;
    check_route();
  }
}

function check_route(entry_change) {
  if (!settings?.[site] || redirecting) return;
  const previous_path = last_allowed_url && new URL(last_allowed_url).pathname;
  const msg = verdict(location.pathname, previous_path);
  if (!msg) {
    last_allowed_url = location.href;
    last_allowed_key = session_navigation?.currentEntry?.key;
    return;
  }
  redirecting = true;
  if (last_allowed_url !== location.href && previous_path && !verdict(previous_path, null)) {
    if (last_allowed_key && entry_change?.navigationType === "push" &&
        entry_change.from?.key === last_allowed_key) {
      restore_entry(last_allowed_key, session_navigation.currentEntry);
    } else {
      location.replace(last_allowed_url);
    }
    toast(msg);
  } else {
    location.replace(BLOCKED_URL + "?from=" + encodeURIComponent(site));
  }
}

function on_navigate() {
  if (location.href !== last_allowed_url) check_route();
}

window.addEventListener("popstate", on_navigate);
document.addEventListener("yt-navigate-finish", on_navigate); // YouTube's own event
session_navigation?.addEventListener("currententrychange", check_route);
window.addEventListener("pageshow", ({ persisted }) => {
  if (!persisted) return;
  redirecting = false;
  check_route();
});

// ---------- Settings ----------
// The CSS is switched on by a data attribute on <html>, e.g.
// data-no_shorts="instagram allow_single". A data attribute rather than a class,
// because Instagram overwrites <html class="...">. An observer puts it back if
// the site removes it anyway.
const ATTR = "data-no_shorts";
function apply_classes() {
  const root = document.documentElement;
  if (!root || !site) return;
  if (!settings?.[site]) {
    root.removeAttribute(ATTR);
    return;
  }
  const value = settings.allowSingleReels ? site + " allow_single" : site;
  if (root.getAttribute(ATTR) !== value) root.setAttribute(ATTR, value);
}
function watch_root() {
  apply_classes();
  new MutationObserver(apply_classes).observe(document.documentElement, {
    attributes: true,
    attributeFilter: [ATTR],
  });
}
if (site) {
  // At document_start <html> may not exist yet; wait for it if so.
  if (document.documentElement) watch_root();
  else
    new MutationObserver((_, obs) => {
      if (document.documentElement) {
        obs.disconnect();
        watch_root();
      }
    }).observe(document, { childList: true });
}

function apply_settings() {
  apply_classes();
  if (!settings[site]) {
    if (poll_timer !== undefined) clearInterval(poll_timer);
    poll_timer = undefined;
    last_allowed_url = undefined;
    last_allowed_key = undefined;
    return;
  }
  // Backstop for browsers without Navigation API events.
  if (poll_timer === undefined) poll_timer = setInterval(on_navigate, 250);
  check_route();
}

const pending_settings = {};
chrome.storage.sync.get(DEFAULTS).then((stored) => {
  settings = { ...stored, ...pending_settings };
  apply_settings();
}).catch((error) => console.error("no_shorts: could not load settings", error));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  const keys = rule?.single ? [site, "allowSingleReels"] : [site];
  const relevant = keys.filter((key) => Object.hasOwn(changes, key));
  if (!relevant.length) return;
  for (const key of relevant) {
    (settings || pending_settings)[key] = changes[key].newValue ?? DEFAULTS[key];
  }
  if (settings) apply_settings();
});
