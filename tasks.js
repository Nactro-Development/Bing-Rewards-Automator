const DASHBOARD_URL = "https://rewards.bing.com/dashboard";
const EARN_URL = "https://rewards.bing.com/earn";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForTabComplete(tabId, timeoutMs = 15000, waitForReload = false) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }, timeoutMs);

    function listener(updatedId, info) {
      if (updatedId === tabId && info.status === "complete") {
        if (!done) {
          done = true;
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      }
    }

    chrome.tabs.onUpdated.addListener(listener);

    if (!waitForReload) {
      chrome.tabs.get(tabId, (tab) => {
        if (!chrome.runtime.lastError && tab && tab.status === "complete") {
          if (!done) {
            done = true;
            clearTimeout(timer);
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          }
        }
      });
    }
  });
}

async function openDashboardTab() {
  const existing = await chrome.tabs.query({
    url: ["https://rewards.bing.com/*", "https://rewards.microsoft.com/*"],
    currentWindow: true,
  });

  if (existing.length > 0) {
    const tab = existing[0];
    if (tab.url && tab.url.startsWith(DASHBOARD_URL)) {
      await chrome.tabs.update(tab.id, { active: true });
      await waitForTabComplete(tab.id, 10000, false);
      await sleep(1000);
      return tab.id;
    }
    await chrome.tabs.update(tab.id, { url: DASHBOARD_URL, active: true });
    await waitForTabComplete(tab.id, 15000, true);
    await sleep(2500);
    return tab.id;
  }

  const created = await chrome.tabs.create({ url: DASHBOARD_URL, active: true });
  await waitForTabComplete(created.id, 15000, true);
  await sleep(2500);
  return created.id;
}

/**
 * Runs inside the rewards.bing.com/dashboard page to collect clickable uncompleted task cards.
 * Marks each candidate with a temporary data attribute so we can click them sequentially.
 */
function claimReadyPointsInPage() {
  const buttons = document.querySelectorAll("button");
  let clickedMain = false;

  for (const btn of buttons) {
    const t = (btn.innerText || "").trim();
    if (/ready to claim/i.test(t) && /\bclaim\b/i.test(t) && !btn.disabled) {
      btn.scrollIntoView({ behavior: "smooth", block: "center" });
      btn.click();
      clickedMain = true;
      break;
    }
  }

  return clickedMain;
}

function claimDialogButtonInPage() {
  const dialogBtns = document.querySelectorAll(
    '[role="dialog"] button, section[role="dialog"] button, button'
  );
  for (const btn of dialogBtns) {
    if (btn.disabled || btn.getAttribute("data-disabled") === "true") continue;
    const t = (btn.innerText || "").replace(/\s+/g, " ").trim();
    if (/ready to claim/i.test(t)) continue;
    if (
      /\bclaim points\b/i.test(t) ||
      /^(claim|claim now|claim all)$/i.test(t)
    ) {
      btn.scrollIntoView({ behavior: "smooth", block: "center" });
      btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      btn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      btn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      btn.click();
      return true;
    }
  }
  return false;
}

export async function claimReadyPoints(existingTabId = null) {
  let tabId = existingTabId;
  if (!tabId) {
    tabId = await openDashboardTab();
  } else {
    await chrome.tabs.update(tabId, { url: DASHBOARD_URL, active: true });
    await waitForTabComplete(tabId, 15000, true);
    await sleep(2500);
  }

  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      func: claimReadyPointsInPage,
    });
    const clicked = res?.[0]?.result;
    if (clicked) {
      await sleep(1800);
      await chrome.scripting.executeScript({
        target: { tabId },
        func: claimDialogButtonInPage,
      });
      await sleep(1500);
    }
    return Boolean(clicked);
  } catch {
    return false;
  }
}

function scanDashboardTasksInPage() {
  const candidates = [];
  let idx = 0;
  const seen = new Set();

  // 1. Modern rewards.bing.com/dashboard (React-Aria <a data-rac href="...bing.com/search...">)
  //    plus legacy mee-card / .c-card selectors
  const elements = document.querySelectorAll(
    'a[data-rac][href], a[href*="bing.com/search"], mee-card, [data-bi-id], .c-card, a.ds-card-sec, div[class*="offer"]'
  );

  for (const el of elements) {
    const link =
      el.tagName === "A"
        ? el
        : el.querySelector("a.actionLink, a[href], button");
    if (!link || seen.has(link)) continue;

    const text = (el.innerText || "").replace(/\s+/g, " ").trim();
    const aria = (
      link.getAttribute("aria-label") ||
      el.getAttribute("aria-label") ||
      ""
    ).toLowerCase();

    const lowerText = text.toLowerCase();
    // Skip already completed or disabled cards
    const isDisabled =
      link.getAttribute("data-disabled") === "true" ||
      link.getAttribute("aria-disabled") === "true" ||
      el.getAttribute("data-disabled") === "true";
    const hasCheckmark = Boolean(
      el.querySelector(
        ".mee-icon-SkypeCircleCheck, .mee-icon-CheckMark, [data-icon-name*='Check'], [aria-label*='Completed' i], [title*='Completed' i]"
      )
    );
    if (
      isDisabled ||
      hasCheckmark ||
      aria.includes("completed") ||
      aria.includes("earned") ||
      /\bcompleted\b/i.test(lowerText)
    ) {
      continue;
    }

    // Skip extension store, Xbox, app store, and multi-step quest punchcard links
    const href = link.getAttribute("href") || "";
    const lowerHref = href.toLowerCase();
    if (
      lowerHref.includes("microsoftedge.microsoft.com") ||
      lowerHref.includes("chrome.google.com/webstore") ||
      lowerHref.includes("chromewebstore.google.com") ||
      lowerHref.includes("xbox.com") ||
      lowerHref.includes("play.google.com") ||
      lowerHref.includes("apps.apple.com") ||
      lowerHref.includes("/earn/quest/")
    ) {
      continue;
    }

    // Require an active "+ <points>" badge (e.g. + 10, +5) so completed cards
    // whose point badge turned into a checkmark SVG are never clicked again.
    const hasPoints = /\+\s*\d+/.test(text);
    if (!hasPoints && !link.classList.contains("actionLink")) {
      continue;
    }

    const marker = `rsa-task-${idx++}`;
    link.setAttribute("data-rsa-task", marker);
    seen.add(link);

    const rawLines = (el.innerText || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    candidates.push({
      marker,
      key: href || rawLines[0] || marker,
      title: rawLines[0] || "Reward Task",
    });
  }

  return candidates;
}

function clickDashboardTaskInPage(marker) {
  const el = document.querySelector(`[data-rsa-task="${marker}"]`);
  if (!el) return false;
  if (el.tagName === "A" && el.getAttribute("href")) {
    el.setAttribute("target", "_blank");
    el.setAttribute("rel", "noopener noreferrer");
  }
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.click();
  return true;
}

/**
 * Runs inside an opened Bing task tab to handle Daily Polls or simple Quizzes.
 */
async function handleBingActivityInPage() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // 1. Daily Poll (#btoption0 / #btoption1)
  const pollOption = document.querySelector("#btoption0, .bt_poll .bt_option");
  if (pollOption) {
    pollOption.click();
    await wait(1500);
    return "poll";
  }

  // 2. Bing Quiz (#rqStartQuiz or .rqOption)
  const startQuiz = document.querySelector("#rqStartQuiz");
  if (startQuiz) {
    startQuiz.click();
    await wait(2000);
  }

  // Click through up to 10 quiz questions if present
  for (let step = 0; step < 10; step++) {
    const option = document.querySelector(
      ".rqOption:not(.rqCorrect):not(.rqIncorrect), #currentQuestionContainer .b_cards, .wk_OptionClick"
    );
    if (!option) break;
    option.click();
    await wait(1800);
  }

  return "visited";
}

function getTodayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

async function getCompletedKeysToday() {
  const today = getTodayKey();
  const data = await chrome.storage.local.get("completedTaskHistory");
  const hist = data.completedTaskHistory;
  if (!hist || hist.date !== today || !Array.isArray(hist.keys)) {
    return new Set();
  }
  return new Set(hist.keys);
}

async function markTaskCompletedToday(key) {
  const today = getTodayKey();
  const keys = await getCompletedKeysToday();
  keys.add(key);
  await chrome.storage.local.set({
    completedTaskHistory: { date: today, keys: Array.from(keys) },
  });
}

async function processRewardsPage({ tabId, pageUrl, isStopped, onProgress, offset, totalEstimate }) {
  await chrome.tabs.update(tabId, { url: pageUrl, active: true });
  await waitForTabComplete(tabId, 15000, true);
  await sleep(2500);

  if (isStopped()) return { completed: 0, total: 0 };

  const dashTab = await chrome.tabs.get(tabId);
  if (
    !dashTab.url ||
    (!dashTab.url.startsWith("https://rewards.bing.com") &&
      !dashTab.url.startsWith("https://rewards.microsoft.com"))
  ) {
    if (
      dashTab.url &&
      (dashTab.url.includes("login.") ||
        dashTab.url.includes("signin") ||
        dashTab.url.includes("oauth"))
    ) {
      throw new Error("Please sign in to your Microsoft Rewards account first.");
    }
    throw new Error(`Unexpected rewards URL: ${dashTab.url || "unknown"}`);
  }

  let tasks;
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      func: scanDashboardTasksInPage,
    });
    tasks = res?.[0]?.result;
  } catch (err) {
    if (err.message && err.message.toLowerCase().includes("extensions gallery")) {
      throw new Error(
        "Microsoft Edge blocks extensions from scripting rewards.bing.com. Use Desktop/Mobile/Both searches in Edge, or load this extension in Brave/Chrome for Auto Dashboard Tasks."
      );
    }
    throw new Error(`Cannot script (${dashTab.url}): ${err.message}`);
  }

  const rawList = Array.isArray(tasks) ? tasks : [];
  const completedToday = await getCompletedKeysToday();
  const taskList = rawList.filter((t) => !completedToday.has(t.key));
  let completed = 0;

  for (let i = 0; i < taskList.length; i++) {
    if (isStopped()) break;

    const task = taskList[i];
    onProgress({
      current: offset + i + 1,
      total: Math.max(totalEstimate, offset + taskList.length),
      title: task.title,
    });

    let openedTabId = null;
    const onCreated = (tab) => {
      if (tab.openerTabId === tabId || !openedTabId) {
        openedTabId = tab.id;
      }
    };
    chrome.tabs.onCreated.addListener(onCreated);

    const currentDash = await chrome.tabs.get(tabId).catch(() => null);
    if (
      !currentDash ||
      !currentDash.url ||
      (!currentDash.url.startsWith("https://rewards.bing.com") &&
        !currentDash.url.startsWith("https://rewards.microsoft.com"))
    ) {
      await chrome.tabs.update(tabId, { url: pageUrl, active: true });
      await waitForTabComplete(tabId, 15000, true);
      await sleep(2000);
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: clickDashboardTaskInPage,
        args: [task.marker],
      });
    } catch {
      chrome.tabs.onCreated.removeListener(onCreated);
      continue;
    }

    await sleep(2000);
    chrome.tabs.onCreated.removeListener(onCreated);

    if (openedTabId && openedTabId !== tabId) {
      await waitForTabComplete(openedTabId, 12000, true);
      await sleep(1500);

      try {
        await chrome.scripting.executeScript({
          target: { tabId: openedTabId },
          func: handleBingActivityInPage,
        });
      } catch {
        // External/non-Bing URLs may not match host_permissions; visiting is enough
      }

      await sleep(2000);
      await chrome.tabs.remove(openedTabId).catch(() => {});
    } else {
      const afterTab = await chrome.tabs.get(tabId).catch(() => null);
      if (
        afterTab &&
        afterTab.url &&
        !afterTab.url.startsWith(pageUrl)
      ) {
        await waitForTabComplete(tabId, 12000, false);
        await sleep(2500);
        await chrome.tabs.update(tabId, { url: pageUrl, active: true });
        await waitForTabComplete(tabId, 15000, true);
        await sleep(1500);
      }
    }

    await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    await markTaskCompletedToday(task.key);
    completed += 1;
    await sleep(1500);
  }

  return { completed, total: taskList.length };
}

export async function runDashboardTasks({ isStopped, onProgress }) {
  const tabId = await openDashboardTab();
  if (isStopped()) return { completed: 0, total: 0 };

  const dashRes = await processRewardsPage({
    tabId,
    pageUrl: DASHBOARD_URL,
    isStopped,
    onProgress,
    offset: 0,
    totalEstimate: 3,
  });

  if (isStopped()) return dashRes;

  const earnRes = await processRewardsPage({
    tabId,
    pageUrl: EARN_URL,
    isStopped,
    onProgress,
    offset: dashRes.completed,
    totalEstimate: dashRes.total,
  });

  await claimReadyPoints(tabId);
  return {
    completed: dashRes.completed + earnRes.completed,
    total: dashRes.total + earnRes.total,
  };
}
