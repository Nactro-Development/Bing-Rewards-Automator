const STORAGE_KEY = "userSettings";

const els = {
  desktopBtn: document.getElementById("desktopBtn"),
  mobileBtn: document.getElementById("mobileBtn"),
  bothBtn: document.getElementById("bothBtn"),
  tasksBtn: document.getElementById("tasksBtn"),
  stopBtn: document.getElementById("stopBtn"),
  startActions: document.getElementById("startActions"),
  stopSection: document.getElementById("stopSection"),
  statusBadge: document.getElementById("statusBadge"),
  headerTitle: document.getElementById("headerTitle"),
  levelPill: document.getElementById("levelPill"),
  availablePointsValue: document.getElementById("availablePointsValue"),
  alertBox: document.getElementById("alertBox"),
  progressLabel: document.getElementById("progressLabel"),
  progressPercent: document.getElementById("progressPercent"),
  progressBar: document.getElementById("progressBar"),
  desktopCount: document.getElementById("desktopCount"),
  mobileCount: document.getElementById("mobileCount"),
  minDelay: document.getElementById("minDelay"),
  maxDelay: document.getElementById("maxDelay"),
  openRewardsCheck: document.getElementById("openRewardsCheck"),
  autoRunDailyCheck: document.getElementById("autoRunDailyCheck"),
  lastAutoRunText: document.getElementById("lastAutoRunText"),
  safePresetBtn: document.getElementById("safePresetBtn"),
};

const DEFAULT_SETTINGS = {
  desktopSearches: 30,
  mobileSearches: 20,
  millisecondsMin: 15000,
  millisecondsMax: 35000,
  openRewardsOnComplete: false,
  autoRunDaily: false,
};

function showAlert(message, isSuccess = false) {
  els.alertBox.textContent = message;
  els.alertBox.classList.remove("hidden", "alert-success");
  if (isSuccess) {
    els.alertBox.classList.add("alert-success");
  }
}

function hideAlert() {
  els.alertBox.classList.add("hidden");
}

function setProgress(percent, label) {
  const safePercent = Math.max(0, Math.min(100, percent || 0));
  els.progressBar.style.width = `${safePercent}%`;
  els.progressPercent.textContent = `${safePercent}%`;
  if (label !== undefined) {
    els.progressLabel.textContent = label;
  }
}

function setRunningUI(isRunning, phase = null) {
  els.startActions.classList.toggle("hidden", isRunning);
  const tasksCard = els.tasksBtn.closest(".tasks-card");
  if (tasksCard) tasksCard.classList.toggle("hidden", isRunning);
  els.stopSection.classList.toggle("hidden", !isRunning);

  els.desktopCount.disabled = isRunning;
  els.mobileCount.disabled = isRunning;
  els.minDelay.disabled = isRunning;
  els.maxDelay.disabled = isRunning;
  els.openRewardsCheck.disabled = isRunning;
  els.autoRunDailyCheck.disabled = isRunning;
  els.safePresetBtn.disabled = isRunning;

  if (isRunning) {
    if (phase === "tasks") {
      els.statusBadge.textContent = "Tasks";
    } else {
      els.statusBadge.textContent = phase === "mobile" ? "Mobile" : "Desktop";
    }
    els.statusBadge.classList.add("badge-running");
  } else {
    els.statusBadge.textContent = "Idle";
    els.statusBadge.classList.remove("badge-running");
  }
}

function readSettingsFromInputs() {
  const desktopSearches = Math.max(0, parseInt(els.desktopCount.value, 10) || 0);
  const mobileSearches = Math.max(0, parseInt(els.mobileCount.value, 10) || 0);
  const millisecondsMin = Math.max(1000, parseInt(els.minDelay.value, 10) || 15000);
  const millisecondsMax = Math.max(
    millisecondsMin,
    parseInt(els.maxDelay.value, 10) || millisecondsMin
  );
  const openRewardsOnComplete = els.openRewardsCheck.checked;
  const autoRunDaily = els.autoRunDailyCheck.checked;

  return {
    desktopSearches,
    mobileSearches,
    millisecondsMin,
    millisecondsMax,
    openRewardsOnComplete,
    autoRunDaily,
  };
}

async function saveSettings() {
  const settings = readSettingsFromInputs();
  await chrome.storage.local.set({ [STORAGE_KEY]: settings });
}

async function loadSettings() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const settings = { ...DEFAULT_SETTINGS, ...(result[STORAGE_KEY] || {}) };
  els.desktopCount.value = settings.desktopSearches;
  els.mobileCount.value = settings.mobileSearches;
  els.minDelay.value = settings.millisecondsMin;
  els.maxDelay.value = settings.millisecondsMax;
  els.openRewardsCheck.checked = Boolean(settings.openRewardsOnComplete);
  els.autoRunDailyCheck.checked = Boolean(settings.autoRunDaily);
}

async function syncState() {
  const state = await chrome.runtime.sendMessage({ type: "getState" });
  if (state && state.lastAutoRunDate) {
    els.lastAutoRunText.textContent = `Last auto-run: ${state.lastAutoRunDate}`;
  } else {
    els.lastAutoRunText.textContent = "Last auto-run: Never";
  }
  if (state && state.isRunning) {
    if (state.isTasksRunning) {
      setRunningUI(true, "tasks");
      setProgress(undefined, "Running dashboard tasks...");
    } else {
      setRunningUI(true, state.phase);
      const phaseName = state.phase === "mobile" ? "Mobile" : "Desktop";
      setProgress(
        state.progress,
        `${phaseName}: ${state.currentSearch}/${state.totalSearches} (Total ${state.overallCurrent}/${state.overallTotal})`
      );
    }
  } else {
    setRunningUI(false);
    setProgress(0, "Ready to start");
    // Auto-detect remaining Desktop & Mobile search counts + profile info
    chrome.runtime.sendMessage({ type: "getRemainingCounts" }).then((res) => {
      if (res && res.counts) {
        if (res.counts.desktop !== null && res.counts.desktop !== undefined) {
          els.desktopCount.value = res.counts.desktop;
        }
        if (res.counts.mobile !== null && res.counts.mobile !== undefined) {
          els.mobileCount.value = res.counts.mobile;
        }
        saveSettings();

        const p = res.counts.profile;
        if (p) {
          if (p.displayName) {
            els.headerTitle.textContent = p.displayName;
          }
          if (p.levelName) {
            els.levelPill.textContent = p.levelName;
          }
          if (p.availablePoints !== null) {
            els.availablePointsValue.textContent = p.availablePoints.toLocaleString();
          }
          if (p.pointsToGo !== null) {
            setProgress(p.levelPct, `Points to go: ${p.pointsToGo}`);
          }
        }
      }
    }).catch(() => {});
  }
}

async function startTasks() {
  hideAlert();
  setRunningUI(true, "tasks");
  setProgress(0, "Opening Rewards dashboard...");

  const response = await chrome.runtime.sendMessage({
    type: "startDashboardTasks",
  });

  if (!response || !response.success) {
    setRunningUI(false);
    setProgress(0, "Ready to start");
    showAlert(response?.error || "Failed to start dashboard tasks.");
  }
}

async function start(searchType) {
  hideAlert();
  await saveSettings();
  const settings = readSettingsFromInputs();

  setRunningUI(true, searchType === "mobile" ? "mobile" : "desktop");
  setProgress(0, "Starting...");

  const response = await chrome.runtime.sendMessage({
    type: "startSearches",
    searchType,
    settings,
  });

  if (!response || !response.success) {
    setRunningUI(false);
    setProgress(0, "Ready to start");
    showAlert(response?.error || "Failed to start searches.");
  }
}

async function stop() {
  await chrome.runtime.sendMessage({ type: "stopSearches" });
  setRunningUI(false);
  setProgress(0, "Stopped");
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "progress") {
    setRunningUI(true, message.phase);
    const phaseName = message.phase === "mobile" ? "Mobile" : "Desktop";
    setProgress(
      message.progress,
      `${phaseName}: ${message.currentSearch}/${message.totalSearches} (Total ${message.overallCurrent}/${message.overallTotal})`
    );
  } else if (message.type === "phaseChange") {
    setRunningUI(true, message.phase);
    setProgress(
      undefined,
      `Switching to ${message.phase} (${message.totalSearches} searches)...`
    );
  } else if (message.type === "taskProgress") {
    setRunningUI(true, "tasks");
    setProgress(
      message.progress,
      `Task ${message.current}/${message.total}: ${message.title}`
    );
  } else if (message.type === "tasksComplete") {
    setRunningUI(false);
    if (message.total === 0) {
      setProgress(100, "No pending tasks found");
      showAlert("No uncompleted tasks found on the dashboard (make sure you are signed in).", true);
    } else {
      setProgress(100, `Completed ${message.completed}/${message.total} tasks!`);
      showAlert(`Finished ${message.completed} dashboard task(s).`, true);
    }
  } else if (message.type === "complete") {
    setRunningUI(false);
    setProgress(100, "All searches completed!");
    showAlert("Searches completed successfully.", true);
  } else if (message.type === "stopped") {
    setRunningUI(false);
    setProgress(0, "Stopped");
    if (message.error) {
      showAlert(message.error);
    }
  }
});

els.desktopBtn.addEventListener("click", () => start("desktop"));
els.mobileBtn.addEventListener("click", () => start("mobile"));
els.bothBtn.addEventListener("click", () => start("desktopMobile"));
els.tasksBtn.addEventListener("click", startTasks);
els.stopBtn.addEventListener("click", stop);

[
  els.desktopCount,
  els.mobileCount,
  els.minDelay,
  els.maxDelay,
  els.openRewardsCheck,
  els.autoRunDailyCheck,
].forEach((input) => {
  input.addEventListener("change", saveSettings);
});

els.safePresetBtn.addEventListener("click", async () => {
  els.minDelay.value = 15000;
  els.maxDelay.value = 35000;
  await saveSettings();
  showAlert("Safe delay (15-35s) applied.", true);
});

(async () => {
  await loadSettings();
  await syncState();
})();
