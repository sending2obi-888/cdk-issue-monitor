# CDK Issue Monitor

An operational application for logging, searching, and tracking issues across **CDK's Website** and **CDK's Mobile App**, built with **zero-key Google Single Sign-On**, **multi-device Google Drive database & attachment storage**, and an **automatically synced Google Spreadsheet**.

Includes **both** a responsive Web Application (PWA + ready-to-deploy Google Apps Script Web App) and a **Flutter multi-platform application** (`Android APK` + `Web`).

---

## Core Capabilities

1. **Zero-Key Google Single Sign-On (SSO)**
   - Users sign in with one click using their Google / Gmail account — **never prompted to enter API keys or OAuth Client IDs**.
   - Supports connected Google Workspace SSO, native Android OS Google Account Picker (`AccountManager` + `GoogleAuthUtil`), and serverless Google Apps Script (`USER_ACCESSING`) native Google SSO.
2. **User-Owned Google Drive Database & File Uploads**
   - Stores all structured database state inside the signed-in user's own Google Drive under `CDK Issue Monitor/cdk_issue_monitor_db.json`.
   - Uploads attached screenshots, photos, PDFs, logs, and documents directly into `CDK Issue Monitor/Attachments/` in the user's Google Drive.
3. **Automatic Google Spreadsheet Creation & Live Sync**
   - Immediately upon Gmail sign-in, creates (or links to) **`CDK Website & Mobile App Issue Tracker`** in the user's Google Drive.
   - Automatically updates the `Issues` sheet with every issue's ID (`CDK-1001`, ...), Platform (`Website` / `Mobile App`), Status (`Open`, `In Progress`, `Unresolved`, `Resolved`), Description, Chronological Notes, Latest Note, Evidence Link, Uploaded Google Drive File Links, Reporter, and Timestamps.
4. **Automatic Multi-Device Sync on Every Open**
   - Automatically pulls and conflict-free merges remote changes from Google Drive every time the app is opened, focused, resumed (`visibilitychange`, `focus`, `pageshow`, `online` on Web; `AppLifecycleState.resumed` on Flutter Android/Chromebook), or mutated.
   - Preserves notes and attachments added concurrently across phones, tablets, Chromebooks, and desktops.
5. **Page 1 — Report Issue**
   - **Target Platform**: Choose between **CDK Website** or **CDK Mobile App** (automatically defaults to the platform chosen on your last issue while allowing you to switch anytime)
   - **Description of the Issue**: Detailed single-ticket description field
   - **Multi-Issue Bulk Input (Google Gemini)**: General multi-line text field where users can describe multiple issues in prose or enter sequentially numbered issues (`1. ... 2. ... 3. ...`). Requests Google Gemini OAuth permission (`generative-language.retriever` + `cloud-platform`) for the signed-in Gmail account (zero API keys), parses them into separate tickets, and scrubs all leading sequential issue numbers.
   - **Link to Evidence of the Issue**: External URL field for affected CDK URLs, screen recordings, or tickets
   - **Upload Images or Documents**: Multi-file upload button (with drag-and-drop on desktop/web and native system file picker on Android/Chromebook)
6. **Page 2 — Search & View Issues**
   - Instant full-text search across Issue IDs, descriptions, notes, platforms, statuses, links, and filenames, paired with platform and status filter chips.
   - Edit any issue's **Issue Description** or change its **Target Platform** (`CDK Website` / `CDK Mobile App`) at any time after initial submission, with automatic sync to Google Drive and Google Sheets.
   - One-click status updates to mark any issue **`Open`**, **`In Progress`**, **`Unresolved`**, or **`Resolved`** with immediate Google Drive & Google Sheets sync.
   - **Issue Notes**: Chronological notes feed with an inline note composer that syncs every new note automatically to Google Drive and the user's Google Spreadsheet.
7. **Page 3 — Gemini CRM Diagnostics & UI Lab (Preston Automotive Group)**
   - Uses Google Gemini (authenticated via the signed-in Gmail user's OAuth token) with built-in domain context that **CDK is a multi-rooftop CRM application used across multiple dealership locations in the Preston Automotive Group of Dealerships**.
   - Summarizes logged issues, uncovers shared **Causal Links & Root-Cause Clusters** across Website and Mobile App, ranks **High-Impact Coding Changes** for the fastest path to resolution, and recommends **Core Application UI Methodology** for a more functional multi-location CDK CRM app.

---

## Project Structure

- `web_app/` — Responsive Vanilla HTML5, CSS3, and ES Module Web App + installable PWA manifest.
- `backend/` — Zero-dependency Node.js (`>=22.5`) HTTP API, local SQLite conflict-free merge cache, Google Drive JSON/attachment storage, and live Google Sheets sync engine.
- `flutter_app/` — Material Design 3 (`useMaterial3: true`) Flutter application for **Android APK**, **Chromebook**, and **Web**.
- `releases/cdk-issue-monitor.apk` — Prebuilt release Android APK ready for installation.
- `google_apps_script/` — Ready-to-deploy Google Apps Script Web App (`Code.gs`, `Index.html`, `appsscript.json`) providing zero-key Google SSO for any Gmail user on any device.

---

## Quick Start

### 1. Run the Responsive Web App & Sync Server

```bash
cd backend
npm start
```

Open `http://localhost:8080` (and `/flutter/` for the Flutter Web build).

### 2. Install or Build the Flutter Android APK / Web Bundle

```bash
# Install the prebuilt Android APK on Android or Chromebook (ADB)
adb install releases/cdk-issue-monitor.apk

# Rebuild from source
cd flutter_app
flutter build web --release --base-href /flutter/
flutter build apk --release --dart-define=API_BASE_URL=http://<server-host>:8080
```

### 3. Optional Serverless Deployment via Google Apps Script (Any Device Anywhere)

1. Open [script.google.com](https://script.google.com) and create a new Apps Script project.
2. Copy `google_apps_script/Code.gs` and `google_apps_script/Index.html` (and `appsscript.json`) into the project.
3. Click **Deploy → New deployment → Web app**, set **Execute as: User accessing the web app** and **Who has access: Anyone with Google account**.
4. Share the Web App URL — every user signs in via Google's built-in SSO with zero API or OAuth keys, storing their database, attachments, and tracker spreadsheet in their own Google Drive.
