# Bing Rewards Automator
<img width="348" height="584" alt="image" src="https://github.com/user-attachments/assets/bc13db06-a108-46a2-86ec-d6b6163a6c86" />

A Manifest V3 browser extension for **Brave** and **Google Chrome** that automates Microsoft Rewards Bing searches, Daily Set & Earn activities, and point claiming with a Microsoft Rewards dark UI.

## Features

- **Desktop, Mobile & Combined Searches**: Automates Bing searches with mobile device & touch emulation via `chrome.debugger` and dynamic query generation (`queries.js`).
- **Auto Dashboard Tasks (`Daily Set & Earn`)**: Opens `https://rewards.bing.com/dashboard` and `https://rewards.bing.com/earn` to complete uncompleted `+5` / `+10` offer cards, polls, and quizzes, while skipping already-completed tasks.
- **Auto-Claim**: Automatically clicks **Ready to claim → Claim points** after tasks and searches finish.
- **Daily Auto-Run**: Optional daily scheduler (`chrome.alarms`) that runs tasks and searches once per day when the browser is open.
- **Safe Human-Like Delays**: Customizable min/max delays (default `15,000 ms – 35,000 ms`), smooth result scrolling, and automatic detection of your account tier, available points, and search limits.
- **Privacy First**: 100% local — no telemetry, no analytics, and no external data collection. All settings and progress stay in `chrome.storage.local`.

## Installation (Brave / Chrome)

1. Open `brave://extensions/` (or `chrome://extensions/`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this repository folder (`Bing-Rewards-Automator`).
4. Sign in to `https://www.bing.com` and `https://rewards.bing.com/dashboard`.
5. *(Brave users)* Set **Brave Shields** to **Down** on `bing.com` and `rewards.bing.com` so search points track properly.

> **Disclaimer:** Automated searches may conflict with Microsoft Rewards Terms of Service. Use reasonable delays and at your own discretion.
