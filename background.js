import { SEARCH_QUERIES, generateDynamicQuery } from "./queries.js";
import { runDashboardTasks, claimReadyPoints } from "./tasks.js";

const ALARM_NAME = "bingRewardsSearchAlarm";
const DAILY_CHECK_ALARM = "bingRewardsDailyCheck";

const BING_SEARCH_URL = "https://www.bing.com/search?q={q}&form=QBRE";
const REWARDS_DASHBOARD_URL = "https://rewards.microsoft.com/";

const DEVICES = {
  phone: {
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    platform: "Linux armv8l",
    metadata: {
      brands: [
        { brand: "Google Chrome", version: "131" },
        { brand: "Chromium", version: "131" },
        { brand: "Not_A Brand", version: "24" },
      ],
      fullVersionList: [
        { brand: "Google Chrome", version: "131.0.0.0" },
        { brand: "Chromium", version: "131.0.0.0" },
        { brand: "Not_A Brand", version: "24.0.0.0" },
      ],
      platform: "Android",
      platformVersion: "14.0.0",
      architecture: "",
      model: "Pixel 8",
      mobile: true,
      bitness: "",
      wow64: false,
    },
  },
  desktop: {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    platform: "Win32",
    metadata: {
      brands: [
        { brand: "Google Chrome", version: "131" },
        { brand: "Chromium", version: "131" },
        { brand: "Not_A Brand", version: "24" },
      ],
      fullVersionList: [
        { brand: "Google Chrome", version: "131.0.0.0" },
        { brand: "Chromium", version: "131.0.0.0" },
        { brand: "Not_A Brand", version: "24.0.0.0" },
      ],
      platform: "Windows",
      platformVersion: "15.0.0",
      architecture: "x86",
      model: "",
      mobile: false,
      bitness: "64",
      wow64: false,
    },
  },
};

const DEFAULT_STATE = {
  isRunning: false,
  currentSearch: 0,
  totalSearches: 0,
  overallCurrent: 0,
  overallTotal: 0,
  tabId: null,
  searchType: null, // 'desktop' | 'mobile' | 'desktopMobile'
  phase: null, // 'desktop' | 'mobile'
  millisecondsMin: 15000,
  millisecondsMax: 35000,
  desktopSearches: 30,
  mobileSearches: 20,
  openRewardsOnComplete: false,
  debuggerAttached: false,
  usedQueries: [],
};

let searchState = { ...DEFAULT_STATE };

async function saveState() {
  await chrome.storage.local.set({ searchState });
}

async function loadState() {
  const result = await chrome.storage.local.get("searchState");
  if (result.searchState) {
    searchState = { ...DEFAULT_STATE, ...result.searchState };
  }
}

function getNextQuery() {
  // 40% chance to generate a fresh dynamic query for variety
  if (Math.random() < 0.4) {
    return generateDynamicQuery();
  }
  if (searchState.usedQueries.length >= SEARCH_QUERIES.length) {
    searchState.usedQueries = [];
  }
  const available = [];
  for (let i = 0; i < SEARCH_QUERIES.length; i++) {
    if (!searchState.usedQueries.includes(i)) {
      available.push(i);
    }
  }
  const idx = available[Math.floor(Math.random() * available.length)];
  searchState.usedQueries.push(idx);
  return SEARCH_QUERIES[idx];
}

function simulateHumanScrollInPage() {
  const scrollAmount = Math.floor(Math.random() * 450) + 180;
  window.scrollBy({ top: scrollAmount, behavior: "smooth" });
}

function getRandomDelayMs() {
  const min = Math.max(1000, parseInt(searchState.millisecondsMin, 10) || 8000);
  const max = Math.max(min, parseInt(searchState.millisecondsMax, 10) || min);
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function notifyPopup(message) {
  chrome.runtime.sendMessage(message).catch(() => {
    // Popup may be closed; ignore.
  });
}

function isRestrictedUrl(url) {
  if (!url) return true;
  return (
    url.startsWith("chrome://") ||
    url.startsWith("brave://") ||
    url.startsWith("edge://") ||
    url.startsWith("about:") ||
    url.startsWith("chrome-extension://") ||
    url.startsWith("extension://") ||
    url.startsWith("https://chrome.google.com/webstore") ||
    url.startsWith("https://chromewebstore.google.com")
  );
}

async function getOrCreateSearchTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs[0];

  if (activeTab && !isRestrictedUrl(activeTab.url)) {
    return activeTab.id;
  }

  const created = await chrome.tabs.create({
    url: "https://www.bing.com/",
    active: true,
  });
  return created.id;
}

function debuggerAttach(tabId) {
  return new Promise((resolve, reject) => {
    chrome.debugger.attach({ tabId }, "1.3", () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      searchState.debuggerAttached = true;
      resolve();
    });
  });
}

function debuggerDetach(tabId) {
  return new Promise((resolve) => {
    if (!tabId || !searchState.debuggerAttached) {
      searchState.debuggerAttached = false;
      resolve();
      return;
    }
    chrome.debugger.detach({ tabId }, () => {
      // Ignore lastError if already detached
      void chrome.runtime.lastError;
      searchState.debuggerAttached = false;
      resolve();
    });
  });
}

function debuggerSend(tabId, method, params) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand({ tabId }, method, params, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

async function applyDeviceEmulation(tabId, deviceKey) {
  const device = DEVICES[deviceKey];
  await debuggerSend(tabId, "Network.setUserAgentOverride", {
    userAgent: device.userAgent,
    acceptLanguage: "en-US,en;q=0.9",
    platform: device.platform,
    userAgentMetadata: device.metadata,
  });

  if (device.mobile) {
    await debuggerSend(tabId, "Emulation.setDeviceMetricsOverride", {
      width: device.width,
      height: device.height,
      deviceScaleFactor: device.deviceScaleFactor,
      mobile: true,
      screenWidth: device.width,
      screenHeight: device.height,
      positionX: 0,
      positionY: 0,
      screenOrientation: { type: "portraitPrimary", angle: 0 },
    });
    await debuggerSend(tabId, "Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 5,
    });
  } else {
    await debuggerSend(tabId, "Emulation.clearDeviceMetricsOverride", {});
    await debuggerSend(tabId, "Emulation.setTouchEmulationEnabled", {
      enabled: false,
    });
  }
}

function scheduleNextSearch() {
  const delayMs = getRandomDelayMs();
  const delayInMinutes = Math.max(delayMs / 60000, 0.08);
  chrome.alarms.create(ALARM_NAME, { delayInMinutes });
}

async function performSingleSearch() {
  if (!searchState.isRunning || !searchState.tabId) return;

  const query = getNextQuery();
  const searchUrl = BING_SEARCH_URL.replace("{q}", encodeURIComponent(query));

  try {
    await chrome.tabs.update(searchState.tabId, { url: searchUrl });
    // Human-like scroll after page settles
    setTimeout(() => {
      if (!searchState.isRunning || !searchState.tabId) return;
      chrome.scripting
        .executeScript({
          target: { tabId: searchState.tabId },
          func: simulateHumanScrollInPage,
        })
        .catch(() => {});
    }, 2500);
  } catch (err) {
    await stopSearches(`Tab error: ${err.message}`);
    return;
  }

  searchState.currentSearch += 1;
  searchState.overallCurrent += 1;

  const progress = Math.min(
    100,
    Math.round((searchState.overallCurrent / searchState.overallTotal) * 100)
  );

  notifyPopup({
    type: "progress",
    progress,
    currentSearch: searchState.currentSearch,
    totalSearches: searchState.totalSearches,
    overallCurrent: searchState.overallCurrent,
    overallTotal: searchState.overallTotal,
    phase: searchState.phase,
    query,
  });

  if (searchState.currentSearch < searchState.totalSearches) {
    await saveState();
    scheduleNextSearch();
  } else {
    await handlePhaseComplete();
  }
}

async function handlePhaseComplete() {
  if (
    searchState.searchType === "desktopMobile" &&
    searchState.phase === "desktop"
  ) {
    searchState.phase = "mobile";
    searchState.currentSearch = 0;
    searchState.totalSearches = searchState.mobileSearches;

    try {
      await debuggerAttach(searchState.tabId);
      await applyDeviceEmulation(searchState.tabId, "phone");
    } catch (err) {
      await stopSearches(`Mobile emulation failed: ${err.message}`);
      return;
    }

    notifyPopup({
      type: "phaseChange",
      phase: "mobile",
      currentSearch: 0,
      totalSearches: searchState.totalSearches,
      overallCurrent: searchState.overallCurrent,
      overallTotal: searchState.overallTotal,
    });

    await saveState();
    scheduleNextSearch();
    return;
  }

  await completeSearches();
}

async function resetRuntimeState() {
  const preservedSettings = {
    millisecondsMin: searchState.millisecondsMin,
    millisecondsMax: searchState.millisecondsMax,
    desktopSearches: searchState.desktopSearches,
    mobileSearches: searchState.mobileSearches,
    openRewardsOnComplete: searchState.openRewardsOnComplete,
  };
  searchState = { ...DEFAULT_STATE, ...preservedSettings };
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.storage.local.remove("searchState");
}

async function cleanupDebugger() {
  if (searchState.tabId && searchState.debuggerAttached) {
    try {
      await applyDeviceEmulation(searchState.tabId, "desktop");
    } catch {
      // Tab may already be closed or navigated to restricted URL
    }
    await debuggerDetach(searchState.tabId);
  }
}

async function completeSearches() {
  const tabId = searchState.tabId;

  searchState.isRunning = false;
  await cleanupDebugger();

  await resetRuntimeState();

  // Auto-claim ready points on the dashboard after searches finish
  try {
    await claimReadyPoints(tabId);
  } catch {
    // Ignore if dashboard cannot be scripted (e.g. in Edge)
  }

  notifyPopup({ type: "complete" });
}

async function stopSearches(errorMessage = null) {
  searchState.isRunning = false;
  await cleanupDebugger();
  await resetRuntimeState();
  notifyPopup({ type: "stopped", error: errorMessage });
}

async function startSearches(searchType, settings) {
  await loadState();
  if (searchState.isRunning) {
    return { success: false, error: "Searches are already running." };
  }

  const rawDesktop = parseInt(settings.desktopSearches, 10);
  const rawMobile = parseInt(settings.mobileSearches, 10);
  const desktopCount = Number.isNaN(rawDesktop) ? 30 : Math.max(0, rawDesktop);
  const mobileCount = Number.isNaN(rawMobile) ? 20 : Math.max(0, rawMobile);

  let effectiveType = searchType;
  if (effectiveType === "desktop" && desktopCount === 0) {
    return { success: false, error: "Desktop searches already at 0 remaining." };
  }
  if (effectiveType === "mobile" && mobileCount === 0) {
    return { success: false, error: "Mobile searches already at 0 remaining." };
  }
  if (effectiveType === "desktopMobile") {
    if (desktopCount === 0 && mobileCount === 0) {
      return { success: false, error: "All Desktop & Mobile searches already completed." };
    }
    if (desktopCount === 0) effectiveType = "mobile";
    else if (mobileCount === 0) effectiveType = "desktop";
  }

  searchType = effectiveType;
  const minDelay = Math.max(1000, parseInt(settings.millisecondsMin, 10) || 8000);
  const maxDelay = Math.max(minDelay, parseInt(settings.millisecondsMax, 10) || 12000);

  let overallTotal = desktopCount;
  if (searchType === "mobile") overallTotal = mobileCount;
  if (searchType === "desktopMobile") overallTotal = desktopCount + mobileCount;

  let tabId;
  try {
    tabId = await getOrCreateSearchTab();
  } catch (err) {
    return { success: false, error: `Could not access tab: ${err.message}` };
  }

  searchState = {
    ...DEFAULT_STATE,
    isRunning: true,
    currentSearch: 0,
    totalSearches: searchType === "mobile" ? mobileCount : desktopCount,
    overallCurrent: 0,
    overallTotal,
    tabId,
    searchType,
    phase: searchType === "mobile" ? "mobile" : "desktop",
    millisecondsMin: minDelay,
    millisecondsMax: maxDelay,
    desktopSearches: desktopCount,
    mobileSearches: mobileCount,
    openRewardsOnComplete: Boolean(settings.openRewardsOnComplete),
    debuggerAttached: false,
    usedQueries: [],
  };

  if (searchType === "mobile") {
    try {
      await debuggerAttach(tabId);
      await applyDeviceEmulation(tabId, "phone");
    } catch (err) {
      await resetRuntimeState();
      return {
        success: false,
        error: `Failed to enable mobile emulation: ${err.message}`,
      };
    }
  }

  await saveState();
  performSingleSearch();
  return { success: true };
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await loadState();
    if (searchState.isRunning) {
      performSingleSearch();
    }
  } else if (alarm.name === DAILY_CHECK_ALARM) {
    await checkAndRunDailyAutomation();
  }
});

function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

async function ensureDailyAlarm() {
  const existing = await chrome.alarms.get(DAILY_CHECK_ALARM);
  if (!existing) {
    chrome.alarms.create(DAILY_CHECK_ALARM, {
      delayInMinutes: 1,
      periodInMinutes: 30,
    });
  }
}

function extractRewardsInfoInPage() {
  const bodyText = document.body ? document.body.innerText : "";

  // Name on dashboard (e.g. <p class="pii text-pageHeader">DeckX Offical</p>)
  const nameEl = document.querySelector("p.pii.text-pageHeader, p.pii");
  const displayName = nameEl ? nameEl.innerText.trim() : null;

  // Level (Member / Silver / Gold)
  const levelMatch = bodyText.match(/\b(Member|Silver|Gold)\b/);
  const levelName = levelMatch ? levelMatch[1] : null;

  // Points to go: 321
  const toGoMatch = bodyText.match(/Points to go:\s*([\d,]+)/i);
  const pointsToGo = toGoMatch ? parseInt(toGoMatch[1].replace(/,/g, ""), 10) : null;

  // Progress bar percentage
  const pb = document.querySelector('[role="progressbar"][aria-valuenow]');
  const levelPct = pb ? parseInt(pb.getAttribute("aria-valuenow"), 10) || 0 : 0;

  // Available points
  let availablePoints = null;
  const availMatch = bodyText.match(/Available points\s+([\d,]+)/i);
  if (availMatch) {
    availablePoints = parseInt(availMatch[1].replace(/,/g, ""), 10);
  } else {
    const headerPts = document.querySelector('button[aria-label*="points" i]');
    if (headerPts) {
      const m = (headerPts.getAttribute("aria-label") || "").match(/([\d,]+)\s*points/i);
      if (m) availablePoints = parseInt(m[1].replace(/,/g, ""), 10);
    }
  }

  // Auto-detect recommended Desktop & Mobile search counts from Rewards page data
  let desktop = null;
  let mobile = null;
  const rawHtml = document.documentElement ? document.documentElement.innerHTML : "";
  const ppsMatch = rawHtml.match(/\\?"pointsPerSearch\\?":\s*(\d+)/);
  const ptsPerSearch = ppsMatch ? Math.max(1, parseInt(ppsMatch[1], 10)) : 3;

  // If Points breakdown modal is open ("Bing search 15/15"), calculate exact remaining
  const breakdownMatch = bodyText.match(/Bing search\s+(\d+)\s*\/\s*(\d+)/i);
  if (breakdownMatch) {
    const curPts = parseInt(breakdownMatch[1], 10);
    const maxPts = parseInt(breakdownMatch[2], 10);
    const remainingPts = Math.max(0, maxPts - curPts);
    desktop = remainingPts === 0 ? 0 : Math.ceil(remainingPts / ptsPerSearch);
    mobile = 0;
  } else {
    const levelNum = levelName === "Gold" ? 3 : levelName === "Silver" ? 2 : 1;
    const capMatch = rawHtml.match(
      new RegExp(`\\\\?"newLevel${levelNum}\\\\?":\\s*\\\\?"(\\d+)\\\\?"`)
    );
    if (capMatch) {
      const dailyMaxPts = parseInt(capMatch[1], 10);
      if (dailyMaxPts > 0) {
        desktop = Math.ceil(dailyMaxPts / ptsPerSearch);
        mobile = desktop;
      }
    } else if (levelName) {
      // Fallback by tier if inline JSON isn't present on current view
      desktop = levelNum === 1 ? 5 : levelNum === 2 ? 10 : 30;
      mobile = levelNum === 1 ? 5 : levelNum === 2 ? 10 : 20;
    }
  }

  return {
    displayName,
    levelName,
    availablePoints,
    pointsToGo,
    levelPct,
    desktop,
    mobile,
  };
}

async function fetchRemainingSearchCounts() {
  try {
    const tabs = await chrome.tabs.query({
      url: ["https://rewards.bing.com/*", "https://rewards.microsoft.com/*"],
    });

    if (tabs.length > 0) {
      const res = await chrome.scripting.executeScript({
        target: { tabId: tabs[0].id },
        func: extractRewardsInfoInPage,
      });
      const profile = res?.[0]?.result;
      if (profile && (profile.displayName || profile.availablePoints !== null)) {
        await chrome.storage.local.set({ cachedRewardsProfile: profile });
        return {
          desktop: profile.desktop,
          mobile: profile.mobile,
          profile,
        };
      }
    }

    const cached = await chrome.storage.local.get("cachedRewardsProfile");
    if (cached.cachedRewardsProfile) {
      const p = cached.cachedRewardsProfile;
      return {
        desktop: p.desktop ?? null,
        mobile: p.mobile ?? null,
        profile: p,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function checkAndRunDailyAutomation() {
  await loadState();
  if (searchState.isRunning || tasksRunning) return;

  const data = await chrome.storage.local.get([
    "userSettings",
    "lastAutoRunDate",
  ]);
  const settings = data.userSettings || {};
  if (!settings.autoRunDaily) return;

  const today = getTodayDateString();
  if (data.lastAutoRunDate === today) return;

  // Mark today as run to prevent duplicate runs
  await chrome.storage.local.set({ lastAutoRunDate: today });

  // Small random jitter (5-15s) before starting
  const jitter = Math.floor(Math.random() * 10000) + 5000;
  await new Promise((r) => setTimeout(r, jitter));

  await loadState();
  if (searchState.isRunning || tasksRunning) return;

  // 1. Run Dashboard Tasks first
  try {
    tasksRunning = true;
    tasksStopRequested = false;
    await runDashboardTasks({
      isStopped: () => tasksStopRequested,
      onProgress: ({ current, total, title }) => {
        const progress = total > 0 ? Math.round((current / total) * 100) : 0;
        notifyPopup({ type: "taskProgress", progress, current, total, title });
      },
    });
  } catch {
    // Continue to searches even if dashboard tasks hit an issue
  } finally {
    tasksRunning = false;
  }

  if (tasksStopRequested) {
    tasksStopRequested = false;
    return;
  }

  // 2. Auto-detect remaining Desktop + Mobile searches if signed in
  const detected = await fetchRemainingSearchCounts();
  const desktopCount =
    detected && detected.desktop !== null
      ? detected.desktop
      : settings.desktopSearches || 30;
  const mobileCount =
    detected && detected.mobile !== null
      ? detected.mobile
      : settings.mobileSearches || 20;

  if (desktopCount === 0 && mobileCount === 0) {
    return;
  }

  const searchMode =
    desktopCount > 0 && mobileCount > 0
      ? "desktopMobile"
      : desktopCount > 0
      ? "desktop"
      : "mobile";

  await startSearches(searchMode, {
    desktopSearches: Math.max(1, desktopCount),
    mobileSearches: Math.max(1, mobileCount),
    millisecondsMin: settings.millisecondsMin || 15000,
    millisecondsMax: settings.millisecondsMax || 35000,
    openRewardsOnComplete: Boolean(settings.openRewardsOnComplete),
  });
}

chrome.runtime.onStartup.addListener(() => {
  ensureDailyAlarm();
  checkAndRunDailyAutomation();
});

chrome.runtime.onInstalled.addListener(() => {
  ensureDailyAlarm();
});

ensureDailyAlarm();

chrome.debugger.onDetach.addListener(async (source) => {
  await loadState();
  if (searchState.isRunning && source.tabId === searchState.tabId) {
    searchState.debuggerAttached = false;
    await stopSearches("Debugger was detached.");
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await loadState();
  if (searchState.isRunning && tabId === searchState.tabId) {
    searchState.debuggerAttached = false;
    await stopSearches("Search tab was closed.");
  }
});

let tasksRunning = false;
let tasksStopRequested = false;

async function startDashboardTasks() {
  await loadState();
  if (searchState.isRunning || tasksRunning) {
    return { success: false, error: "Another automation is already running." };
  }

  tasksRunning = true;
  tasksStopRequested = false;

  runDashboardTasks({
    isStopped: () => tasksStopRequested,
    onProgress: ({ current, total, title }) => {
      const progress = total > 0 ? Math.round((current / total) * 100) : 0;
      notifyPopup({
        type: "taskProgress",
        progress,
        current,
        total,
        title,
      });
    },
  })
    .then((result) => {
      const wasStopped = tasksStopRequested;
      tasksRunning = false;
      tasksStopRequested = false;
      if (wasStopped) {
        notifyPopup({ type: "stopped" });
      } else {
        notifyPopup({
          type: "tasksComplete",
          completed: result.completed,
          total: result.total,
        });
      }
    })
    .catch((err) => {
      tasksRunning = false;
      tasksStopRequested = false;
      notifyPopup({
        type: "stopped",
        error: `Dashboard tasks failed: ${err.message}`,
      });
    });

  return { success: true };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "startSearches") {
    startSearches(message.searchType, message.settings).then(sendResponse);
    return true;
  }

  if (message.type === "startDashboardTasks") {
    startDashboardTasks().then(sendResponse);
    return true;
  }

  if (message.type === "getRemainingCounts") {
    fetchRemainingSearchCounts().then((counts) => {
      sendResponse({ counts });
    });
    return true;
  }

  if (message.type === "stopSearches") {
    tasksStopRequested = true;
    stopSearches().then(() => sendResponse({ success: true }));
    return true;
  }

  if (message.type === "getState") {
    Promise.all([
      loadState(),
      chrome.storage.local.get("lastAutoRunDate"),
    ]).then(([, storage]) => {
      const progress =
        searchState.overallTotal > 0
          ? Math.round(
              (searchState.overallCurrent / searchState.overallTotal) * 100
            )
          : 0;
      sendResponse({
        isRunning: searchState.isRunning || tasksRunning,
        isTasksRunning: tasksRunning,
        progress,
        currentSearch: searchState.currentSearch,
        totalSearches: searchState.totalSearches,
        overallCurrent: searchState.overallCurrent,
        overallTotal: searchState.overallTotal,
        phase: searchState.phase,
        searchType: searchState.searchType,
        lastAutoRunDate: storage.lastAutoRunDate || null,
      });
    });
    return true;
  }
});
