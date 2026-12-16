const STATUS_OPTIONS = ['Open', 'In Progress', 'Unresolved', 'Resolved'];
const LAST_PLATFORM_KEY = 'cdk_issue_monitor_last_platform_v1';
const GEMINI_GRANTED_KEY = 'cdk_issue_monitor_gemini_perm_v1';

const URGENCY_LABELS = {
  1: 'Not Urgent',
  2: 'Low',
  3: 'Moderate',
  4: 'High',
  5: 'Urgent',
};

function normalizeUrgency(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    const n = Math.trunc(raw);
    return n >= 1 && n <= 5 ? n : null;
  }
  const s = String(raw).trim();
  if (!s || /^unranked$/i.test(s) || s === '0') return null;
  const m = s.match(/^([1-5])(?:\b|$)/);
  if (m) return Number(m[1]);
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

function formatUrgencyBadgeLabel(raw) {
  const u = normalizeUrgency(raw);
  if (!u) return 'Unranked';
  return `Urgency ${u} • ${URGENCY_LABELS[u]}`;
}

function formatUrgencyForSheet(raw) {
  const u = normalizeUrgency(raw);
  if (!u) return '';
  return `${u} - ${URGENCY_LABELS[u]}`;
}

const state = {
  signedIn: false,
  user: null,
  spreadsheetUrl: '',
  spreadsheetId: '',
  lastSyncedAt: null,
  syncing: false,
  activePage: 'issues', // 'report' | 'issues' | 'insights'
  issues: [],
  latestInsights: null,
  insightsPlatformScope: 'All Platforms',
  insightsIncludeResolved: false,
  selectedIssueId: null,
  editingDescIssueId: null,
  mobileDetailOpen: false,
  searchQuery: '',
  platformFilter: 'All',
  statusFilter: 'All',
  urgencyFilter: 'All',
  sortBy: 'newest', // 'newest' | 'urgency_desc' | 'urgency_asc'
  draftUrgency: null, // null (Unranked) | 1..5
  userChangedPlatformInDraft: false,
  geminiGranted: false,
  geminiAccessToken: '',
  geminiPromptShown: false,
  parsedMultiDrafts: [], // [{ description, platform, evidenceLink, urgency }]
  stagedFiles: [], // { id, name, mimeType, size, base64, previewUrl }
};

let lastAutoSyncMs = 0;

// ============================================================================
// DOM References
// ============================================================================
const els = {
  navReportTab: document.getElementById('nav-report-tab'),
  navIssuesTab: document.getElementById('nav-issues-tab'),
  navInsightsTab: document.getElementById('nav-insights-tab'),
  navIssuesCount: document.getElementById('nav-issues-count'),
  syncStatusPill: document.getElementById('sync-status-pill'),
  syncStatusText: document.getElementById('sync-status-text'),
  manualSyncBtn: document.getElementById('manual-sync-btn'),
  openSheetBtn: document.getElementById('open-google-sheet-btn'),
  headerSigninBtn: document.getElementById('header-google-signin-btn'),
  gateSigninBtn: document.getElementById('gate-google-signin-btn'),
  authLoginModal: document.getElementById('auth-login-modal'),
  authModalCloseBtn: document.getElementById('auth-modal-close-btn'),
  authCredentialsForm: document.getElementById('auth-credentials-form'),
  authUsernameInput: document.getElementById('auth-username-input'),
  authPasswordInput: document.getElementById('auth-password-input'),
  authTogglePasswordBtn: document.getElementById('auth-toggle-password-btn'),
  authLoginError: document.getElementById('auth-login-error'),
  authCredentialsSubmitBtn: document.getElementById('auth-credentials-submit-btn'),
  authGoogleSsoBtn: document.getElementById('auth-google-sso-btn'),
  userChip: document.getElementById('signed-in-user-chip'),
  userAvatarImg: document.getElementById('user-avatar-img'),
  userAvatarFallback: document.getElementById('user-avatar-fallback'),
  userEmailLabel: document.getElementById('user-email-label'),
  signoutBtn: document.getElementById('signout-btn'),

  ssoGateSection: document.getElementById('sso-gate-section'),
  authenticatedWorkspace: document.getElementById('authenticated-workspace'),
  pageReport: document.getElementById('page-report-issue'),
  pageSearch: document.getElementById('page-search-issues'),
  pageInsights: document.getElementById('page-gemini-insights'),
  insightsPlatformScope: document.getElementById('insights-platform-scope'),
  insightsIncludeResolved: document.getElementById('insights-include-resolved'),
  insightsScopeCount: document.getElementById('insights-scope-count'),
  insightsGrantPermBtn: document.getElementById('insights-grant-perm-btn'),
  insightsCopyBriefBtn: document.getElementById('insights-copy-brief-btn'),
  runGeminiInsightsBtn: document.getElementById('run-gemini-insights-btn'),
  insightsAuthCaption: document.getElementById('insights-auth-caption'),
  insightsReportContainer: document.getElementById('insights-report-container'),

  reportForm: document.getElementById('report-issue-form'),
  platformCardWebsite: document.getElementById('platform-card-website'),
  platformCardMobile: document.getElementById('platform-card-mobile'),
  platformRadioWebsite: document.getElementById('platform-radio-website'),
  platformRadioMobile: document.getElementById('platform-radio-mobile'),
  reportUrgencyBar: document.getElementById('report-urgency-bar'),
  descriptionInput: document.getElementById('issue-description-input'),
  multiIssuesInput: document.getElementById('multi-issues-input'),
  previewMultiIssuesBtn: document.getElementById('preview-multi-issues-btn'),
  parseCreateMultiBtn: document.getElementById('parse-create-multi-btn'),
  multiIssuesPreviewList: document.getElementById('multi-issues-preview-list'),
  geminiPermBadge: document.getElementById('gemini-perm-badge'),
  grantGeminiPermBtn: document.getElementById('grant-gemini-perm-btn'),
  geminiPermModal: document.getElementById('gemini-perm-modal'),
  geminiPermEmailLabel: document.getElementById('gemini-perm-email-label'),
  geminiPermCancelBtn: document.getElementById('gemini-perm-cancel-btn'),
  geminiPermAllowBtn: document.getElementById('gemini-perm-allow-btn'),
  evidenceLinkInput: document.getElementById('issue-evidence-link-input'),
  uploadDropzone: document.getElementById('upload-dropzone'),
  filesInput: document.getElementById('issue-files-input'),
  uploadFilesBtn: document.getElementById('upload-files-btn'),
  stagedFilesContainer: document.getElementById('staged-files-container'),
  submitIssueBtn: document.getElementById('submit-issue-btn'),

  searchInput: document.getElementById('search-issues-input'),
  platformFilterSelect: document.getElementById('filter-platform-select'),
  urgencyFilterSelect: document.getElementById('filter-urgency-select'),
  sortIssuesSelect: document.getElementById('sort-issues-select'),
  statusFilterBar: document.getElementById('status-filter-bar'),
  countAll: document.getElementById('count-all'),
  countOpen: document.getElementById('count-open'),
  countProgress: document.getElementById('count-progress'),
  countUnresolved: document.getElementById('count-unresolved'),
  countResolved: document.getElementById('count-resolved'),

  emptyState: document.getElementById('issues-empty-state'),
  emptyStateTitle: document.getElementById('empty-state-title'),
  emptyStateSubtitle: document.getElementById('empty-state-subtitle'),
  issuesWorkspace: document.getElementById('issues-workspace'),
  issuesListPane: document.getElementById('issues-list-pane'),
  issueDetailPane: document.getElementById('issue-detail-pane'),
  issueDetailContent: document.getElementById('issue-detail-content'),
  mobileBackBtn: document.getElementById('mobile-back-to-list-btn'),

  lightbox: document.getElementById('image-lightbox'),
  lightboxImg: document.getElementById('lightbox-img'),
  lightboxFilename: document.getElementById('lightbox-filename'),
  lightboxDriveLink: document.getElementById('lightbox-drive-link'),
  lightboxCloseBtn: document.getElementById('lightbox-close-btn'),
  toastContainer: document.getElementById('toast-container'),
};

// ============================================================================
// Utilities
// ============================================================================
function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes = 0) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatRelativeTime(iso) {
  if (!iso) return 'Just now';
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return formatDateTime(iso);
}

function isImageMime(mime = '', name = '') {
  if (String(mime).toLowerCase().startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(String(name));
}

function showToast(message, actionLabel = '', onAction = null) {
  const item = document.createElement('div');
  item.className = 'toast';
  const textSpan = document.createElement('span');
  textSpan.textContent = message;
  item.appendChild(textSpan);

  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action-btn';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      onAction();
      item.remove();
    });
    item.appendChild(btn);
  }

  els.toastContainer.appendChild(item);
  setTimeout(() => {
    item.remove();
  }, 4800);
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',').pop() : dataUrl;
      resolve({ dataUrl, base64 });
    };
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

// Developer-baked Web Google OAuth Client ID (.apps.googleusercontent.com)
const EMBEDDED_GOOGLE_WEB_CLIENT_ID =
  '950017495663-me7m8thd9sf9mssvcaga1ceqbacf7r0o.apps.googleusercontent.com';
const DRIVE_SCOPE =
  'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile';
const GEMINI_SCOPE =
  'https://www.googleapis.com/auth/generative-language.retriever https://www.googleapis.com/auth/cloud-platform';
const DRIVE_ROOT_FOLDER = 'CDK Issue Monitor';
const DRIVE_ATT_FOLDER = 'Attachments';
const DRIVE_DB_FILE = 'cdk_issue_monitor_db.json';
const PUBLIC_DB_FILE_ID = '1MKANv-OZw0GPFL_Xtr6ch3IV_t5bGuDd';
const PUBLIC_SHEET_ID = '18j3oaWsDim-QAJwDHE0_trmJS6olWcD0V5idm9HyAME';
const SHEET_TITLE = 'CDK Website & Mobile App Issue Tracker';
const SHEET_TAB = 'Issues';
const SHEET_HEADERS = [
  'Issue ID',
  'Platform',
  'Status',
  'Issue Description',
  'Notes (Chronological)',
  'Latest Note',
  'Evidence Link',
  'Uploaded Files (Google Drive)',
  'Reported By',
  'Created At',
  'Last Updated',
  'Urgency (1-5)',
];

const DEFAULT_SHEET_URL = `https://docs.google.com/spreadsheets/d/${PUBLIC_SHEET_ID}/edit`;
const LOCAL_STORAGE_KEY = 'cdk_issue_monitor_standalone_v1';
const GIS_SESSION_KEY = 'cdk_issue_monitor_gis_session_v1';
const GIS_LAST_EMAIL_KEY = 'cdk_issue_monitor_gis_last_email_v1';
const driveBlobUrlCache = new Map();
const syncChannel =
  typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('cdk_issue_monitor_sync')
    : null;

let resolvedApiBase = null; // '' | 'http://localhost:8090' | 'http://localhost:8080' | 'gis_direct' | 'standalone'

function scrubSequentialNumberPrefix(input = '') {
  let s = String(input || '').trim();
  const pattern =
    /^(?:[-*•]\s*)?(?:(?:issue|ticket|item|bug|problem)\s*#?\s*\d+\s*[:.)\-–—]+\s*|#\s*\d+\s*[:.)\-–—]*\s*|\(\s*\d+\s*\)\s*[:.\-–—]*\s*|\[\s*\d+\s*\]\s*[:.\-–—]*\s*|\d+\s*(?:[.):\-–—]+)\s*)/i;
  while (pattern.test(s)) {
    s = s.replace(pattern, '').trimStart();
  }
  return s.trim();
}

function inferPlatformFromText(text = '', defaultPlatform = 'Website') {
  const lower = String(text).toLowerCase();
  if (/\b(mobile app|ios|android|iphone|ipad|phone app|push login)\b/.test(lower)) {
    return 'Mobile App';
  }
  if (/\b(website|browser|chrome|safari|edge|desktop|web portal)\b/.test(lower)) {
    return 'Website';
  }
  return defaultPlatform === 'Mobile App' ? 'Mobile App' : 'Website';
}

function deterministicSplitIssues(rawText = '', defaultPlatform = 'Website') {
  const cleaned = String(rawText || '').trim();
  if (!cleaned) return [];
  const inlineNormalized = cleaned.replace(
    /\s+(?=(?:(?:issue|ticket|item|bug)\s*#?\s*\d+\s*[:.)\-–—]|#\d+\s*[:.)\-–—]|\(\d+\)\s+|\[\d+\]\s+|\d+\s*[.):]\s+))/gi,
    '\n'
  );
  let segments = inlineNormalized
    .split(/\r?\n+/)
    .map((l) => scrubSequentialNumberPrefix(l))
    .filter(Boolean);
  if (segments.length === 1) {
    const proseParts = segments[0]
      .split(/(?:;\s+|\.\s+(?=(?:also|additionally|secondly|thirdly|another issue|meanwhile|on the mobile app|on the website)\b))/i)
      .map((p) => scrubSequentialNumberPrefix(p))
      .filter(Boolean);
    if (proseParts.length > 1) segments = proseParts;
  }
  return segments.map((desc) => {
    const urlMatch = desc.match(/https?:\/\/[^\s)]+/i);
    return {
      description: desc,
      platform: inferPlatformFromText(desc, defaultPlatform),
      evidenceLink: urlMatch ? urlMatch[0] : '',
    };
  });
}

let cachedWorkingGeminiModelBrowser = '';
const PREFERRED_GEMINI_MODELS = [
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
];

function isEligibleGeminiTextModelId(id = '') {
  const lower = String(id).toLowerCase();
  if (!lower.startsWith('gemini-')) return false;
  return !/(embedding|tts|image|imagen|veo|live|audio|aqa|robotics|computer-use|omni)/i.test(
    lower
  );
}

async function resolveGeminiModelsBrowser(bearerToken) {
  const ordered = [];
  const addUnique = (m) => {
    const clean = String(m || '')
      .trim()
      .replace(/^models\//, '');
    if (clean && !ordered.includes(clean)) ordered.push(clean);
  };
  if (cachedWorkingGeminiModelBrowser) addUnique(cachedWorkingGeminiModelBrowser);

  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
      { headers: { Authorization: `Bearer ${bearerToken}` } }
    );
    if (res.ok) {
      const data = await res.json();
      const available = (data.models || [])
        .filter((m) =>
          (m.supportedGenerationMethods || []).includes('generateContent')
        )
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter(isEligibleGeminiTextModelId);
      for (const pref of PREFERRED_GEMINI_MODELS) {
        if (available.includes(pref)) addUnique(pref);
      }
      for (const rem of available) addUnique(rem);
    }
  } catch {}

  for (const pref of PREFERRED_GEMINI_MODELS) addUnique(pref);
  return ordered;
}

function extractGeminiJsonObject(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  let chosen = '';
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (!p || p.thought === true) continue;
    const t = String(p.text || '').trim();
    if (t) {
      chosen = t;
      break;
    }
  }
  if (!chosen && parts.length) {
    chosen = String(parts[parts.length - 1]?.text || '{}').trim();
  }
  let cleaned = chosen
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const fb = cleaned.indexOf('{');
  const lb = cleaned.lastIndexOf('}');
  if (fb >= 0 && lb > fb) cleaned = cleaned.slice(fb, lb + 1);
  return JSON.parse(cleaned || '{}');
}

class GisAuthExpiredError extends Error {
  constructor(message = 'Google OAuth access token expired') {
    super(message);
    this.name = 'GisAuthExpiredError';
    this.isAuthExpired = true;
  }
}

async function invokeGeminiJsonBrowser({
  systemPrompt,
  userPrompt,
  responseSchema,
  bearerToken,
}) {
  const models = await resolveGeminiModelsBrowser(bearerToken);
  let lastErrMsg = '';
  for (const model of models) {
    const mkBody = (includeSchema) =>
      JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          ...(includeSchema && responseSchema ? { responseSchema } : {}),
        },
      });

    let res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          'Content-Type': 'application/json',
        },
        body: mkBody(true),
      }
    );
    if (res.status === 401) {
      throw new GisAuthExpiredError('Gemini OAuth access token expired');
    }
    if (res.status === 400) {
      const retry = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${bearerToken}`,
            'Content-Type': 'application/json',
          },
          body: mkBody(false),
        }
      );
      if (retry.status === 401) {
        throw new GisAuthExpiredError('Gemini OAuth access token expired');
      }
      if (retry.ok) res = retry;
    }
    if (res.status === 404 || res.status === 400) {
      if (cachedWorkingGeminiModelBrowser === model) {
        cachedWorkingGeminiModelBrowser = '';
      }
      continue;
    }
    if (res.ok) {
      cachedWorkingGeminiModelBrowser = model;
      const data = await res.json();
      return extractGeminiJsonObject(data);
    }
    const errJson = await res.json().catch(() => ({}));
    lastErrMsg = errJson?.error?.message || `Gemini HTTP ${res.status}`;
    throw new Error(lastErrMsg);
  }
  throw new Error(lastErrMsg || 'Unable to reach Google Gemini.');
}

async function callGeminiWithBearer(rawText, defaultPlatform, bearerToken) {
  if (!bearerToken) {
    return deterministicSplitIssues(rawText, defaultPlatform);
  }
  const defPlat = defaultPlatform === 'Mobile App' ? 'Mobile App' : 'Website';
  const systemPrompt = `You are an expert CDK dealership software issue triage parser.
Split the user's input into separate, distinct issue tickets and return JSON {"tickets": [{"description": "...", "platform": "Website|Mobile App", "evidenceLink": ""}]}.
1. Extract each distinct issue from paragraphs, bullet points, or sequentially numbered lists ("1. ... 2. ...", "1) ... 2) ...", "(1) ...", "#1: ...", "Issue 1 - ...").
2. CRITICAL: Completely scrub all leading sequential numbers, bullets, and issue-index labels from every ticket description while preserving genuine technical numbers (like 404 or 2026).
3. Set platform to "Mobile App" or "Website" (default "${defPlat}").
4. Extract any URL tied to an issue into evidenceLink, or "".`;

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      tickets: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            description: { type: 'STRING' },
            platform: { type: 'STRING', enum: ['Website', 'Mobile App'] },
            evidenceLink: { type: 'STRING' },
          },
          required: ['description', 'platform'],
        },
      },
    },
    required: ['tickets'],
  };

  const parsed = await invokeGeminiJsonBrowser({
    systemPrompt,
    userPrompt: rawText,
    responseSchema,
    bearerToken,
  });
  const tickets = (parsed.tickets || [])
    .map((t) => ({
      description: scrubSequentialNumberPrefix(t.description),
      platform:
        t.platform === 'Mobile App'
          ? 'Mobile App'
          : t.platform === 'Website'
            ? 'Website'
            : defPlat,
      evidenceLink: String(t.evidenceLink || '').trim(),
    }))
    .filter((t) => t.description.length > 0);
  return tickets.length > 0
    ? tickets
    : deterministicSplitIssues(rawText, defaultPlatform);
}

// Salted PBKDF2-HMAC-SHA256 account verifier (never stores plaintext passwords in source).
const CONFIGURED_BROWSER_ACCOUNTS = [
  {
    username: 'ObiOnyeador',
    displayName: 'Obi Onyeador',
    email: 'sending2obi@gmail.com',
    role: 'Admin',
    saltHex: '9f4b2e7c1d8a5063e4f9128ab73c65d1',
    iterations: 60000,
    derivedKeyHex:
      'fa00cc48ee6cfd6b137f7df72201a2492b3283bded37105750da405a69e11edb',
  },
];

function hexToUint8ArrayBrowser(hex = '') {
  const clean = String(hex).trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeBytesEqualBrowser(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function verifyBrowserAccountCredentials(username, password) {
  const cleanUsername = String(username || '').trim();
  const rawPassword = String(password || '');
  if (!cleanUsername || !rawPassword) return null;

  const account = CONFIGURED_BROWSER_ACCOUNTS.find(
    (item) => item.username.toLowerCase() === cleanUsername.toLowerCase()
  );
  if (!account) return null;

  if (!window.crypto?.subtle) {
    throw new Error('Secure Web Crypto API is required for password verification.');
  }

  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(rawPassword),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: hexToUint8ArrayBrowser(account.saltHex),
      iterations: account.iterations,
    },
    baseKey,
    256
  );
  const derivedBytes = new Uint8Array(derivedBits);
  const expectedBytes = hexToUint8ArrayBrowser(account.derivedKeyHex);
  if (!constantTimeBytesEqualBrowser(derivedBytes, expectedBytes)) {
    return null;
  }

  return {
    username: account.username,
    displayName: account.displayName,
    email: account.email,
    role: account.role,
    isAdmin: account.role.toLowerCase() === 'admin',
    photoUrl: '',
    authMethod: 'password',
  };
}

/**
 * Reads the persisted login session (Google SSO or Username & Password) from localStorage.
 * IMPORTANT: Never logs the user out when a short-lived 1-hour OAuth accessToken
 * expires — the user stays permanently signed in until they manually click Sign out
 * or browser/site data is deleted from the device.
 */
function readGisSession() {
  try {
    const raw = localStorage.getItem(GIS_SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (s && s.signedIn === true && s.user) {
      return s;
    }
    // Backwards-compatible upgrade for sessions saved before permanent-login persistence
    if (s && s.user && s.user.email) {
      return { ...s, signedIn: true };
    }
  } catch {}
  return null;
}

function isGisAccessTokenFresh(session, bufferMs = 60000) {
  return Boolean(
    session?.accessToken &&
      Number(session.expiresAtMs || 0) > Date.now() + bufferMs
  );
}

function isGisGeminiTokenFresh(session, bufferMs = 60000) {
  return Boolean(
    session?.geminiAccessToken &&
      Number(session.geminiExpiresAtMs || 0) > Date.now() + bufferMs
  );
}

function saveGisSession(s) {
  try {
    if (!s) {
      return;
    }
    const normalized = {
      ...s,
      signedIn: true,
    };
    localStorage.setItem(GIS_SESSION_KEY, JSON.stringify(normalized));
    if (normalized.user?.email && normalized.user.email.includes('@')) {
      localStorage.setItem(GIS_LAST_EMAIL_KEY, normalized.user.email);
    }
  } catch {}
}

/**
 * The ONLY function that clears the persisted Google login session in localStorage
 * (called exclusively when the user manually clicks "Sign out").
 */
function clearGisSessionOnManualSignOut() {
  try {
    localStorage.removeItem(GIS_SESSION_KEY);
  } catch {}
}

function invalidateExpiredGisTokensOnly(session, { invalidateGemini = false } = {}) {
  if (!session) return null;
  const updated = {
    ...session,
    signedIn: true,
    accessToken: '',
    expiresAtMs: 0,
    ...(invalidateGemini ? { geminiAccessToken: '', geminiExpiresAtMs: 0 } : {}),
  };
  saveGisSession(updated);
  return updated;
}

let gisTokenRefreshInFlight = null;

function requestGisOAuthToken(clientId, { emailHint = '', includeGemini = false, forceConsent = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!window.google?.accounts?.oauth2) {
      reject(
        new Error(
          'Google Sign-In library is still loading — please try again in a second.'
        )
      );
      return;
    }
    const scope = includeGemini ? `${DRIVE_SCOPE} ${GEMINI_SCOPE}` : DRIVE_SCOPE;
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      hint: emailHint || undefined,
      error_callback: (err) => {
        reject(
          new Error(
            err?.message ||
              (err?.type === 'popup_closed'
                ? 'Google token refresh window was closed.'
                : 'Could not refresh Google access token — please try again.')
          )
        );
      },
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(
            new Error(
              resp.error_description || resp.error || 'Google Sign-In canceled.'
            )
          );
          return;
        }
        resolve({
          accessToken: resp.access_token,
          expiresAtMs: Date.now() + Number(resp.expires_in || 3500) * 1000,
          includedGemini: includeGemini,
        });
      },
    });
    tokenClient.requestAccessToken({
      prompt: forceConsent ? 'consent' : '',
      hint: emailHint || undefined,
    });
  });
}

async function fetchUserProfileForToken(accessToken, fallbackUser = null) {
  let user = fallbackUser || {
    email: 'Google User',
    displayName: 'Google User',
    photoUrl: '',
  };
  try {
    const uRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (uRes.ok) {
      const u = await uRes.json();
      user = {
        email: u.email || user.email || 'Google User',
        displayName: u.name || u.email || user.displayName || 'Google User',
        photoUrl: u.picture || user.photoUrl || '',
      };
    }
  } catch {}
  return user;
}

async function launchBrowserGisSignIn(clientId) {
  let emailHint = '';
  let geminiAlreadyGranted = state.geminiGranted;
  try {
    emailHint = localStorage.getItem(GIS_LAST_EMAIL_KEY) || '';
    if (localStorage.getItem(GEMINI_GRANTED_KEY) === '1') {
      geminiAlreadyGranted = true;
    }
  } catch {}
  const minted = await requestGisOAuthToken(clientId, {
    emailHint,
    includeGemini: geminiAlreadyGranted,
    forceConsent: false,
  });
  const user = await fetchUserProfileForToken(minted.accessToken);
  const session = {
    signedIn: true,
    accessToken: minted.accessToken,
    expiresAtMs: minted.expiresAtMs,
    geminiGranted: geminiAlreadyGranted,
    geminiAccessToken: minted.includedGemini ? minted.accessToken : '',
    geminiExpiresAtMs: minted.includedGemini ? minted.expiresAtMs : 0,
    user,
  };
  if (minted.includedGemini) {
    state.geminiAccessToken = minted.accessToken;
    state.geminiGranted = true;
  }
  saveGisSession(session);
  return session;
}

async function refreshGisAccessToken(
  existingSession,
  { includeGemini = false, forceRefresh = false } = {}
) {
  const current = readGisSession() || existingSession;
  const wantGemini = Boolean(
    includeGemini || current?.geminiGranted || state.geminiGranted
  );
  if (
    !forceRefresh &&
    isGisAccessTokenFresh(current) &&
    (!wantGemini || isGisGeminiTokenFresh(current))
  ) {
    return current;
  }
  if (gisTokenRefreshInFlight) {
    return gisTokenRefreshInFlight;
  }
  let emailHint = current?.user?.email || '';
  if (!emailHint || !emailHint.includes('@')) {
    try {
      emailHint = localStorage.getItem(GIS_LAST_EMAIL_KEY) || '';
    } catch {}
  }
  gisTokenRefreshInFlight = (async () => {
    const minted = await requestGisOAuthToken(EMBEDDED_GOOGLE_WEB_CLIENT_ID, {
      emailHint,
      includeGemini: wantGemini,
      forceConsent: false,
    });
    const user =
      current?.user?.email && current.user.email.includes('@')
        ? current.user
        : await fetchUserProfileForToken(minted.accessToken, current?.user);
    const refreshed = {
      ...current,
      signedIn: true,
      user,
      accessToken: minted.accessToken,
      expiresAtMs: minted.expiresAtMs,
      geminiGranted: wantGemini || Boolean(current?.geminiGranted),
      geminiAccessToken: minted.includedGemini
        ? minted.accessToken
        : current?.geminiAccessToken || '',
      geminiExpiresAtMs: minted.includedGemini
        ? minted.expiresAtMs
        : current?.geminiExpiresAtMs || 0,
    };
    if (refreshed.geminiAccessToken) {
      state.geminiAccessToken = refreshed.geminiAccessToken;
    }
    saveGisSession(refreshed);
    return refreshed;
  })();
  try {
    return await gisTokenRefreshInFlight;
  } finally {
    gisTokenRefreshInFlight = null;
  }
}

async function runWithGisAuthRetry(
  initialSession,
  { includeGemini = false } = {},
  operation
) {
  let session = await refreshGisAccessToken(initialSession, {
    includeGemini,
    forceRefresh: false,
  });
  try {
    return await operation(session);
  } catch (err) {
    if (err?.isAuthExpired) {
      session = invalidateExpiredGisTokensOnly(session, {
        invalidateGemini: includeGemini,
      });
      session = await refreshGisAccessToken(session, {
        includeGemini,
        forceRefresh: true,
      });
      return await operation(session);
    }
    throw err;
  }
}

async function requestBrowserGeminiToken(clientId, emailHint = '') {
  if (!clientId || !window.google?.accounts?.oauth2) {
    return '';
  }
  const existing = readGisSession();
  const alreadyGranted = Boolean(existing?.geminiGranted || state.geminiGranted);
  const minted = await requestGisOAuthToken(clientId, {
    emailHint,
    includeGemini: true,
    forceConsent: !alreadyGranted,
  });
  if (existing) {
    saveGisSession({
      ...existing,
      signedIn: true,
      accessToken: minted.accessToken,
      expiresAtMs: minted.expiresAtMs,
      geminiGranted: true,
      geminiAccessToken: minted.accessToken,
      geminiExpiresAtMs: minted.expiresAtMs,
    });
  }
  return minted.accessToken;
}

async function driveFindFilesBrowser(token, { name, mimeType = '', parentId = '' }) {
  const parts = [`name = '${name.replace(/'/g, "\\'")}'`, 'trashed = false'];
  if (mimeType) parts.push(`mimeType = '${mimeType}'`);
  if (parentId) parts.push(`'${parentId}' in parents`);
  const q = encodeURIComponent(parts.join(' and '));
  const r = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&spaces=drive&fields=files(id,name,parents,modifiedTime,webViewLink)&pageSize=10`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (r.status === 401) {
    throw new GisAuthExpiredError();
  }
  if (!r.ok) throw new Error(`Google Drive HTTP ${r.status}`);
  const d = await r.json();
  return Array.isArray(d?.files) ? d.files : [];
}

async function driveFindFileBrowser(token, opts) {
  const files = await driveFindFilesBrowser(token, opts);
  return files[0] || null;
}

async function driveEnsureFolderBrowser(token, name, parentId = '') {
  const found = await driveFindFileBrowser(token, {
    name,
    mimeType: 'application/vnd.google-apps.folder',
    parentId,
  });
  if (found?.id) return found.id;
  const r = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  if (r.status === 401) throw new GisAuthExpiredError();
  if (!r.ok) throw new Error(`Google Drive folder create HTTP ${r.status}`);
  const created = await r.json();
  return created.id;
}

function normalizeSheetTimestamp(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return new Date().toISOString();
  // Convert "2026-11-30 01:54:39 UTC" -> ISO 8601
  const utcMatch = s.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s*UTC$/i);
  if (utcMatch) return `${utcMatch[1]}T${utcMatch[2]}Z`;
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? s : parsed.toISOString();
}

function parseNotesFromSheetCell(cellText = '') {
  const raw = String(cellText || '').trim();
  if (!raw || /^no notes yet$/i.test(raw)) return [];
  return raw
    .split(/\r?\n+/)
    .map((line, idx) => {
      const m = line.match(/^\[(.*?)\s+-\s+(.*?)\]\s*(.*)$/);
      if (m) {
        return {
          id: `sheet_note_${idx}_${m[1]}`,
          createdAt: normalizeSheetTimestamp(m[1]),
          authorName: m[2].trim(),
          authorEmail: m[2].includes('@') ? m[2].trim() : '',
          text: m[3].trim(),
        };
      }
      return {
        id: `sheet_note_${idx}`,
        createdAt: '',
        authorName: 'Team Member',
        authorEmail: '',
        text: line.trim(),
      };
    })
    .filter((n) => n.text.length > 0);
}

function parseAttachmentsFromSheetCell(cellText = '') {
  const raw = String(cellText || '').trim();
  if (!raw || /^none$/i.test(raw)) return [];
  return raw
    .split(/\r?\n+/)
    .map((line, idx) => {
      const m = line.match(/^(.*?)\s*\((https?:\/\/[^)]+)\)\s*$/);
      const name = (m ? m[1] : line).trim();
      const webViewLink = m ? m[2].trim() : '';
      const idMatch = webViewLink.match(/\/d\/([a-zA-Z0-9_-]{10,})/);
      const driveFileId = idMatch ? idMatch[1] : '';
      const ext = (name.split('.').pop() || '').toLowerCase();
      const mimeType = ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)
        ? `image/${ext === 'jpg' ? 'jpeg' : ext}`
        : 'application/octet-stream';
      return {
        id: driveFileId || `sheet_att_${idx}`,
        name,
        mimeType,
        size: 0,
        driveFileId,
        webViewLink,
        uploadedAt: '',
      };
    })
    .filter((a) => a.name.length > 0);
}

function applyRemoteDbSnapshotIntoStore(store, remote) {
  if (!remote || typeof remote !== 'object') return false;
  store.deletedIssueIds = store.deletedIssueIds || {};
  if (remote.deletedIssueIds && typeof remote.deletedIssueIds === 'object') {
    for (const [delId, delTs] of Object.entries(remote.deletedIssueIds)) {
      const prevTs = store.deletedIssueIds[delId] || '';
      if (String(delTs || '') >= String(prevTs)) {
        store.deletedIssueIds[delId] = delTs;
      }
    }
  }
  let changed = false;
  if (Array.isArray(remote.issues)) {
    store.issues = mergeIssueListsConflictFree(
      store.issues || [],
      remote.issues,
      store.deletedIssueIds
    );
    changed = true;
  }
  store.nextIssueNumber = Math.max(
    Number(store.nextIssueNumber || 1001),
    Number(remote.nextIssueNumber || 1001)
  );
  if (remote.spreadsheetId) store.spreadsheetId = remote.spreadsheetId;
  if (remote.spreadsheetUrl) store.spreadsheetUrl = remote.spreadsheetUrl;
  if (remote.latestInsights && typeof remote.latestInsights === 'object') {
    if (
      !store.latestInsights ||
      String(remote.latestInsights.generatedAt || '') >=
        String(store.latestInsights.generatedAt || '')
    ) {
      store.latestInsights = remote.latestInsights;
      changed = true;
    }
  }
  return changed;
}

async function fetchPublicDriveDbJsonBrowser(dbFileId = PUBLIC_DB_FILE_ID) {
  try {
    const cb = Date.now();
    const res = await fetch(
      `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
        dbFileId
      )}&export=download&cb=${cb}`,
      {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
      }
    );
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || !text.trimStart().startsWith('{')) return null;
    const parsed = JSON.parse(text);
    return parsed && Array.isArray(parsed.issues) ? parsed : null;
  } catch {
    return null;
  }
}

async function fetchPublicSheetIssuesBrowser(sheetId = PUBLIC_SHEET_ID) {
  try {
    const res = await fetch(
      `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
        sheetId
      )}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(SHEET_TAB)}`,
      {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
      }
    );
    if (!res.ok) return [];
    const text = await res.text();
    const fb = text.indexOf('{');
    const lb = text.lastIndexOf('}');
    if (fb < 0 || lb <= fb) return [];
    const gviz = JSON.parse(text.slice(fb, lb + 1));
    const rows = gviz?.table?.rows || [];
    const parsedSheetIssues = [];
    for (const r of rows) {
      const c = (idx) => {
        const cell = r?.c?.[idx];
        if (!cell || cell.v === null || cell.v === undefined) return '';
        return String(cell.f || cell.v).trim();
      };
      const code = c(0);
      if (!/^CDK-\d+$/i.test(code)) continue;
      const num = Number(code.replace(/^CDK-/i, '')) || 1001;
      const reporterRaw = c(8);
      const emailMatch =
        reporterRaw.match(/<([^>]+)>/) ||
        reporterRaw.match(/([^\s<>]+@[^\s<>]+)/);
      const email = emailMatch ? emailMatch[1] : reporterRaw;
      const createdAt = normalizeSheetTimestamp(c(9));
      const updatedAt = normalizeSheetTimestamp(c(10)) || createdAt;
      const sheetUrgency = normalizeUrgency(c(11));
      parsedSheetIssues.push({
        id: `readonly_sheet_${code.toUpperCase()}`,
        issueCode: code.toUpperCase(),
        issueNumber: num,
        platform: c(1) === 'Mobile App' ? 'Mobile App' : 'Website',
        status: STATUS_OPTIONS.includes(c(2)) ? c(2) : 'Open',
        urgency: sheetUrgency,
        description: c(3),
        notes: parseNotesFromSheetCell(c(4)),
        evidenceLink: c(6),
        attachments: parseAttachmentsFromSheetCell(c(7)),
        createdByEmail: email,
        createdByName: reporterRaw.replace(/\s*<[^>]+>/, '').trim() || email,
        createdAt,
        updatedAt,
        statusUpdatedAt: updatedAt,
        urgencyUpdatedAt: sheetUrgency !== null ? updatedAt : '',
      });
    }
    return parsedSheetIssues;
  } catch {
    return [];
  }
}

function mergeSheetIssuesIntoStore(store, parsedSheetIssues = [], sheetId = PUBLIC_SHEET_ID) {
  if (!Array.isArray(parsedSheetIssues) || parsedSheetIssues.length === 0) {
    return false;
  }
  const deletedIssueIds = store.deletedIssueIds || {};
  const existingByCode = new Map();
  for (const ex of store.issues || []) {
    if (ex?.issueCode && !deletedIssueIds[ex.id]) {
      existingByCode.set(ex.issueCode.toUpperCase(), ex);
    }
  }
  const combined = [];
  const seenCodes = new Set();
  for (const si of parsedSheetIssues) {
    seenCodes.add(si.issueCode);
    const ex = existingByCode.get(si.issueCode);
    if (
      ex &&
      (!String(ex.id).startsWith('readonly_sheet_') ||
        String(ex.updatedAt || '') > String(si.updatedAt || ''))
    ) {
      const sheetNewer = String(si.updatedAt || '') > String(ex.updatedAt || '');
      combined.push({
        ...ex,
        platform: sheetNewer ? si.platform : ex.platform,
        status: sheetNewer ? si.status : ex.status,
        urgency: sheetNewer
          ? si.urgency
          : normalizeUrgency(ex.urgency ?? si.urgency),
        description: sheetNewer ? si.description : ex.description,
        notes:
          (si.notes?.length || 0) > (ex.notes?.length || 0)
            ? si.notes
            : ex.notes,
        attachments: ex.attachments?.length ? ex.attachments : si.attachments,
        updatedAt: sheetNewer ? si.updatedAt : ex.updatedAt,
      });
    } else {
      combined.push(si);
    }
  }
  for (const ex of store.issues || []) {
    if (!ex || deletedIssueIds[ex.id]) continue;
    const codeKey = String(ex.issueCode || '').toUpperCase();
    if (
      codeKey &&
      !seenCodes.has(codeKey) &&
      !String(ex.id).startsWith('readonly_sheet_')
    ) {
      combined.push(ex);
    }
  }
  combined.sort((a, b) => Number(b.issueNumber || 0) - Number(a.issueNumber || 0));
  store.issues = combined;
  store.spreadsheetId = sheetId;
  store.spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;
  return true;
}

async function fetchPublicReadOnlyTrackerBrowser() {
  const store = readStandaloneStore();
  const sheetId = store.spreadsheetId || PUBLIC_SHEET_ID;

  // Fetch BOTH the authoritative Google Drive JSON DB (CORS-enabled, zero-auth)
  // AND the Google Tracker Sheet in parallel so Web always matches Android 100%
  // regardless of whether anyone is signed in.
  const [publicDb, parsedSheetIssues] = await Promise.all([
    fetchPublicDriveDbJsonBrowser(PUBLIC_DB_FILE_ID),
    fetchPublicSheetIssuesBrowser(sheetId),
  ]);

  let updated = false;
  if (publicDb) {
    updated = applyRemoteDbSnapshotIntoStore(store, publicDb) || updated;
  }
  if (parsedSheetIssues.length > 0) {
    updated =
      mergeSheetIssuesIntoStore(
        store,
        parsedSheetIssues,
        store.spreadsheetId || sheetId
      ) || updated;
  }
  if (updated) {
    writeStandaloneStore(store);
  }

  return {
    ok: true,
    signedIn: false,
    user: null,
    spreadsheetId: store.spreadsheetId || sheetId,
    spreadsheetUrl: store.spreadsheetUrl || DEFAULT_SHEET_URL,
    lastSyncedAt: store.lastSyncedAt || new Date().toISOString(),
    issues: store.issues || [],
    latestInsights: store.latestInsights || null,
  };
}

function mergeIssueListsConflictFree(localIssues = [], remoteIssues = [], deletedIssueIds = {}) {
  const remoteCodes = new Set(
    (remoteIssues || [])
      .map((r) => String(r?.issueCode || '').toUpperCase())
      .filter(Boolean)
  );
  const byId = new Map();
  for (const loc of localIssues) {
    if (!loc?.id || deletedIssueIds[loc.id]) continue;
    // Drop synthetic read-only sheet placeholders once real Drive DB records arrive
    if (
      String(loc.id).startsWith('readonly_sheet_') &&
      remoteCodes.has(String(loc.issueCode || '').toUpperCase())
    ) {
      continue;
    }
    byId.set(loc.id, { ...loc, urgency: normalizeUrgency(loc.urgency) });
  }
  for (const ri of remoteIssues) {
    if (!ri?.id || deletedIssueIds[ri.id]) continue;
    const riUrgency = normalizeUrgency(ri.urgency);
    const riUrgencyStamp = String(
      ri.urgencyUpdatedAt || (riUrgency !== null ? ri.updatedAt || '' : '')
    );
    const loc = byId.get(ri.id);
    if (!loc) {
      byId.set(ri.id, {
        ...ri,
        urgency: riUrgency,
        urgencyUpdatedAt: riUrgencyStamp,
      });
    } else {
      const notesMap = new Map();
      for (const n of [...(loc.notes || []), ...(ri.notes || [])]) {
        if (n?.id && !String(n.id).startsWith('sheet_note_')) notesMap.set(n.id, n);
      }
      const notes = Array.from(notesMap.values()).sort((a, b) =>
        String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      );
      const attMap = new Map();
      for (const a of [...(loc.attachments || []), ...(ri.attachments || [])]) {
        if (a) attMap.set(a.driveFileId || a.id, a);
      }
      const remoteNewer = String(ri.updatedAt || '') >= String(loc.updatedAt || '');
      const statusNewer =
        String(ri.statusUpdatedAt || ri.updatedAt || '') >=
        String(loc.statusUpdatedAt || loc.updatedAt || '');
      const locUrgency = normalizeUrgency(loc.urgency);
      const locUrgencyStamp = String(
        loc.urgencyUpdatedAt || (locUrgency !== null ? loc.updatedAt || '' : '')
      );
      const remoteUrgencyNewer =
        riUrgencyStamp && locUrgencyStamp
          ? riUrgencyStamp >= locUrgencyStamp
          : riUrgencyStamp
            ? true
            : locUrgencyStamp
              ? false
              : remoteNewer;

      byId.set(ri.id, {
        ...loc,
        platform: remoteNewer ? ri.platform : loc.platform,
        description: remoteNewer ? ri.description : loc.description,
        evidenceLink: remoteNewer ? ri.evidenceLink : loc.evidenceLink,
        status: statusNewer ? ri.status : loc.status,
        urgency: remoteUrgencyNewer ? riUrgency : locUrgency,
        notes,
        attachments: Array.from(attMap.values()),
        updatedAt: remoteNewer ? ri.updatedAt : loc.updatedAt,
        statusUpdatedAt: statusNewer
          ? ri.statusUpdatedAt || ri.updatedAt
          : loc.statusUpdatedAt || loc.updatedAt,
        urgencyUpdatedAt: remoteUrgencyNewer ? riUrgencyStamp : locUrgencyStamp,
      });
    }
  }
  return Array.from(byId.values()).sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );
}

async function uploadStagedFileBrowser(token, attFolderId, f, uploadedAtIso) {
  const binStr = atob(f.base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  const b = `att_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const meta = JSON.stringify({
    name: f.name,
    mimeType: f.mimeType || 'application/octet-stream',
    parents: [attFolderId],
  });
  const pre = new TextEncoder().encode(
    `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: ${f.mimeType || 'application/octet-stream'}\r\n\r\n`
  );
  const post = new TextEncoder().encode(`\r\n--${b}--`);
  const combined = new Uint8Array(pre.length + bytes.length + post.length);
  combined.set(pre, 0);
  combined.set(bytes, pre.length);
  combined.set(post, pre.length + bytes.length);
  const upRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${b}`,
      },
      body: combined,
    }
  );
  if (upRes.status === 401) throw new GisAuthExpiredError();
  if (!upRes.ok) throw new Error(`Attachment upload HTTP ${upRes.status}`);
  const up = await upRes.json();
  return {
    id: crypto.randomUUID(),
    name: f.name,
    mimeType: f.mimeType || 'application/octet-stream',
    size: bytes.length,
    driveFileId: up.id || '',
    webViewLink: up.webViewLink || `https://drive.google.com/file/d/${up.id}/view`,
    uploadedAt: uploadedAtIso,
  };
}

async function syncBrowserDirectWithGoogleDrive(session, mutateFn = null) {
  const token = session.accessToken;
  // Discover all cdk_issue_monitor_db.json files first so Web always locks onto Android's active folder
  const dbFiles = await driveFindFilesBrowser(token, { name: DRIVE_DB_FILE });
  const primaryDbMeta = dbFiles[0] || null;
  const preferredParentId = primaryDbMeta?.parents?.[0] || '';
  const rootId =
    preferredParentId || (await driveEnsureFolderBrowser(token, DRIVE_ROOT_FOLDER));
  const attFolderId = await driveEnsureFolderBrowser(
    token,
    DRIVE_ATT_FOLDER,
    rootId
  );

  const store = readStandaloneStore();
  store.signedIn = true;
  store.user = session.user;
  store.deletedIssueIds = store.deletedIssueIds || {};

  // Always merge the authoritative public Drive JSON DB + live Google Sheet first
  // so even legacy drive.file tokens immediately receive 100% of Android issues.
  const [publicDb, publicSheetIssues] = await Promise.all([
    fetchPublicDriveDbJsonBrowser(PUBLIC_DB_FILE_ID),
    fetchPublicSheetIssuesBrowser(store.spreadsheetId || PUBLIC_SHEET_ID),
  ]);
  if (publicDb) {
    applyRemoteDbSnapshotIntoStore(store, publicDb);
  }

  const candidateDbIds = [...dbFiles].reverse().map((m) => m.id);
  if (!candidateDbIds.includes(PUBLIC_DB_FILE_ID)) {
    candidateDbIds.push(PUBLIC_DB_FILE_ID);
  }
  for (const dbId of candidateDbIds) {
    const dl = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(dbId)}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (dl.status === 401) throw new GisAuthExpiredError();
    if (dl.ok) {
      const remote = await dl.json().catch(() => null);
      if (remote && typeof remote === 'object') {
        applyRemoteDbSnapshotIntoStore(store, remote);
      }
    }
  }

  if (publicSheetIssues.length > 0) {
    mergeSheetIssuesIntoStore(
      store,
      publicSheetIssues,
      store.spreadsheetId || PUBLIC_SHEET_ID
    );
  }

  let mutatedIssue = null;
  if (typeof mutateFn === 'function') {
    mutatedIssue = await mutateFn({ store, token, attFolderId });
  }

  // Ensure nextIssueNumber never collides with existing Android or Web tickets
  const maxNum = (store.issues || []).reduce(
    (acc, i) => Math.max(acc, Number(i.issueNumber || 1000)),
    1000
  );
  store.nextIssueNumber = Math.max(
    Number(store.nextIssueNumber || 1001),
    maxNum + 1
  );

  // Best-effort Google Spreadsheet sync (never blocks Drive DB sync if Sheets API is disabled)
  try {
    let sheetFile = store.spreadsheetId
      ? { id: store.spreadsheetId }
      : { id: PUBLIC_SHEET_ID };
    if (!sheetFile?.id) {
      sheetFile = await driveFindFileBrowser(token, {
        name: SHEET_TITLE,
        mimeType: 'application/vnd.google-apps.spreadsheet',
      });
    }
    if (!sheetFile?.id) {
      const cs = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          properties: { title: SHEET_TITLE },
          sheets: [
            {
              properties: {
                title: SHEET_TAB,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          ],
        }),
      });
      if (cs.ok) {
        const created = await cs.json();
        sheetFile = { id: created.spreadsheetId };
      }
    }
    if (sheetFile?.id) {
      store.spreadsheetId = sheetFile.id;
      store.spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${sheetFile.id}/edit`;
      const rows = [SHEET_HEADERS];
      const sortedForSheet = [...(store.issues || [])].sort(
        (a, b) => Number(b.issueNumber || 0) - Number(a.issueNumber || 0)
      );
      for (const iss of sortedForSheet) {
        const notes = iss.notes || [];
        const allNotes = notes.length
          ? notes
              .map(
                (n) =>
                  `[${n.createdAt} - ${n.authorName || n.authorEmail}] ${n.text}`
              )
              .join('\n')
          : 'No notes yet';
        rows.push([
          iss.issueCode,
          iss.platform,
          iss.status,
          iss.description,
          allNotes,
          notes.length ? notes[notes.length - 1].text : '',
          iss.evidenceLink || '',
          (iss.attachments || [])
            .map((a) => `${a.name} (${a.webViewLink || ''})`)
            .join('\n') || 'None',
          iss.createdByEmail || '',
          iss.createdAt || '',
          iss.updatedAt || '',
          formatUrgencyForSheet(iss.urgency),
        ]);
      }
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetFile.id}/values/${encodeURIComponent(`${SHEET_TAB}!A1:L1000`)}:clear`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
      );
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetFile.id}/values/${encodeURIComponent(`${SHEET_TAB}!A1`)}?valueInputOption=RAW`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            range: `${SHEET_TAB}!A1`,
            majorDimension: 'ROWS',
            values: rows,
          }),
        }
      );
    }
  } catch (sheetErr) {
    if (sheetErr?.isAuthExpired) throw sheetErr;
  }

  // Push merged DB JSON back to Google Drive IN-PLACE on the shared primary DB file
  const realIssuesForDb = (store.issues || []).filter(
    (i) => !String(i?.id || '').startsWith('readonly_sheet_')
  );
  const snapshotStr = JSON.stringify(
    {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      updatedBy: session.user?.email || '',
      driveFolderId: rootId,
      attachmentsFolderId: attFolderId,
      spreadsheetId: store.spreadsheetId || PUBLIC_SHEET_ID,
      spreadsheetUrl: store.spreadsheetUrl || DEFAULT_SHEET_URL,
      nextIssueNumber: store.nextIssueNumber,
      deletedIssueIds: store.deletedIssueIds || {},
      issues: realIssuesForDb,
      ...(store.latestInsights ? { latestInsights: store.latestInsights } : {}),
    },
    null,
    2
  );

  const targetDbId = primaryDbMeta?.id || PUBLIC_DB_FILE_ID;
  if (targetDbId) {
    const patchRes = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(targetDbId)}?uploadType=media`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: snapshotStr,
      }
    );
    if (patchRes.status === 401) throw new GisAuthExpiredError();
  }

  writeStandaloneStore(store);
  return {
    ok: true,
    issue: mutatedIssue,
    ...store,
    syncedAt: store.lastSyncedAt,
  };
}

function readStandaloneStore() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return {
    signedIn: false,
    user: {
      email: 'sending2obi@gmail.com',
      displayName: 'Obi Onyeador',
      photoUrl: '',
    },
    spreadsheetUrl: DEFAULT_SHEET_URL,
    spreadsheetId: '18j3oaWsDim-QAJwDHE0_trmJS6olWcD0V5idm9HyAME',
    nextIssueNumber: 1001,
    lastSyncedAt: null,
    issues: [],
  };
}

function writeStandaloneStore(store) {
  store.lastSyncedAt = new Date().toISOString();
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(store));
    syncChannel?.postMessage({ type: 'updated' });
  } catch {}
}

async function resolveBackendBase() {
  if (resolvedApiBase !== null) return resolvedApiBase;
  const candidates = ['', 'http://localhost:8090', 'http://localhost:8080'];
  for (const base of candidates) {
    try {
      const res = await fetch(`${base}/api/auth/status`, {
        signal: AbortSignal.timeout(1800),
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = await res.json();
        if (data && data.app === 'cdk-issue-monitor') {
          resolvedApiBase = base;
          return base;
        }
      }
    } catch {}
  }
  resolvedApiBase = EMBEDDED_GOOGLE_WEB_CLIENT_ID ? 'gis_direct' : 'standalone';
  return resolvedApiBase;
}

function buildPrestonFallbackInsightsBrowser(scopedIssues = [], platformScope = 'All Platforms') {
  const webCodes = scopedIssues.filter((i) => i.platform === 'Website').map((i) => i.issueCode);
  const mobCodes = scopedIssues.filter((i) => i.platform === 'Mobile App').map((i) => i.issueCode);
  const allCodes = scopedIssues.map((i) => i.issueCode);

  const authCodes = scopedIssues
    .filter((i) =>
      /\b(login|auth|token|session|mfa|push|sign-in|loop|401|403)\b/i.test(
        `${i.description} ${(i.notes || []).map((n) => n.text).join(' ')}`
      )
    )
    .map((i) => i.issueCode);
  const perfCodes = scopedIssues
    .filter((i) =>
      /\b(freeze|slow|timeout|hang|stall|latency|500|502|504|404|export|pdf|print|lookup)\b/i.test(
        `${i.description} ${(i.notes || []).map((n) => n.text).join(' ')}`
      )
    )
    .map((i) => i.issueCode);
  const syncCodes = scopedIssues
    .filter((i) => !authCodes.includes(i.issueCode) && !perfCodes.includes(i.issueCode))
    .map((i) => i.issueCode);

  const causalLinks = [];
  if (authCodes.length) {
    causalLinks.push({
      clusterTitle: 'Multi-Rooftop Session & OAuth/MFA Token Contention',
      relatedIssueCodes: authCodes,
      affectedPlatforms:
        mobCodes.some((c) => authCodes.includes(c)) && webCodes.some((c) => authCodes.includes(c))
          ? 'Website & Mobile App'
          : mobCodes.some((c) => authCodes.includes(c))
            ? 'Mobile App'
            : 'Website',
      rootCauseAnalysis:
        'Concurrent requests during dealership Wi-Fi-to-cellular handoffs or multi-rooftop store switching trigger competing token refreshes without a single-flight mutex, invalidating active CRM sessions.',
      multiLocationImpact:
        'Sales consultants walking the lot and BDC reps switching between Preston Automotive Group rooftops get forced into repetitive re-authentication loops.',
    });
  }
  if (perfCodes.length) {
    causalLinks.push({
      clusterTitle: 'Synchronous Multi-Store CRM Query & Document Pipeline Blocking',
      relatedIssueCodes: perfCodes,
      affectedPlatforms: 'Website & Mobile App',
      rootCauseAnalysis:
        'Unbounded cross-rooftop customer/lead lookups and synchronous PDF/deal-jacket generation block the main request thread instead of paginating by active storeId or offloading to async workers.',
      multiLocationImpact:
        'High showroom traffic at one Preston Automotive Group store degrades CRM responsiveness across sibling rooftops.',
    });
  }
  if (syncCodes.length || !causalLinks.length) {
    causalLinks.push({
      clusterTitle: 'Cross-Platform CRM State & Store-Context Desynchronization',
      relatedIssueCodes: syncCodes.length ? syncCodes : allCodes.slice(0, 4),
      affectedPlatforms: 'Website & Mobile App',
      rootCauseAnalysis:
        'Client views cache customer, lead, and task mutations locally without optimistic version vectors or active store-context validation headers, causing stale UI reads across devices.',
      multiLocationImpact:
        'BDC follow-up notes and showroom check-ins logged at one Preston dealership location appear delayed or mismatched on desktop vs. mobile.',
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    analyzedIssueCount: scopedIssues.length,
    platformScope,
    executiveSummary: `Synthesized ${scopedIssues.length} CDK CRM ${scopedIssues.length === 1 ? 'issue' : 'issues'} (${webCodes.length} Website, ${mobCodes.length} Mobile App). Across Preston Automotive Group's multi-location dealership environment, reported defects cluster around session/store-context state management, synchronous cross-rooftop API queries, and Website-to-Mobile state parity.`,
    prestonOperationalImpact:
      'Directly impacts BDC internet-lead speed-to-contact, lot walkaround mobile check-ins, and manager desking velocity when staff operate across multiple Preston Automotive Group rooftops.',
    causalLinks,
    quickestCodingChanges: [
      {
        priorityRank: 1,
        changeTitle: 'Single-Flight Auth Refresh Mutex + Explicit X-Store-Context Header',
        speedCategory: 'Immediate Quick Win (1–2 Days)',
        resolvesIssueCodes: authCodes.length ? authCodes : allCodes.slice(0, 2),
        technicalHypothesis:
          'Parallel API calls race during token rotation and rely on mutable server-side store cookies when staff switch Preston rooftops.',
        recommendedCodeChange:
          'Implement a shared Promise/Future single-flight token refresh interceptor in both Web and Mobile HTTP clients and pass an immutable X-Dealership-Rooftop-Id header on every CRM API call.',
      },
      {
        priorityRank: 2,
        changeTitle: 'Composite Rooftop Indexing + Async Background Worker for Exports',
        speedCategory: 'Short-Term Fix (3–5 Days)',
        resolvesIssueCodes: perfCodes.length ? perfCodes : allCodes.slice(0, 3),
        technicalHypothesis:
          'CRM customer/lead endpoints scan across all Preston Automotive Group rooftops without a composite (group_id, store_id, updated_at DESC) index and generate PDFs inline.',
        recommendedCodeChange:
          'Add composite store-scoped DB indexes, enforce cursor pagination (limit 50), and move PDF/report rendering to an async job queue with WebSocket/SSE completion events.',
      },
      {
        priorityRank: 3,
        changeTitle: 'Offline-Tolerant Outbox Queue & Idempotent Mutation Keys',
        speedCategory: 'Core Reliability Fix (1 Sprint)',
        resolvesIssueCodes: syncCodes.length ? syncCodes : allCodes,
        technicalHypothesis:
          'Mobile lot dead-zones drop in-flight POST/PATCH requests for CRM notes, tasks, and lead status updates.',
        recommendedCodeChange:
          'Persist CRM mutations in a local SQLite/IndexedDB outbox with client-generated Idempotency-Key UUIDs and automatic exponential-backoff replay.',
      },
    ],
    coreUiMethodology: [
      {
        principleTitle: 'Persistent Multi-Rooftop Dealership Context Bar',
        targetWorkflow: 'Multi-Location BDC Triage & Manager Desking',
        currentPainPoint:
          'Users working across multiple Preston Automotive Group stores lose track of which dealership rooftop is active or trigger cross-store data collisions.',
        recommendedMethodology:
          'Pin a high-contrast Dealership Context Switcher in the global app shell with distinct store badges on every lead card, URL-bound store routing, and instant rooftop filtering.',
      },
      {
        principleTitle: 'Optimistic UI with Local-First Sync Indicators',
        targetWorkflow: 'Mobile Lot Walkarounds & Customer Check-In',
        currentPainPoint:
          'Blocking full-screen spinners freeze the UI when cellular/Wi-Fi signal fluctuates on dealership lots.',
        recommendedMethodology:
          'Apply optimistic state updates immediately on tap, queue mutations locally, and display a subtle non-blocking sync pill ("Synced" / "1 change queued — retrying") instead of modal spinners.',
      },
      {
        principleTitle: 'Progressive Disclosure & Split-Pane CRM Workspaces',
        targetWorkflow: 'High-Volume Lead Follow-Up & Customer Timeline Review',
        currentPainPoint:
          'Dense legacy modal stacks force BDC agents and sales staff through excessive page reloads to log a note or change lead status.',
        recommendedMethodology:
          'Adopt a master-detail split-pane layout on desktop/tablet and bottom-sheet quick actions on mobile so status changes, call logs, and notes happen inline with zero page reloads.',
      },
    ],
  };
}

async function callGeminiInsightsBrowser(scopedIssues, platformScope, bearerToken) {
  if (!bearerToken) {
    return buildPrestonFallbackInsightsBrowser(scopedIssues, platformScope);
  }
  const systemPrompt = `You are a Principal Automotive CRM Systems Architect, Staff Full-Stack Debugger, and Enterprise UX Director advising CDK engineering leadership.
CRITICAL DOMAIN CONTEXT:
- CDK is an enterprise automotive CRM application actively used across MULTIPLE dealership locations (rooftops) in the Preston Automotive Group of Dealerships.
Analyze the reported CDK CRM issues and return valid JSON with keys:
1. executiveSummary & prestonOperationalImpact
2. causalLinks (grouping exact Issue IDs and uncovering shared root causes across Website & Mobile App)
3. quickestCodingChanges (ranked hypotheses on coding changes that will most quickly solve the CDK app issues)
4. coreUiMethodology (core UI/UX methodologies developers should implement for a more functional multi-location CDK CRM app).`;

  const serialized = scopedIssues
    .map((iss) => {
      const notes = (iss.notes || []).map((n) => `${n.authorName || n.authorEmail}: ${n.text}`).join(' | ') || 'None';
      const urgLabel = normalizeUrgency(iss.urgency) ? `${normalizeUrgency(iss.urgency)}/5` : 'Unranked';
      return `- ${iss.issueCode} | CDK ${iss.platform} | Status: ${iss.status} | Urgency: ${urgLabel}\n  Description: ${iss.description}\n  Notes: ${notes}`;
    })
    .join('\n\n');

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      executiveSummary: { type: 'STRING' },
      prestonOperationalImpact: { type: 'STRING' },
      causalLinks: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            clusterTitle: { type: 'STRING' },
            relatedIssueCodes: { type: 'ARRAY', items: { type: 'STRING' } },
            affectedPlatforms: { type: 'STRING' },
            rootCauseAnalysis: { type: 'STRING' },
            multiLocationImpact: { type: 'STRING' },
          },
          required: ['clusterTitle', 'relatedIssueCodes', 'affectedPlatforms', 'rootCauseAnalysis', 'multiLocationImpact'],
        },
      },
      quickestCodingChanges: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            priorityRank: { type: 'INTEGER' },
            changeTitle: { type: 'STRING' },
            speedCategory: { type: 'STRING' },
            resolvesIssueCodes: { type: 'ARRAY', items: { type: 'STRING' } },
            technicalHypothesis: { type: 'STRING' },
            recommendedCodeChange: { type: 'STRING' },
          },
          required: ['priorityRank', 'changeTitle', 'speedCategory', 'resolvesIssueCodes', 'technicalHypothesis', 'recommendedCodeChange'],
        },
      },
      coreUiMethodology: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            principleTitle: { type: 'STRING' },
            targetWorkflow: { type: 'STRING' },
            currentPainPoint: { type: 'STRING' },
            recommendedMethodology: { type: 'STRING' },
          },
          required: ['principleTitle', 'targetWorkflow', 'currentPainPoint', 'recommendedMethodology'],
        },
      },
    },
    required: ['executiveSummary', 'prestonOperationalImpact', 'causalLinks', 'quickestCodingChanges', 'coreUiMethodology'],
  };

  const parsed = await invokeGeminiJsonBrowser({
    systemPrompt,
    userPrompt: `Analyze these ${scopedIssues.length} CDK CRM issues (${platformScope}) across Preston Automotive Group:\n\n${serialized}`,
    responseSchema,
    bearerToken,
  });
  return {
    generatedAt: new Date().toISOString(),
    analyzedIssueCount: scopedIssues.length,
    platformScope,
    ...parsed,
  };
}

async function fetchPublicReadOnlyPreservingSession(session) {
  const pub = await fetchPublicReadOnlyTrackerBrowser();
  const store = readStandaloneStore();
  store.signedIn = true;
  store.user = session.user;
  writeStandaloneStore(store);
  return {
    ...pub,
    ok: true,
    signedIn: true,
    user: session.user,
  };
}

async function handleGisDirectApi(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  let session = readGisSession();

  if (url === '/api/auth/status') {
    if (!session) return fetchPublicReadOnlyTrackerBrowser();
    return fetchPublicReadOnlyPreservingSession(session);
  }
  if (url === '/api/auth/google-sso') {
    session = await launchBrowserGisSignIn(EMBEDDED_GOOGLE_WEB_CLIENT_ID);
    return syncBrowserDirectWithGoogleDrive(session);
  }
  if (url === '/api/auth/password-login' && method === 'POST') {
    const verified = await verifyBrowserAccountCredentials(
      body.username,
      body.password
    );
    if (!verified) {
      throw new Error('Invalid username or password.');
    }
    const nextSession = {
      signedIn: true,
      authMethod: 'password',
      accessToken: isGisAccessTokenFresh(session) ? session.accessToken : '',
      expiresAtMs: isGisAccessTokenFresh(session) ? session.expiresAtMs : 0,
      geminiGranted: Boolean(session?.geminiGranted),
      geminiAccessToken: isGisGeminiTokenFresh(session)
        ? session.geminiAccessToken
        : '',
      geminiExpiresAtMs: isGisGeminiTokenFresh(session)
        ? session.geminiExpiresAtMs
        : 0,
      user: verified,
    };
    saveGisSession(nextSession);
    const store = readStandaloneStore();
    store.signedIn = true;
    store.user = verified;
    writeStandaloneStore(store);
    if (isGisAccessTokenFresh(nextSession)) {
      return syncBrowserDirectWithGoogleDrive(nextSession);
    }
    return fetchPublicReadOnlyPreservingSession(nextSession);
  }
  if (url === '/api/auth/signout') {
    clearGisSessionOnManualSignOut();
    const store = readStandaloneStore();
    store.signedIn = false;
    writeStandaloneStore(store);
    return {
      ok: true,
      signedIn: false,
      issues: store.issues || [],
      latestInsights: store.latestInsights || null,
      spreadsheetUrl: store.spreadsheetUrl || DEFAULT_SHEET_URL,
    };
  }
  if (url === '/api/sync') {
    if (!session) return fetchPublicReadOnlyTrackerBrowser();
    const isInteractive = Boolean(body.interactive);
    if (isGisAccessTokenFresh(session)) {
      try {
        return await syncBrowserDirectWithGoogleDrive(session);
      } catch (err) {
        if (err?.isAuthExpired) {
          session = invalidateExpiredGisTokensOnly(session);
          if (isInteractive && session.authMethod !== 'password') {
            return runWithGisAuthRetry(session, {}, (fresh) =>
              syncBrowserDirectWithGoogleDrive(fresh)
            );
          }
          return fetchPublicReadOnlyPreservingSession(session);
        }
        throw err;
      }
    }
    if (isInteractive && session.authMethod !== 'password') {
      return runWithGisAuthRetry(session, {}, (fresh) =>
        syncBrowserDirectWithGoogleDrive(fresh)
      );
    }
    return fetchPublicReadOnlyPreservingSession(session);
  }

  if (!session) {
    throw new Error('Please sign in to add or edit issues.');
  }

  if (session.authMethod === 'password' && !isGisAccessTokenFresh(session)) {
    const store = readStandaloneStore();
    store.signedIn = true;
    store.user = session.user;
    writeStandaloneStore(store);
    return handleStandaloneApi(url, options);
  }

  if (url === '/api/issues/insights' && method === 'POST') {
    const platformScope = String(body.platformScope || 'All Platforms');
    const includeResolved = Boolean(body.includeResolved);
    const cached = readStandaloneStore();
    const scoped = (cached.issues || []).filter((iss) => {
      if (!includeResolved && iss.status === 'Resolved') return false;
      if (platformScope === 'Website' && iss.platform !== 'Website') return false;
      if (platformScope === 'Mobile App' && iss.platform !== 'Mobile App') return false;
      return true;
    });
    if (!scoped.length) {
      throw new Error(`No matching CDK issues found for ${platformScope}.`);
    }
    return runWithGisAuthRetry(
      session,
      { includeGemini: true },
      async (freshSession) => {
        const gemToken =
          freshSession.geminiAccessToken ||
          state.geminiAccessToken ||
          freshSession.accessToken ||
          '';
        const report = await callGeminiInsightsBrowser(
          scoped,
          platformScope,
          gemToken
        );
        await syncBrowserDirectWithGoogleDrive(freshSession, async ({ store }) => {
          store.latestInsights = report;
          return null;
        });
        return { ok: true, report, latestInsights: report };
      }
    );
  }

  if (url === '/api/issues' && method === 'POST') {
    return runWithGisAuthRetry(session, {}, (freshSession) =>
      syncBrowserDirectWithGoogleDrive(
        freshSession,
        async ({ store, token, attFolderId }) => {
          const now = new Date().toISOString();
          const uploadedAtts = [];
          for (const f of body.files || []) {
            uploadedAtts.push(
              await uploadStagedFileBrowser(token, attFolderId, f, now)
            );
          }
          const maxNum = (store.issues || []).reduce(
            (acc, i) => Math.max(acc, Number(i.issueNumber || 1000)),
            1000
          );
          const num = Math.max(Number(store.nextIssueNumber || 1001), maxNum + 1);
          store.nextIssueNumber = num + 1;
          const cleanUrg = normalizeUrgency(body.urgency);
          const created = {
            id: crypto.randomUUID(),
            issueCode: `CDK-${num}`,
            issueNumber: num,
            platform: body.platform === 'Mobile App' ? 'Mobile App' : 'Website',
            description: String(body.description || '').trim(),
            evidenceLink: String(body.evidenceLink || '').trim(),
            status: 'Open',
            urgency: cleanUrg,
            attachments: uploadedAtts,
            notes: [],
            createdByEmail: freshSession.user?.email || '',
            createdByName: freshSession.user?.displayName || '',
            createdAt: now,
            updatedAt: now,
            statusUpdatedAt: now,
            urgencyUpdatedAt: cleanUrg !== null ? now : '',
          };
          store.issues.unshift(created);
          return created;
        }
      )
    );
  }

  if (url === '/api/issues/parse-multi' && method === 'POST') {
    return runWithGisAuthRetry(
      session,
      { includeGemini: true },
      async (freshSession) => {
        const gemToken =
          freshSession.geminiAccessToken ||
          state.geminiAccessToken ||
          freshSession.accessToken ||
          '';
        const tickets = await callGeminiWithBearer(
          body.rawText,
          body.defaultPlatform,
          gemToken
        );
        return { ok: true, tickets };
      }
    );
  }

  if (url === '/api/issues/batch' && method === 'POST') {
    return runWithGisAuthRetry(session, {}, async (freshSession) => {
      let createdIssues = [];
      const res = await syncBrowserDirectWithGoogleDrive(
        freshSession,
        async ({ store, token, attFolderId }) => {
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          const uploadedAtts = [];
          for (const f of body.files || []) {
            uploadedAtts.push(
              await uploadStagedFileBrowser(token, attFolderId, f, nowIso)
            );
          }

          const maxNum = (store.issues || []).reduce(
            (acc, i) => Math.max(acc, Number(i.issueNumber || 1000)),
            1000
          );
          let nextNum = Math.max(
            Number(store.nextIssueNumber || 1001),
            maxNum + 1
          );
          createdIssues = [];
          (body.tickets || []).forEach((t, idx) => {
            const cleanDesc = scrubSequentialNumberPrefix(t.description);
            if (!cleanDesc) return;
            const stamp = new Date(nowMs + idx).toISOString();
            const num = nextNum++;
            const cleanUrg = normalizeUrgency(
              t.urgency !== undefined ? t.urgency : body.urgency
            );
            createdIssues.push({
              id: crypto.randomUUID(),
              issueCode: `CDK-${num}`,
              issueNumber: num,
              platform: t.platform === 'Mobile App' ? 'Mobile App' : 'Website',
              description: cleanDesc,
              evidenceLink: String(
                t.evidenceLink || body.evidenceLink || ''
              ).trim(),
              status: 'Open',
              urgency: cleanUrg,
              attachments: uploadedAtts,
              notes: [],
              createdByEmail: freshSession.user?.email || '',
              createdByName: freshSession.user?.displayName || '',
              createdAt: stamp,
              updatedAt: stamp,
              statusUpdatedAt: stamp,
              urgencyUpdatedAt: cleanUrg !== null ? stamp : '',
            });
          });
          store.nextIssueNumber = nextNum;
          for (const c of createdIssues) store.issues.unshift(c);
          return createdIssues[createdIssues.length - 1] || null;
        }
      );
      return { ...res, createdIssues };
    });
  }

  const descriptionM = url.match(/^\/api\/issues\/([^/]+)\/description$/);
  if (descriptionM) {
    const id = decodeURIComponent(descriptionM[1]);
    const cleanDesc = String(body.description || '').trim();
    if (!cleanDesc) throw new Error('Issue description cannot be empty.');
    return runWithGisAuthRetry(session, {}, (freshSession) =>
      syncBrowserDirectWithGoogleDrive(freshSession, async ({ store }) => {
        const t = store.issues.find((i) => i.id === id);
        if (!t) throw new Error('Issue not found.');
        t.description = cleanDesc;
        t.updatedAt = new Date().toISOString();
        return t;
      })
    );
  }

  const platformM = url.match(/^\/api\/issues\/([^/]+)\/platform$/);
  if (platformM) {
    const id = decodeURIComponent(platformM[1]);
    return runWithGisAuthRetry(session, {}, (freshSession) =>
      syncBrowserDirectWithGoogleDrive(freshSession, async ({ store }) => {
        const t = store.issues.find((i) => i.id === id);
        if (!t) throw new Error('Issue not found.');
        t.platform = body.platform === 'Mobile App' ? 'Mobile App' : 'Website';
        t.updatedAt = new Date().toISOString();
        return t;
      })
    );
  }

  const statusM = url.match(/^\/api\/issues\/([^/]+)\/status$/);
  if (statusM) {
    const id = decodeURIComponent(statusM[1]);
    return runWithGisAuthRetry(session, {}, (freshSession) =>
      syncBrowserDirectWithGoogleDrive(freshSession, async ({ store }) => {
        const t = store.issues.find((i) => i.id === id);
        if (!t) throw new Error('Issue not found.');
        t.status = body.status;
        t.updatedAt = new Date().toISOString();
        t.statusUpdatedAt = t.updatedAt;
        return t;
      })
    );
  }

  const urgencyM = url.match(/^\/api\/issues\/([^/]+)\/urgency$/);
  if (urgencyM) {
    const id = decodeURIComponent(urgencyM[1]);
    return runWithGisAuthRetry(session, {}, (freshSession) =>
      syncBrowserDirectWithGoogleDrive(freshSession, async ({ store }) => {
        const t = store.issues.find((i) => i.id === id);
        if (!t) throw new Error('Issue not found.');
        t.urgency = normalizeUrgency(body.urgency);
        t.updatedAt = new Date().toISOString();
        t.urgencyUpdatedAt = t.updatedAt;
        return t;
      })
    );
  }

  const notesM = url.match(/^\/api\/issues\/([^/]+)\/notes$/);
  if (notesM) {
    const id = decodeURIComponent(notesM[1]);
    return runWithGisAuthRetry(session, {}, (freshSession) =>
      syncBrowserDirectWithGoogleDrive(freshSession, async ({ store }) => {
        const t = store.issues.find((i) => i.id === id);
        if (!t) throw new Error('Issue not found.');
        const now = new Date().toISOString();
        t.notes = t.notes || [];
        t.notes.push({
          id: crypto.randomUUID(),
          text: String(body.text || '').trim(),
          authorEmail: freshSession.user?.email || '',
          authorName: freshSession.user?.displayName || '',
          createdAt: now,
        });
        t.updatedAt = now;
        return t;
      })
    );
  }

  const attM = url.match(/^\/api\/issues\/([^/]+)\/attachments$/);
  if (attM && method === 'POST') {
    const id = decodeURIComponent(attM[1]);
    return runWithGisAuthRetry(session, {}, (freshSession) =>
      syncBrowserDirectWithGoogleDrive(
        freshSession,
        async ({ store, token, attFolderId }) => {
          const t = store.issues.find((i) => i.id === id);
          if (!t) throw new Error('Issue not found.');
          const now = new Date().toISOString();
          const uploadedAtts = [];
          for (const f of body.files || []) {
            uploadedAtts.push(
              await uploadStagedFileBrowser(token, attFolderId, f, now)
            );
          }
          t.attachments = [...(t.attachments || []), ...uploadedAtts];
          t.updatedAt = now;
          return t;
        }
      )
    );
  }

  const deleteM = url.match(/^\/api\/issues\/([^/]+)$/);
  if (deleteM && method === 'DELETE') {
    const id = decodeURIComponent(deleteM[1]);
    return runWithGisAuthRetry(session, {}, (freshSession) =>
      syncBrowserDirectWithGoogleDrive(freshSession, async ({ store }) => {
        store.deletedIssueIds = store.deletedIssueIds || {};
        store.deletedIssueIds[id] = new Date().toISOString();
        store.issues = (store.issues || []).filter((i) => i.id !== id);
        return null;
      })
    );
  }

  return runWithGisAuthRetry(session, {}, (freshSession) =>
    syncBrowserDirectWithGoogleDrive(freshSession)
  );
}

async function handleStandaloneApi(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  const store = readStandaloneStore();

  if (url === '/api/auth/status') {
    if (!store.signedIn) return fetchPublicReadOnlyTrackerBrowser();
    return { ok: true, ...store, issues: store.issues || [] };
  }
  if (url === '/api/auth/google-sso') {
    store.signedIn = true;
    writeStandaloneStore(store);
    return { ok: true, ...store };
  }
  if (url === '/api/auth/password-login' && method === 'POST') {
    const verified = await verifyBrowserAccountCredentials(
      body.username,
      body.password
    );
    if (!verified) {
      throw new Error('Invalid username or password.');
    }
    saveGisSession({
      signedIn: true,
      authMethod: 'password',
      accessToken: '',
      expiresAtMs: 0,
      user: verified,
    });
    store.signedIn = true;
    store.user = verified;
    writeStandaloneStore(store);
    return {
      ok: true,
      signedIn: true,
      authMethod: 'password',
      user: verified,
      issues: store.issues || [],
      latestInsights: store.latestInsights || null,
      spreadsheetUrl: store.spreadsheetUrl || DEFAULT_SHEET_URL,
    };
  }
  if (url === '/api/auth/signout') {
    clearGisSessionOnManualSignOut();
    store.signedIn = false;
    writeStandaloneStore(store);
    return {
      ok: true,
      signedIn: false,
      issues: store.issues || [],
      latestInsights: store.latestInsights || null,
    };
  }
  if (url === '/api/sync') {
    if (!store.signedIn) return fetchPublicReadOnlyTrackerBrowser();
    writeStandaloneStore(store);
    return { ok: true, ...store, syncedAt: store.lastSyncedAt };
  }
  if (url === '/api/issues/insights' && method === 'POST') {
    const platformScope = String(body.platformScope || 'All Platforms');
    const includeResolved = Boolean(body.includeResolved);
    const scoped = (store.issues || []).filter((iss) => {
      if (!includeResolved && iss.status === 'Resolved') return false;
      if (platformScope === 'Website' && iss.platform !== 'Website') return false;
      if (platformScope === 'Mobile App' && iss.platform !== 'Mobile App') return false;
      return true;
    });
    if (!scoped.length) {
      throw new Error(
        `No matching CDK issues found for ${platformScope}. Log an issue first or broaden your filter.`
      );
    }
    const report = await callGeminiInsightsBrowser(
      scoped,
      platformScope,
      state.geminiAccessToken || ''
    );
    store.latestInsights = report;
    writeStandaloneStore(store);
    return { ok: true, report, latestInsights: report, ...store };
  }
  if (url === '/api/issues/parse-multi' && method === 'POST') {
    const tickets = await callGeminiWithBearer(
      body.rawText,
      body.defaultPlatform,
      state.geminiAccessToken || ''
    );
    return { ok: true, tickets };
  }
  if (url === '/api/issues/batch' && method === 'POST') {
    const nowMs = Date.now();
    const maxNum = (store.issues || []).reduce(
      (acc, i) => Math.max(acc, Number(i.issueNumber || 1000)),
      1000
    );
    let nextNum = Math.max(Number(store.nextIssueNumber || 1001), maxNum + 1);
    const attachments = (body.files || []).map((f) => ({
      id: crypto.randomUUID(),
      name: f.name,
      mimeType: f.mimeType || 'application/octet-stream',
      size: Math.round(((f.base64 || '').length * 3) / 4),
      driveFileId: '',
      dataUrl: `data:${f.mimeType || 'application/octet-stream'};base64,${f.base64}`,
      webViewLink: store.spreadsheetUrl,
      uploadedAt: new Date(nowMs).toISOString(),
    }));
    const createdIssues = [];
    (body.tickets || []).forEach((t, idx) => {
      const cleanDesc = scrubSequentialNumberPrefix(t.description);
      if (!cleanDesc) return;
      const stamp = new Date(nowMs + idx).toISOString();
      const num = nextNum++;
      const cleanUrg = normalizeUrgency(
        t.urgency !== undefined ? t.urgency : body.urgency
      );
      const created = {
        id: crypto.randomUUID(),
        issueCode: `CDK-${num}`,
        issueNumber: num,
        platform: t.platform === 'Mobile App' ? 'Mobile App' : 'Website',
        description: cleanDesc,
        evidenceLink: String(t.evidenceLink || body.evidenceLink || '').trim(),
        status: 'Open',
        urgency: cleanUrg,
        attachments,
        notes: [],
        createdByEmail: store.user?.email || 'Google User',
        createdByName: store.user?.displayName || 'Google User',
        createdAt: stamp,
        updatedAt: stamp,
        statusUpdatedAt: stamp,
        urgencyUpdatedAt: cleanUrg !== null ? stamp : '',
      };
      createdIssues.push(created);
      store.issues.unshift(created);
    });
    store.nextIssueNumber = nextNum;
    writeStandaloneStore(store);
    return {
      ok: true,
      createdIssues,
      issue: createdIssues[createdIssues.length - 1] || null,
      ...store,
      syncedAt: store.lastSyncedAt,
    };
  }
  if (url === '/api/issues' && method === 'POST') {
    const now = new Date().toISOString();
    const maxNum = (store.issues || []).reduce(
      (acc, i) => Math.max(acc, Number(i.issueNumber || 1000)),
      1000
    );
    const num = Math.max(Number(store.nextIssueNumber || 1001), maxNum + 1);
    store.nextIssueNumber = num + 1;
    const attachments = (body.files || []).map((f) => ({
      id: crypto.randomUUID(),
      name: f.name,
      mimeType: f.mimeType || 'application/octet-stream',
      size: Math.round(((f.base64 || '').length * 3) / 4),
      driveFileId: '',
      dataUrl: `data:${f.mimeType || 'application/octet-stream'};base64,${f.base64}`,
      webViewLink: store.spreadsheetUrl,
      uploadedAt: now,
    }));
    const cleanUrg = normalizeUrgency(body.urgency);
    const created = {
      id: crypto.randomUUID(),
      issueCode: `CDK-${num}`,
      issueNumber: num,
      platform: body.platform === 'Mobile App' ? 'Mobile App' : 'Website',
      description: String(body.description || '').trim(),
      evidenceLink: String(body.evidenceLink || '').trim(),
      status: 'Open',
      urgency: cleanUrg,
      attachments,
      notes: [],
      createdByEmail: store.user?.email || 'Google User',
      createdByName: store.user?.displayName || 'Google User',
      createdAt: now,
      updatedAt: now,
      statusUpdatedAt: now,
      urgencyUpdatedAt: cleanUrg !== null ? now : '',
    };
    store.issues.unshift(created);
    writeStandaloneStore(store);
    return { ok: true, issue: created, ...store, syncedAt: store.lastSyncedAt };
  }

  const descriptionMatch = url.match(/^\/api\/issues\/([^/]+)\/description$/);
  if (descriptionMatch) {
    const id = decodeURIComponent(descriptionMatch[1]);
    const cleanDesc = String(body.description || '').trim();
    if (!cleanDesc) throw new Error('Issue description cannot be empty.');
    const target = store.issues.find((i) => i.id === id);
    if (!target) throw new Error('Issue not found.');
    target.description = cleanDesc;
    target.updatedAt = new Date().toISOString();
    writeStandaloneStore(store);
    return { ok: true, issue: target, ...store, syncedAt: store.lastSyncedAt };
  }

  const platformMatch = url.match(/^\/api\/issues\/([^/]+)\/platform$/);
  if (platformMatch) {
    const id = decodeURIComponent(platformMatch[1]);
    const target = store.issues.find((i) => i.id === id);
    if (!target) throw new Error('Issue not found.');
    target.platform = body.platform === 'Mobile App' ? 'Mobile App' : 'Website';
    target.updatedAt = new Date().toISOString();
    writeStandaloneStore(store);
    return { ok: true, issue: target, ...store, syncedAt: store.lastSyncedAt };
  }

  const statusMatch = url.match(/^\/api\/issues\/([^/]+)\/status$/);
  if (statusMatch) {
    const id = decodeURIComponent(statusMatch[1]);
    const target = store.issues.find((i) => i.id === id);
    if (!target) throw new Error('Issue not found.');
    target.status = body.status;
    target.updatedAt = new Date().toISOString();
    target.statusUpdatedAt = target.updatedAt;
    writeStandaloneStore(store);
    return { ok: true, issue: target, ...store, syncedAt: store.lastSyncedAt };
  }

  const urgencyMatch = url.match(/^\/api\/issues\/([^/]+)\/urgency$/);
  if (urgencyMatch) {
    const id = decodeURIComponent(urgencyMatch[1]);
    const target = store.issues.find((i) => i.id === id);
    if (!target) throw new Error('Issue not found.');
    target.urgency = normalizeUrgency(body.urgency);
    target.updatedAt = new Date().toISOString();
    target.urgencyUpdatedAt = target.updatedAt;
    writeStandaloneStore(store);
    return { ok: true, issue: target, ...store, syncedAt: store.lastSyncedAt };
  }

  const notesMatch = url.match(/^\/api\/issues\/([^/]+)\/notes$/);
  if (notesMatch) {
    const id = decodeURIComponent(notesMatch[1]);
    const target = store.issues.find((i) => i.id === id);
    if (!target) throw new Error('Issue not found.');
    const now = new Date().toISOString();
    target.notes = target.notes || [];
    target.notes.push({
      id: crypto.randomUUID(),
      text: String(body.text || '').trim(),
      authorEmail: store.user?.email || 'Google User',
      authorName: store.user?.displayName || 'Google User',
      createdAt: now,
    });
    target.updatedAt = now;
    writeStandaloneStore(store);
    return { ok: true, issue: target, ...store, syncedAt: store.lastSyncedAt };
  }

  const attMatch = url.match(/^\/api\/issues\/([^/]+)\/attachments$/);
  if (attMatch) {
    const id = decodeURIComponent(attMatch[1]);
    const target = store.issues.find((i) => i.id === id);
    if (!target) throw new Error('Issue not found.');
    const now = new Date().toISOString();
    const added = (body.files || []).map((f) => ({
      id: crypto.randomUUID(),
      name: f.name,
      mimeType: f.mimeType || 'application/octet-stream',
      size: Math.round(((f.base64 || '').length * 3) / 4),
      driveFileId: '',
      dataUrl: `data:${f.mimeType || 'application/octet-stream'};base64,${f.base64}`,
      webViewLink: store.spreadsheetUrl,
      uploadedAt: now,
    }));
    target.attachments = [...(target.attachments || []), ...added];
    target.updatedAt = now;
    writeStandaloneStore(store);
    return { ok: true, issue: target, ...store, syncedAt: store.lastSyncedAt };
  }

  const deleteMatch = url.match(/^\/api\/issues\/([^/]+)$/);
  if (deleteMatch && method === 'DELETE') {
    const id = decodeURIComponent(deleteMatch[1]);
    store.deletedIssueIds = store.deletedIssueIds || {};
    store.deletedIssueIds[id] = new Date().toISOString();
    store.issues = (store.issues || []).filter((i) => i.id !== id);
    writeStandaloneStore(store);
    return { ok: true, ...store, syncedAt: store.lastSyncedAt };
  }

  return { ok: true, ...store };
}

async function apiJson(url, options = {}) {
  if (typeof google !== 'undefined' && google.script && google.script.run) {
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};
    const callGas = (fn, ...args) =>
      new Promise((resolve, reject) => {
        google.script.run
          .withSuccessHandler(resolve)
          .withFailureHandler((e) => reject(new Error(e?.message || String(e))))[fn](
            ...args
          );
      });
    if (url === '/api/auth/password-login' && method === 'POST') {
      const verified = await verifyBrowserAccountCredentials(
        body.username,
        body.password
      );
      if (!verified) {
        throw new Error('Invalid username or password.');
      }
      const synced = await callGas('gasSyncAll');
      return {
        ...synced,
        ok: true,
        signedIn: true,
        authMethod: 'password',
        user: verified,
      };
    }
    if (
      url === '/api/auth/status' ||
      url === '/api/auth/google-sso' ||
      url === '/api/sync'
    ) {
      return callGas('gasSyncAll');
    }
    if (url === '/api/issues/insights' && method === 'POST') {
      return callGas('gasGenerateGeminiInsights', body);
    }
    if (url === '/api/issues/parse-multi' && method === 'POST') {
      return callGas('gasParseMultiIssues', body.rawText, body.defaultPlatform);
    }
    if (url === '/api/issues/batch' && method === 'POST') {
      return callGas('gasCreateBatchIssues', body);
    }
    if (url === '/api/issues' && method === 'POST') {
      return callGas('gasCreateIssue', body);
    }
    const descriptionM = url.match(/^\/api\/issues\/([^/]+)\/description$/);
    if (descriptionM) {
      return callGas(
        'gasUpdateIssueDescription',
        decodeURIComponent(descriptionM[1]),
        body.description
      );
    }
    const platformM = url.match(/^\/api\/issues\/([^/]+)\/platform$/);
    if (platformM) {
      return callGas(
        'gasUpdateIssuePlatform',
        decodeURIComponent(platformM[1]),
        body.platform
      );
    }
    const statusM = url.match(/^\/api\/issues\/([^/]+)\/status$/);
    if (statusM) {
      return callGas(
        'gasUpdateIssueStatus',
        decodeURIComponent(statusM[1]),
        body.status
      );
    }
    const notesM = url.match(/^\/api\/issues\/([^/]+)\/notes$/);
    if (notesM) {
      return callGas('gasAddIssueNote', decodeURIComponent(notesM[1]), body.text);
    }
  }

  const base = await resolveBackendBase();
  if (base === 'gis_direct') {
    return handleGisDirectApi(url, options);
  }
  if (base === 'standalone') {
    return handleStandaloneApi(url, options);
  }

  const res = await fetch(`${base}${url}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || data.reason || `Request failed (${res.status})`);
  }
  return data;
}

if (syncChannel) {
  syncChannel.onmessage = () => {
    if (resolvedApiBase === 'standalone') {
      applyServerState(readStandaloneStore());
    }
  };
}

// ============================================================================
// Sync & Auth Lifecycle
// ============================================================================
function setReportPlatformSelection(platform) {
  const isMobile = platform === 'Mobile App';
  els.platformRadioMobile.checked = isMobile;
  els.platformRadioWebsite.checked = !isMobile;
  updatePlatformCardSelection();
  try {
    localStorage.setItem(LAST_PLATFORM_KEY, isMobile ? 'Mobile App' : 'Website');
  } catch {}
}

function applyServerState(data) {
  const prevSelectedCode =
    state.issues.find((it) => it.id === state.selectedIssueId)?.issueCode || '';

  if (typeof data.signedIn === 'boolean') {
    state.signedIn = data.signedIn;
  }
  if (data.user !== undefined) {
    state.user = data.user;
  }
  if (data.spreadsheetUrl) {
    state.spreadsheetUrl = data.spreadsheetUrl;
  }
  if (data.spreadsheetId) {
    state.spreadsheetId = data.spreadsheetId;
  }
  if (data.lastSyncedAt || data.syncedAt) {
    state.lastSyncedAt = data.syncedAt || data.lastSyncedAt;
  }
  if (Array.isArray(data.issues)) {
    state.issues = data.issues;
    if (
      state.selectedIssueId &&
      !state.issues.some((it) => it.id === state.selectedIssueId)
    ) {
      const byCode = prevSelectedCode
        ? state.issues.find(
            (it) =>
              String(it.issueCode || '').toUpperCase() ===
              prevSelectedCode.toUpperCase()
          )
        : null;
      state.selectedIssueId = byCode?.id || state.issues[0]?.id || null;
    } else if (!state.selectedIssueId && state.issues.length > 0) {
      state.selectedIssueId = state.issues[0].id;
    }
    if (!state.userChangedPlatformInDraft && state.issues.length > 0) {
      setReportPlatformSelection(state.issues[0].platform);
    }
  }
  if (data.latestInsights && typeof data.latestInsights === 'object') {
    state.latestInsights = data.latestInsights;
  }
  renderAll();
}

function setSyncIndicator(mode, label) {
  els.syncStatusPill.classList.remove('hidden', 'syncing', 'error');
  if (mode === 'syncing') els.syncStatusPill.classList.add('syncing');
  if (mode === 'error') els.syncStatusPill.classList.add('error');
  els.syncStatusText.textContent = label;
}

async function syncOnAppOpenOrResume(force = false, { interactive = false } = {}) {
  const now = Date.now();
  if (!force && now - lastAutoSyncMs < 2500) return;
  lastAutoSyncMs = now;

  try {
    state.syncing = true;
    setSyncIndicator('syncing', 'Syncing latest issues…');
    const statusData = await apiJson('/api/auth/status');
    applyServerState(statusData);

    const shouldInteractiveAuth = Boolean(
      interactive &&
        statusData.signedIn &&
        statusData.user?.authMethod !== 'password'
    );
    const syncData = await apiJson('/api/sync', {
      method: 'POST',
      body: JSON.stringify({ interactive: shouldInteractiveAuth }),
    });
    state.syncing = false;
    applyServerState(syncData);
    if (state.signedIn) {
      setSyncIndicator(
        'ok',
        `Synced (${state.issues.length}) • ${formatRelativeTime(
          state.lastSyncedAt || new Date().toISOString()
        )}`
      );
    } else {
      setSyncIndicator(
        'ok',
        `Synced Live Tickets (${state.issues.length}) • Sign in to edit`
      );
    }
  } catch (err) {
    state.syncing = false;
    if (state.signedIn) {
      setSyncIndicator('error', 'Sync retry needed');
    } else {
      setSyncIndicator('ok', `Viewing Tickets (${state.issues.length})`);
    }
    console.warn('[AutoSync]', err.message);
  }
}

let pendingAuthWaiters = [];

function setAuthLoginError(message = '') {
  if (!els.authLoginError) return;
  const clean = String(message || '').trim();
  if (!clean) {
    els.authLoginError.textContent = '';
    els.authLoginError.classList.add('hidden');
  } else {
    els.authLoginError.textContent = clean;
    els.authLoginError.classList.remove('hidden');
  }
}

function openAuthLoginModal() {
  if (!els.authLoginModal) {
    return handleGoogleSignIn();
  }
  return new Promise((resolve) => {
    setAuthLoginError('');
    if (els.authPasswordInput) {
      els.authPasswordInput.type = 'password';
      els.authPasswordInput.value = '';
    }
    if (els.authTogglePasswordBtn) {
      els.authTogglePasswordBtn.textContent = 'Show';
    }
    els.authLoginModal.classList.remove('hidden');
    pendingAuthWaiters.push(resolve);
    setTimeout(() => {
      if (els.authUsernameInput && !els.authUsernameInput.value) {
        els.authUsernameInput.focus();
      } else {
        els.authPasswordInput?.focus();
      }
    }, 30);
  });
}

function closeAuthLoginModal(resultBool) {
  els.authLoginModal?.classList.add('hidden');
  setAuthLoginError('');
  const waiters = pendingAuthWaiters.slice();
  pendingAuthWaiters = [];
  for (const w of waiters) w(Boolean(resultBool));
}

async function handlePasswordLoginSubmit(e) {
  e.preventDefault();
  const username = (els.authUsernameInput?.value || '').trim();
  const password = els.authPasswordInput?.value || '';
  if (!username) {
    setAuthLoginError('Please enter your username.');
    els.authUsernameInput?.focus();
    return false;
  }
  if (!password) {
    setAuthLoginError('Please enter your password.');
    els.authPasswordInput?.focus();
    return false;
  }

  setAuthLoginError('');
  const submitSpan = els.authCredentialsSubmitBtn?.querySelector('span');
  try {
    if (els.authCredentialsSubmitBtn) els.authCredentialsSubmitBtn.disabled = true;
    if (els.authGoogleSsoBtn) els.authGoogleSsoBtn.disabled = true;
    if (submitSpan) submitSpan.textContent = 'Signing in…';

    const data = await apiJson('/api/auth/password-login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });

    if (els.authPasswordInput) els.authPasswordInput.value = '';
    applyServerState(data);
    closeAuthLoginModal(true);

    const roleSuffix = data.user?.role ? ` (${data.user.role})` : '';
    const displayLabel = data.user?.username || username;
    setSyncIndicator('ok', `Signed in as ${displayLabel}${roleSuffix}`);
    showToast(`Signed in as ${displayLabel}${roleSuffix}!`);
    return true;
  } catch (err) {
    setAuthLoginError(err.message || 'Invalid username or password.');
    return false;
  } finally {
    if (els.authCredentialsSubmitBtn) els.authCredentialsSubmitBtn.disabled = false;
    if (els.authGoogleSsoBtn) els.authGoogleSsoBtn.disabled = false;
    if (submitSpan) submitSpan.textContent = 'Sign in with Username & Password';
  }
}

async function handleGoogleSignIn() {
  const googleModalSpan = els.authGoogleSsoBtn?.querySelector('span');
  try {
    setAuthLoginError('');
    els.headerSigninBtn.disabled = true;
    if (els.authGoogleSsoBtn) els.authGoogleSsoBtn.disabled = true;
    if (els.authCredentialsSubmitBtn) els.authCredentialsSubmitBtn.disabled = true;
    if (googleModalSpan) {
      googleModalSpan.textContent = 'Signing in with Google…';
    }
    if (els.gateSigninBtn) {
      els.gateSigninBtn.disabled = true;
      const sp = els.gateSigninBtn.querySelector('span');
      if (sp) sp.textContent = 'Signing in & syncing Google Drive…';
    }

    const data = await apiJson('/api/auth/google-sso', {
      method: 'POST',
      body: JSON.stringify({}),
    });

    applyServerState(data);
    closeAuthLoginModal(true);
    setSyncIndicator('ok', 'Synced with Google Drive & Sheet');
    showToast(
      `Signed in as ${data.user?.email || 'Google User'}. Synced with Google Drive!`
    );
    if (!state.geminiGranted && !state.geminiPromptShown) {
      state.geminiPromptShown = true;
      openGeminiPermissionModal();
    }
    return true;
  } catch (err) {
    setAuthLoginError(err.message || 'Google Sign-In could not complete.');
    showToast(err.message || 'Google Sign-In could not complete.');
    return false;
  } finally {
    els.headerSigninBtn.disabled = false;
    if (els.authGoogleSsoBtn) els.authGoogleSsoBtn.disabled = false;
    if (els.authCredentialsSubmitBtn) els.authCredentialsSubmitBtn.disabled = false;
    if (googleModalSpan) {
      googleModalSpan.textContent = 'Continue with Google Single Sign-On';
    }
    if (els.gateSigninBtn) {
      els.gateSigninBtn.disabled = false;
      const sp = els.gateSigninBtn.querySelector('span');
      if (sp) sp.textContent = 'Sign in to CDK Issue Monitor';
    }
  }
}

async function ensureSignedInBeforeWrite(issueId = null) {
  const prevCode = issueId
    ? state.issues.find((i) => i.id === issueId)?.issueCode || ''
    : '';
  if (!state.signedIn) {
    showToast('Sign in with Username & Password or Google to save changes.');
    const ok = await openAuthLoginModal();
    if (!ok || !state.signedIn) return null;
  }
  if (!issueId) return true;
  if (state.issues.some((i) => i.id === issueId)) return issueId;
  if (prevCode) {
    const mapped = state.issues.find(
      (i) => String(i.issueCode || '').toUpperCase() === prevCode.toUpperCase()
    );
    if (mapped) return mapped.id;
  }
  return issueId;
}

async function handleSignOut() {
  try {
    const res = await apiJson('/api/auth/signout', { method: 'POST', body: '{}' });
    state.signedIn = false;
    state.user = null;
    if (Array.isArray(res?.issues) && res.issues.length > 0) {
      state.issues = res.issues;
    }
    state.geminiGranted = false;
    state.geminiAccessToken = '';
    state.geminiPromptShown = false;
    try {
      localStorage.removeItem(GEMINI_GRANTED_KEY);
    } catch {}
    setSyncIndicator(
      'ok',
      `Viewing Live Tickets (${state.issues.length}) • Sign in to edit`
    );
    renderAll();
    showToast('Signed out — past tickets remain visible.');
  } catch (err) {
    showToast(err.message);
  }
}

let pendingPermWaiters = [];

function openGeminiPermissionModal() {
  return new Promise((resolve) => {
    const email = state.user?.email || 'your signed-in Gmail account';
    if (els.geminiPermEmailLabel) {
      els.geminiPermEmailLabel.textContent = email;
    }
    els.geminiPermModal?.classList.remove('hidden');
    pendingPermWaiters.push(resolve);
  });
}

function closeGeminiPermissionModal(resultBool) {
  els.geminiPermModal?.classList.add('hidden');
  const waiters = pendingPermWaiters.slice();
  pendingPermWaiters = [];
  for (const w of waiters) w(resultBool);
}

async function grantGeminiPermissionFlow() {
  try {
    const email = state.user?.email || '';
    if (EMBEDDED_GOOGLE_WEB_CLIENT_ID && window.google?.accounts?.oauth2) {
      const tok = await requestBrowserGeminiToken(EMBEDDED_GOOGLE_WEB_CLIENT_ID, email);
      if (tok) {
        state.geminiAccessToken = tok;
      }
    }
    state.geminiGranted = true;
    try {
      localStorage.setItem(GEMINI_GRANTED_KEY, '1');
    } catch {}
    closeGeminiPermissionModal(true);
    renderHeaderAndGate();
    showToast(`Google Gemini permission active for ${email || 'signed-in Gmail account'}!`);
    return true;
  } catch (err) {
    closeGeminiPermissionModal(false);
    showToast(err.message || 'Google Gemini permission was not granted.');
    return false;
  }
}

function renderMultiIssuePreview() {
  if (!els.multiIssuesPreviewList) return;
  if (!state.parsedMultiDrafts.length) {
    els.multiIssuesPreviewList.classList.add('hidden');
    els.multiIssuesPreviewList.innerHTML = '';
    if (els.parseCreateMultiBtn) {
      els.parseCreateMultiBtn.querySelector('span').textContent =
        'Parse & Create Separate Tickets';
    }
    return;
  }

  els.multiIssuesPreviewList.classList.remove('hidden');
  if (els.parseCreateMultiBtn) {
    els.parseCreateMultiBtn.querySelector('span').textContent =
      `Create All ${state.parsedMultiDrafts.length} Separate Tickets`;
  }

  els.multiIssuesPreviewList.innerHTML = state.parsedMultiDrafts
    .map(
      (d, idx) => `
      <div class="multi-preview-card">
        <div class="multi-preview-top">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span class="issue-code">Ticket ${idx + 1}</span>
            <button type="button" class="filter-chip ${d.platform === 'Website' ? 'active' : ''}" data-draft-plat="${idx}:Website">CDK Website</button>
            <button type="button" class="filter-chip ${d.platform === 'Mobile App' ? 'active' : ''}" data-draft-plat="${idx}:Mobile App">CDK Mobile App</button>
          </div>
          <button type="button" class="remove-file-btn" data-remove-draft="${idx}" aria-label="Remove Ticket ${idx + 1}">✕</button>
        </div>
        <div style="font-size: 0.88rem; color: var(--ink-strong);">${escapeHtml(d.description)}</div>
      </div>
    `
    )
    .join('');
}

async function ensureGeminiPermissionBeforeParse() {
  const authed = await ensureSignedInBeforeWrite();
  if (!authed) return false;
  if (state.geminiGranted) return true;
  if (
    (state.user?.authMethod === 'password' || state.user?.username) &&
    !isGisAccessTokenFresh(readGisSession())
  ) {
    return true;
  }
  return openGeminiPermissionModal();
}

async function handlePreviewMultiIssues() {
  const rawText = (els.multiIssuesInput?.value || '').trim();
  if (!rawText) {
    els.multiIssuesInput?.focus();
    showToast('Enter multiple issues or a sequentially numbered list first.');
    return;
  }
  const okPerm = await ensureGeminiPermissionBeforeParse();
  if (!okPerm) return;

  const defaultPlatform = els.platformRadioMobile.checked ? 'Mobile App' : 'Website';
  try {
    els.previewMultiIssuesBtn.disabled = true;
    els.previewMultiIssuesBtn.textContent = 'Parsing with Gemini…';
    const res = await apiJson('/api/issues/parse-multi', {
      method: 'POST',
      body: JSON.stringify({
        rawText,
        defaultPlatform,
        geminiAccessToken: state.geminiAccessToken || '',
      }),
    });
    state.parsedMultiDrafts = (res.tickets || []).map((t) => ({
      description: scrubSequentialNumberPrefix(t.description),
      platform: t.platform === 'Mobile App' ? 'Mobile App' : 'Website',
      evidenceLink: t.evidenceLink || '',
      urgency: state.draftUrgency,
    }));
    renderMultiIssuePreview();
    showToast(
      `Parsed ${state.parsedMultiDrafts.length} separate tickets (separator numbers scrubbed)!`
    );
  } catch (err) {
    showToast(err.message || 'Failed to parse issues.');
  } finally {
    els.previewMultiIssuesBtn.disabled = false;
    els.previewMultiIssuesBtn.textContent = 'Preview Split Tickets';
  }
}

async function handleParseAndCreateMultiIssues() {
  const rawText = (els.multiIssuesInput?.value || '').trim();
  if (!rawText && !state.parsedMultiDrafts.length) {
    els.multiIssuesInput?.focus();
    showToast('Describe multiple issues or enter sequentially numbered issues first.');
    return;
  }
  const okPerm = await ensureGeminiPermissionBeforeParse();
  if (!okPerm) return;

  const defaultPlatform = els.platformRadioMobile.checked ? 'Mobile App' : 'Website';
  const evidenceLink = els.evidenceLinkInput.value.trim();
  if (evidenceLink && !/^https?:\/\//i.test(evidenceLink)) {
    els.evidenceLinkInput.focus();
    showToast('Evidence link should start with http:// or https://');
    return;
  }

  try {
    els.parseCreateMultiBtn.disabled = true;
    els.parseCreateMultiBtn.querySelector('span').textContent =
      'Parsing & Saving Separate Tickets…';
    setSyncIndicator('syncing', 'Splitting & syncing tickets to Google Drive…');

    let drafts = state.parsedMultiDrafts;
    if (!drafts.length) {
      const parsedRes = await apiJson('/api/issues/parse-multi', {
        method: 'POST',
        body: JSON.stringify({
          rawText,
          defaultPlatform,
          geminiAccessToken: state.geminiAccessToken || '',
        }),
      });
      drafts = (parsedRes.tickets || []).map((t) => ({
        description: scrubSequentialNumberPrefix(t.description),
        platform: t.platform === 'Mobile App' ? 'Mobile App' : 'Website',
        evidenceLink: t.evidenceLink || '',
        urgency: state.draftUrgency,
      }));
    }

    if (!drafts.length) {
      throw new Error('No separate issues could be parsed from the text.');
    }

    const batchRes = await apiJson('/api/issues/batch', {
      method: 'POST',
      body: JSON.stringify({
        tickets: drafts,
        evidenceLink,
        urgency: state.draftUrgency,
        files: state.stagedFiles.map((f) => ({
          name: f.name,
          mimeType: f.mimeType,
          base64: f.base64,
        })),
      }),
    });

    const createdList = batchRes.createdIssues || (batchRes.issue ? [batchRes.issue] : []);
    const lastPlat =
      createdList.length > 0
        ? createdList[createdList.length - 1].platform
        : defaultPlatform;

    els.multiIssuesInput.value = '';
    els.evidenceLinkInput.value = '';
    state.parsedMultiDrafts = [];
    renderMultiIssuePreview();
    state.userChangedPlatformInDraft = false;
    setReportPlatformSelection(lastPlat);
    state.draftUrgency = null;
    renderReportUrgencyBar();
    state.stagedFiles = [];
    els.filesInput.value = '';
    renderStagedFiles();

    state.selectedIssueId = batchRes.issue?.id || state.selectedIssueId;
    applyServerState(batchRes);
    setSyncIndicator('ok', 'Synced • Just now');

    const count = createdList.length || drafts.length;
    showToast(
      `Created ${count} separate ${count === 1 ? 'ticket' : 'tickets'} & synced to Google Drive!`,
      'View Issues',
      () => {
        state.selectedIssueId = batchRes.issue?.id || state.selectedIssueId;
        state.mobileDetailOpen = true;
        switchPage('issues');
      }
    );
  } catch (err) {
    setSyncIndicator('error', 'Save error');
    showToast(err.message || 'Failed to create separate tickets.');
  } finally {
    els.parseCreateMultiBtn.disabled = false;
    renderMultiIssuePreview();
  }
}

// ============================================================================
// Page 1: Staged Uploads & Issue Submission
// ============================================================================
function renderReportUrgencyBar() {
  if (!els.reportUrgencyBar) return;
  const cur = state.draftUrgency === null ? '' : String(state.draftUrgency);
  els.reportUrgencyBar.querySelectorAll('[data-report-urgency]').forEach((btn) => {
    const val = btn.getAttribute('data-report-urgency') || '';
    const active = val === cur;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  });
}

async function stageSelectedFiles(fileList) {
  const files = Array.from(fileList || []);
  for (const file of files) {
    if (file.size > 25 * 1024 * 1024) {
      showToast(`${file.name} exceeds 25 MB per-file limit.`);
      continue;
    }
    try {
      const { dataUrl, base64 } = await readFileAsBase64(file);
      state.stagedFiles.push({
        id: crypto.randomUUID(),
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
        base64,
        previewUrl: isImageMime(file.type, file.name) ? dataUrl : '',
      });
    } catch (err) {
      showToast(err.message);
    }
  }
  renderStagedFiles();
}

function renderStagedFiles() {
  if (state.stagedFiles.length === 0) {
    els.stagedFilesContainer.classList.add('hidden');
    els.stagedFilesContainer.innerHTML = '';
    return;
  }

  els.stagedFilesContainer.classList.remove('hidden');
  els.stagedFilesContainer.innerHTML = state.stagedFiles
    .map((f) => {
      const ext = (f.name.split('.').pop() || 'FILE').toUpperCase().slice(0, 4);
      const thumbHtml = f.previewUrl
        ? `<img src="${f.previewUrl}" alt="${escapeHtml(f.name)}" class="staged-thumb" />`
        : `<div class="staged-thumb">${escapeHtml(ext)}</div>`;

      return `
        <div class="staged-file-card">
          ${thumbHtml}
          <div class="staged-file-meta">
            <div class="staged-file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
            <div class="staged-file-size">${formatBytes(f.size)}</div>
          </div>
          <button type="button" class="remove-file-btn" data-remove-staged="${escapeHtml(f.id)}" aria-label="Remove ${escapeHtml(f.name)}">
            ✕
          </button>
        </div>
      `;
    })
    .join('');
}

async function handleReportIssueSubmit(e) {
  e.preventDefault();
  const platform = els.platformRadioMobile.checked ? 'Mobile App' : 'Website';
  const description = els.descriptionInput.value.trim();
  const multiRaw = (els.multiIssuesInput?.value || '').trim();
  const evidenceLink = els.evidenceLinkInput.value.trim();

  if (!description && multiRaw) {
    await handleParseAndCreateMultiIssues();
    return;
  }

  if (!description) {
    els.descriptionInput.focus();
    showToast('Please enter a description of the issue (or use the Multi-Issue Gemini field).');
    return;
  }

  if (evidenceLink && !/^https?:\/\//i.test(evidenceLink)) {
    els.evidenceLinkInput.focus();
    showToast('Evidence link should start with http:// or https://');
    return;
  }

  const authed = await ensureSignedInBeforeWrite();
  if (!authed) return;

  try {
    els.submitIssueBtn.disabled = true;
    els.submitIssueBtn.querySelector('span').textContent =
      state.stagedFiles.length > 0
        ? 'Uploading to Google Drive & Saving…'
        : 'Saving to Google Drive…';
    setSyncIndicator('syncing', 'Saving to Google Drive & Sheet…');

    const payload = {
      platform,
      description,
      evidenceLink,
      urgency: state.draftUrgency,
      files: state.stagedFiles.map((f) => ({
        name: f.name,
        mimeType: f.mimeType,
        base64: f.base64,
      })),
    };

    const res = await apiJson('/api/issues', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    // Reset form fields while defaulting next issue to the platform just used
    els.descriptionInput.value = '';
    els.evidenceLinkInput.value = '';
    state.userChangedPlatformInDraft = false;
    setReportPlatformSelection(platform);
    state.draftUrgency = null;
    renderReportUrgencyBar();
    state.stagedFiles = [];
    els.filesInput.value = '';
    renderStagedFiles();

    state.selectedIssueId = res.issue?.id || state.selectedIssueId;
    applyServerState(res);
    setSyncIndicator('ok', 'Synced • Just now');

    showToast(
      `${res.issue?.issueCode || 'Issue'} saved to Google Drive & Spreadsheet!`,
      'View Issue',
      () => {
        state.selectedIssueId = res.issue?.id;
        state.mobileDetailOpen = true;
        switchPage('issues');
      }
    );
  } catch (err) {
    setSyncIndicator('error', 'Save error');
    showToast(err.message || 'Failed to save issue.');
  } finally {
    els.submitIssueBtn.disabled = false;
    els.submitIssueBtn.querySelector('span').textContent = 'Submit Issue';
  }
}

// ============================================================================
// Page 2: Status Updates, Urgency Ranking, Auto-Syncing Notes & Uploads
// ============================================================================
async function handlePlatformChange(issueId, newPlatform) {
  const realId = await ensureSignedInBeforeWrite(issueId);
  if (!realId) return;
  const target = state.issues.find((i) => i.id === realId);
  if (!target || target.platform === newPlatform) return;

  const prevPlatform = target.platform;
  target.platform = newPlatform;
  target.updatedAt = new Date().toISOString();
  if (state.platformFilter !== 'All' && state.platformFilter !== newPlatform) {
    state.platformFilter = 'All';
    els.platformFilterSelect.value = 'All';
  }
  renderIssuesPage();
  setSyncIndicator('syncing', 'Syncing platform to Drive & Sheet…');

  try {
    const res = await apiJson(`/api/issues/${encodeURIComponent(realId)}/platform`, {
      method: 'PATCH',
      body: JSON.stringify({ platform: newPlatform }),
    });
    applyServerState(res);
    setSyncIndicator('ok', 'Synced • Just now');
    showToast(`${target.issueCode} target platform changed to CDK ${newPlatform}`);
  } catch (err) {
    target.platform = prevPlatform;
    renderIssuesPage();
    setSyncIndicator('error', 'Sync error');
    showToast(err.message);
  }
}

async function handleDescriptionChange(issueId, descInputEl, saveBtnEl) {
  const cleanDesc = descInputEl.value.trim();
  if (!cleanDesc) {
    descInputEl.focus();
    showToast('Issue description cannot be empty.');
    return;
  }
  const realId = await ensureSignedInBeforeWrite(issueId);
  if (!realId) return;
  const target = state.issues.find((i) => i.id === realId);
  if (!target) return;
  if (cleanDesc === target.description) {
    state.editingDescIssueId = null;
    renderIssuesPage();
    return;
  }

  const prevDesc = target.description;
  target.description = cleanDesc;
  target.updatedAt = new Date().toISOString();
  state.editingDescIssueId = null;
  renderIssuesPage();
  setSyncIndicator('syncing', 'Syncing updated description to Drive & Sheet…');

  try {
    if (saveBtnEl) saveBtnEl.disabled = true;
    const res = await apiJson(`/api/issues/${encodeURIComponent(realId)}/description`, {
      method: 'PATCH',
      body: JSON.stringify({ description: cleanDesc }),
    });
    applyServerState(res);
    setSyncIndicator('ok', 'Synced • Just now');
    showToast(`${target.issueCode} description updated & synced to Google Drive!`);
  } catch (err) {
    target.description = prevDesc;
    renderIssuesPage();
    setSyncIndicator('error', 'Sync error');
    showToast(err.message);
  }
}

async function handleStatusChange(issueId, newStatus) {
  const realId = await ensureSignedInBeforeWrite(issueId);
  if (!realId) return;
  const target = state.issues.find((i) => i.id === realId);
  if (!target || target.status === newStatus) return;

  const prevStatus = target.status;
  target.status = newStatus;
  target.updatedAt = new Date().toISOString();
  renderIssuesPage();
  setSyncIndicator('syncing', 'Syncing status to Drive & Sheet…');

  try {
    const res = await apiJson(`/api/issues/${encodeURIComponent(realId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: newStatus }),
    });
    applyServerState(res);
    setSyncIndicator('ok', 'Synced • Just now');
    showToast(`${target.issueCode} marked ${newStatus}`);
  } catch (err) {
    target.status = prevStatus;
    renderIssuesPage();
    setSyncIndicator('error', 'Sync error');
    showToast(err.message);
  }
}

async function handleUrgencyChange(issueId, rawUrgency) {
  const nextUrgency = normalizeUrgency(rawUrgency);
  const realId = await ensureSignedInBeforeWrite(issueId);
  if (!realId) return;
  const target = state.issues.find((i) => i.id === realId);
  if (!target) return;
  const curUrgency = normalizeUrgency(target.urgency);
  if (curUrgency === nextUrgency) return;

  const prevUrgency = curUrgency;
  target.urgency = nextUrgency;
  target.updatedAt = new Date().toISOString();
  target.urgencyUpdatedAt = target.updatedAt;
  if (
    state.urgencyFilter !== 'All' &&
    ((state.urgencyFilter === 'unranked' && nextUrgency !== null) ||
      (state.urgencyFilter === 'high' && Number(nextUrgency || 0) < 4) ||
      (normalizeUrgency(state.urgencyFilter) !== null &&
        normalizeUrgency(state.urgencyFilter) !== nextUrgency))
  ) {
    state.urgencyFilter = 'All';
    if (els.urgencyFilterSelect) els.urgencyFilterSelect.value = 'All';
  }
  renderIssuesPage();
  setSyncIndicator('syncing', 'Syncing urgency rank to Drive & Sheet…');

  try {
    const res = await apiJson(`/api/issues/${encodeURIComponent(realId)}/urgency`, {
      method: 'PATCH',
      body: JSON.stringify({ urgency: nextUrgency }),
    });
    applyServerState(res);
    setSyncIndicator('ok', 'Synced • Just now');
    showToast(
      nextUrgency
        ? `${target.issueCode} ranked ${nextUrgency}/5 (${URGENCY_LABELS[nextUrgency]})`
        : `${target.issueCode} urgency cleared to Unranked`
    );
  } catch (err) {
    target.urgency = prevUrgency;
    renderIssuesPage();
    setSyncIndicator('error', 'Sync error');
    showToast(err.message);
  }
}

async function handleAddNote(issueId, noteInputEl, submitBtnEl) {
  const text = noteInputEl.value.trim();
  if (!text) {
    noteInputEl.focus();
    return;
  }
  const realId = await ensureSignedInBeforeWrite(issueId);
  if (!realId) return;

  try {
    submitBtnEl.disabled = true;
    submitBtnEl.textContent = 'Saving & Syncing…';
    setSyncIndicator('syncing', 'Syncing note to Drive & Sheet…');

    const res = await apiJson(`/api/issues/${encodeURIComponent(realId)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });

    applyServerState(res);
    setSyncIndicator('ok', 'Synced • Just now');
    showToast('Note added and synced to Google Drive & Sheet.');
  } catch (err) {
    submitBtnEl.disabled = false;
    submitBtnEl.textContent = 'Add Note';
    setSyncIndicator('error', 'Sync error');
    showToast(err.message);
  }
}

async function handleAdditionalFilesOnIssue(issueId, fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const realId = await ensureSignedInBeforeWrite(issueId);
  if (!realId) return;
  try {
    setSyncIndicator('syncing', 'Uploading attachment to Google Drive…');
    const encoded = [];
    for (const file of files) {
      const { base64 } = await readFileAsBase64(file);
      encoded.push({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64,
      });
    }
    const res = await apiJson(
      `/api/issues/${encodeURIComponent(realId)}/attachments`,
      {
        method: 'POST',
        body: JSON.stringify({ files: encoded }),
      }
    );
    applyServerState(res);
    setSyncIndicator('ok', 'Synced • Just now');
    showToast('Uploaded to Google Drive & updated Google Sheet.');
  } catch (err) {
    setSyncIndicator('error', 'Upload error');
    showToast(err.message);
  }
}

// ============================================================================
// Rendering
// ============================================================================
function switchPage(page) {
  state.activePage =
    page === 'issues' ? 'issues' : page === 'insights' ? 'insights' : 'report';
  renderAll();
}

function updatePlatformCardSelection() {
  const isMobile = els.platformRadioMobile.checked;
  els.platformCardWebsite.classList.toggle('selected', !isMobile);
  els.platformCardMobile.classList.toggle('selected', isMobile);
}

function getFilteredIssues() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.issues.filter((issue) => {
    if (state.platformFilter !== 'All' && issue.platform !== state.platformFilter) {
      return false;
    }
    if (state.statusFilter !== 'All' && issue.status !== state.statusFilter) {
      return false;
    }
    const u = normalizeUrgency(issue.urgency);
    if (state.urgencyFilter !== 'All') {
      if (state.urgencyFilter === 'unranked') {
        if (u !== null) return false;
      } else if (state.urgencyFilter === 'high') {
        if ((u || 0) < 4) return false;
      } else {
        const targetU = normalizeUrgency(state.urgencyFilter);
        if (targetU !== null && u !== targetU) return false;
      }
    }
    if (q) {
      const notesStr = (issue.notes || [])
        .map((n) => `${n.text} ${n.authorName} ${n.authorEmail}`)
        .join(' ');
      const attStr = (issue.attachments || []).map((a) => a.name).join(' ');
      const urgText = u ? `urgency ${u} ${URGENCY_LABELS[u]}` : 'unranked';
      const haystack = [
        issue.issueCode,
        issue.platform,
        issue.status,
        urgText,
        issue.description,
        issue.evidenceLink,
        issue.createdByEmail,
        notesStr,
        attStr,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  if (state.sortBy === 'urgency_desc') {
    filtered.sort((a, b) => {
      const ua = normalizeUrgency(a.urgency) ?? -1;
      const ub = normalizeUrgency(b.urgency) ?? -1;
      if (ub !== ua) return ub - ua;
      return Number(b.issueNumber || 0) - Number(a.issueNumber || 0);
    });
  } else if (state.sortBy === 'urgency_asc') {
    filtered.sort((a, b) => {
      const ua = normalizeUrgency(a.urgency) ?? 99;
      const ub = normalizeUrgency(b.urgency) ?? 99;
      if (ua !== ub) return ua - ub;
      return Number(b.issueNumber || 0) - Number(a.issueNumber || 0);
    });
  }

  return filtered;
}

function renderHeaderAndGate() {
  els.navIssuesCount.textContent = String(state.issues.length);

  els.navReportTab.classList.toggle('active', state.activePage === 'report');
  els.navReportTab.setAttribute('aria-selected', String(state.activePage === 'report'));
  els.navIssuesTab.classList.toggle('active', state.activePage === 'issues');
  els.navIssuesTab.setAttribute('aria-selected', String(state.activePage === 'issues'));
  if (els.navInsightsTab) {
    els.navInsightsTab.classList.toggle('active', state.activePage === 'insights');
    els.navInsightsTab.setAttribute('aria-selected', String(state.activePage === 'insights'));
  }

  els.ssoGateSection?.classList.add('hidden');
  els.authenticatedWorkspace.classList.remove('hidden');
  els.manualSyncBtn.classList.remove('hidden');
  els.syncStatusPill.classList.remove('hidden');

  const sheetHref = state.spreadsheetUrl || DEFAULT_SHEET_URL;
  if (sheetHref) {
    els.openSheetBtn.href = sheetHref;
    els.openSheetBtn.classList.remove('hidden');
  }

  if (!state.signedIn) {
    els.headerSigninBtn.classList.remove('hidden');
    els.userChip.classList.add('hidden');
    if (els.geminiPermBadge && els.grantGeminiPermBtn) {
      els.geminiPermBadge.classList.add('hidden');
      els.grantGeminiPermBtn.classList.remove('hidden');
    }
    if (els.insightsGrantPermBtn) {
      els.insightsGrantPermBtn.classList.remove('hidden');
    }
  } else {
    els.headerSigninBtn.classList.add('hidden');
    els.userChip.classList.remove('hidden');

    const email = state.user?.email || state.user?.displayName || 'User';
    const chipLabel = state.user?.username
      ? state.user.role
        ? `${state.user.username} • ${state.user.role}`
        : state.user.username
      : email;
    els.userEmailLabel.textContent = chipLabel;
    const initial = (
      state.user?.username ||
      state.user?.displayName ||
      email ||
      'U'
    )
      .trim()
      .charAt(0)
      .toUpperCase();
    els.userAvatarFallback.textContent = initial;

    if (state.user?.photoUrl) {
      els.userAvatarImg.src = state.user.photoUrl;
      els.userAvatarImg.classList.remove('hidden');
      els.userAvatarFallback.classList.add('hidden');
    } else {
      els.userAvatarImg.classList.add('hidden');
      els.userAvatarFallback.classList.remove('hidden');
    }

    if (els.geminiPermBadge && els.grantGeminiPermBtn) {
      els.geminiPermBadge.classList.toggle('hidden', !state.geminiGranted);
      els.geminiPermBadge.textContent = `✓ Gemini Connected (${email})`;
      els.grantGeminiPermBtn.classList.toggle('hidden', state.geminiGranted);
    }
    if (els.insightsGrantPermBtn) {
      els.insightsGrantPermBtn.classList.toggle('hidden', state.geminiGranted);
    }
  }

  els.pageReport.classList.toggle('hidden', state.activePage !== 'report');
  els.pageSearch.classList.toggle('hidden', state.activePage !== 'issues');
  els.pageInsights?.classList.toggle('hidden', state.activePage !== 'insights');
}

function renderIssuesPage() {
  // Counts across current platform filter
  const platformScoped = state.issues.filter(
    (i) => state.platformFilter === 'All' || i.platform === state.platformFilter
  );
  els.countAll.textContent = String(platformScoped.length);
  els.countOpen.textContent = String(
    platformScoped.filter((i) => i.status === 'Open').length
  );
  els.countProgress.textContent = String(
    platformScoped.filter((i) => i.status === 'In Progress').length
  );
  els.countUnresolved.textContent = String(
    platformScoped.filter((i) => i.status === 'Unresolved').length
  );
  els.countResolved.textContent = String(
    platformScoped.filter((i) => i.status === 'Resolved').length
  );

  els.statusFilterBar.querySelectorAll('.filter-chip').forEach((chip) => {
    chip.classList.toggle(
      'active',
      chip.getAttribute('data-filter-status') === state.statusFilter
    );
  });

  const filtered = getFilteredIssues();

  if (filtered.length === 0) {
    els.emptyState.classList.remove('hidden');
    els.issuesWorkspace.classList.add('hidden');
    if (state.issues.length === 0) {
      els.emptyStateTitle.textContent = 'No CDK issues logged yet';
      els.emptyStateSubtitle.textContent =
        'Use the Report Issue tab to log your first CDK Website or Mobile App issue.';
    } else {
      els.emptyStateTitle.textContent = 'No matching issues found';
      els.emptyStateSubtitle.textContent =
        'Try adjusting your search keywords, platform filter, or status filter.';
    }
    return;
  }

  els.emptyState.classList.add('hidden');
  els.issuesWorkspace.classList.remove('hidden');
  els.issuesWorkspace.classList.toggle('mobile-detail-open', state.mobileDetailOpen);

  if (!filtered.some((i) => i.id === state.selectedIssueId)) {
    state.selectedIssueId = filtered[0].id;
  }

  els.issuesListPane.innerHTML = filtered
    .map((issue) => {
      const isSelected = issue.id === state.selectedIssueId;
      const notesLen = (issue.notes || []).length;
      const attsLen = (issue.attachments || []).length;
      const urg = normalizeUrgency(issue.urgency);
      const urgBadgeAttr = urg ? String(urg) : 'unranked';
      const urgBadgeText = urg ? `${urg}/5 • ${URGENCY_LABELS[urg]}` : 'Unranked';
      return `
        <button
          type="button"
          class="issue-list-card ${isSelected ? 'selected' : ''}"
          data-select-issue="${escapeHtml(issue.id)}"
        >
          <div class="issue-card-top">
            <div class="issue-code-group" style="flex-wrap:wrap;">
              <span class="issue-code">${escapeHtml(issue.issueCode)}</span>
              <span class="platform-tag">${escapeHtml(issue.platform)}</span>
              <span class="urgency-badge" data-urgency="${escapeHtml(urgBadgeAttr)}">${escapeHtml(urgBadgeText)}</span>
            </div>
            <span class="status-badge" data-status="${escapeHtml(issue.status)}">${escapeHtml(issue.status)}</span>
          </div>
          <p class="issue-card-desc">${escapeHtml(issue.description)}</p>
          <div class="issue-card-meta">
            <span>${escapeHtml(formatRelativeTime(issue.updatedAt || issue.createdAt))}</span>
            <span class="issue-card-counts">
              ${attsLen > 0 ? `<span>📎 ${attsLen}</span>` : ''}
              <span>💬 ${notesLen} ${notesLen === 1 ? 'note' : 'notes'}</span>
            </span>
          </div>
        </button>
      `;
    })
    .join('');

  const selected =
    filtered.find((i) => i.id === state.selectedIssueId) || filtered[0];
  renderIssueDetail(selected);
}

function renderIssueDetail(issue) {
  if (!issue) {
    els.issueDetailContent.innerHTML = '';
    return;
  }

  const curUrg = normalizeUrgency(issue.urgency);
  const detailUrgBadgeAttr = curUrg ? String(curUrg) : 'unranked';
  const detailUrgBadgeText = formatUrgencyBadgeLabel(curUrg);

  const urgencyButtonsHtml = [
    `<button type="button" class="urgency-btn ${curUrg === null ? 'active' : ''}" data-change-urgency="">Unranked</button>`,
    ...[1, 2, 3, 4, 5].map((u) => {
      const active = curUrg === u ? 'active' : '';
      return `
        <button
          type="button"
          class="urgency-btn ${active}"
          data-urgency="${u}"
          data-change-urgency="${u}"
        >
          <span class="urg-num">${u}</span>
          <span class="urg-txt">${escapeHtml(URGENCY_LABELS[u])}</span>
        </button>
      `;
    }),
  ].join('');

  const statusButtonsHtml = STATUS_OPTIONS.map((st) => {
    const active = issue.status === st ? 'active' : '';
    return `
      <button
        type="button"
        class="status-action-btn ${active}"
        data-status="${escapeHtml(st)}"
        data-change-status="${escapeHtml(st)}"
      >
        <span class="dot"></span>
        <span>${escapeHtml(st)}</span>
      </button>
    `;
  }).join('');

  const evidenceHtml = issue.evidenceLink
    ? `
      <div class="detail-section">
        <h3 class="detail-section-title">Evidence Link</h3>
        <a
          href="${escapeHtml(issue.evidenceLink)}"
          target="_blank"
          rel="noopener noreferrer"
          class="evidence-link-box"
        >
          <span>🔗 ${escapeHtml(issue.evidenceLink)}</span>
        </a>
      </div>
    `
    : '';

  const attachments = Array.isArray(issue.attachments) ? issue.attachments : [];
  const hasGisToken = isGisAccessTokenFresh(readGisSession());
  const attachmentsCardsHtml = attachments
    .map((att) => {
      const isGisDirect = resolvedApiBase === 'gis_direct';
      const basePrefix =
        resolvedApiBase &&
        resolvedApiBase !== 'standalone' &&
        resolvedApiBase !== 'gis_direct'
          ? resolvedApiBase
          : '';
      const cachedBlobUrl =
        att.driveFileId && driveBlobUrlCache.has(att.driveFileId)
          ? driveBlobUrlCache.get(att.driveFileId)
          : '';
      const publicDriveThumb =
        att.driveFileId && (isGisDirect || resolvedApiBase === 'standalone') && !hasGisToken
          ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(att.driveFileId)}&sz=w1000`
          : '';
      const localPreviewUrl =
        att.dataUrl ||
        cachedBlobUrl ||
        publicDriveThumb ||
        (att.driveFileId && !isGisDirect
          ? `${basePrefix}/api/attachments/${encodeURIComponent(att.driveFileId)}`
          : '');
      const driveLink =
        att.webViewLink ||
        (att.driveFileId
          ? `https://drive.google.com/file/d/${encodeURIComponent(att.driveFileId)}/view`
          : '#');
      const isImg = isImageMime(att.mimeType, att.name);
      const ext = (att.name.split('.').pop() || 'DOC').toUpperCase().slice(0, 5);

      const previewInner =
        isImg && localPreviewUrl
          ? `<img src="${escapeHtml(localPreviewUrl)}" alt="${escapeHtml(att.name)}" loading="lazy" />`
          : isImg && isGisDirect && att.driveFileId
            ? `<img data-drive-img-id="${escapeHtml(att.driveFileId)}" alt="${escapeHtml(att.name)}" loading="lazy" style="display:none;" /><span class="attachment-doc-badge" data-drive-badge-id="${escapeHtml(att.driveFileId)}">${escapeHtml(ext)}</span>`
            : `<span class="attachment-doc-badge">${escapeHtml(ext)}</span>`;

      return `
        <div class="attachment-card">
          <div
            class="attachment-preview"
            data-preview-url="${escapeHtml(isImg && localPreviewUrl ? localPreviewUrl : driveLink)}"
            data-preview-is-img="${isImg && localPreviewUrl ? '1' : '0'}"
            data-preview-name="${escapeHtml(att.name)}"
            data-preview-drive="${escapeHtml(driveLink)}"
          >
            ${previewInner}
          </div>
          <div class="attachment-footer">
            <div class="attachment-name" title="${escapeHtml(att.name)}">${escapeHtml(att.name)}</div>
            <a href="${escapeHtml(driveLink)}" target="_blank" rel="noopener noreferrer" class="attachment-drive-link">
              Open in Google Drive ↗
            </a>
          </div>
        </div>
      `;
    })
    .join('');

  const notes = Array.isArray(issue.notes) ? issue.notes : [];
  const notesListHtml =
    notes.length === 0
      ? `<p style="margin: 0 0 12px; font-size: 0.86rem; color: var(--ink-muted);">No notes yet. Add a note below — it will sync automatically to Google Drive and your Google Spreadsheet.</p>`
      : `
        <div class="notes-list">
          ${notes
            .map(
              (n) => `
            <div class="note-item">
              <div class="note-meta">
                <span class="note-author">${escapeHtml(n.authorName || n.authorEmail || 'User')}</span>
                <span>${escapeHtml(formatDateTime(n.createdAt))}</span>
              </div>
              <p class="note-text">${escapeHtml(n.text)}</p>
            </div>
          `
            )
            .join('')}
        </div>
      `;

  els.issueDetailContent.innerHTML = `
    <div class="detail-header">
      <div>
        <div class="detail-id-row" style="flex-wrap:wrap;">
          <span class="detail-code">${escapeHtml(issue.issueCode)}</span>
          <span class="platform-tag">CDK ${escapeHtml(issue.platform)}</span>
          <span class="status-badge" data-status="${escapeHtml(issue.status)}">${escapeHtml(issue.status)}</span>
          <span class="urgency-badge" data-urgency="${escapeHtml(detailUrgBadgeAttr)}">${escapeHtml(detailUrgBadgeText)}</span>
        </div>
        <div class="detail-timestamps">
          Reported ${escapeHtml(formatDateTime(issue.createdAt))}
          ${issue.createdByEmail ? ` by ${escapeHtml(issue.createdByEmail)}` : ''}
        </div>
      </div>

      <div>
        <input
          type="file"
          id="detail-extra-file-input"
          class="hidden"
          multiple
          accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.log,.json,.har,.zip"
        />
        <button type="button" id="detail-upload-more-btn" class="secondary-btn">
          + Attach File
        </button>
      </div>
    </div>

    <div class="detail-section">
      <h3 class="detail-section-title">Urgency Rank (1 = Not Urgent → 5 = Urgent)</h3>
      <div class="urgency-selector-bar" role="group" aria-label="Rank Issue Urgency 1 to 5">
        ${urgencyButtonsHtml}
      </div>
    </div>

    <div class="detail-section">
      <h3 class="detail-section-title">Target Platform</h3>
      <div class="platform-action-grid" role="group" aria-label="Change Target Platform">
        <button
          type="button"
          class="platform-action-btn ${issue.platform === 'Website' ? 'active' : ''}"
          data-change-platform="Website"
        >
          <span>🖥️ CDK Website</span>
        </button>
        <button
          type="button"
          class="platform-action-btn ${issue.platform === 'Mobile App' ? 'active' : ''}"
          data-change-platform="Mobile App"
        >
          <span>📱 CDK Mobile App</span>
        </button>
      </div>
    </div>

    <div class="detail-section">
      <h3 class="detail-section-title">Update Issue Status</h3>
      <div class="status-action-grid" role="group" aria-label="Mark Issue Status">
        ${statusButtonsHtml}
      </div>
    </div>

    <div class="detail-section">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;">
        <h3 class="detail-section-title" style="margin-bottom:0;">Issue Description</h3>
        ${
          state.editingDescIssueId !== issue.id
            ? `<button type="button" id="detail-edit-desc-btn" class="secondary-btn compact-btn">✏️ Edit Description</button>`
            : ''
        }
      </div>
      ${
        state.editingDescIssueId === issue.id
          ? `
            <div class="note-composer">
              <textarea id="detail-edit-desc-input" class="textarea-input">${escapeHtml(issue.description)}</textarea>
              <div class="note-composer-actions" style="justify-content:flex-end;gap:8px;">
                <button type="button" id="detail-cancel-desc-btn" class="secondary-btn compact-btn">Cancel</button>
                <button type="button" id="detail-save-desc-btn" class="primary-btn compact-btn">Save Description</button>
              </div>
            </div>
          `
          : `<p class="detail-description-box">${escapeHtml(issue.description)}</p>`
      }
    </div>

    ${evidenceHtml}

    ${
      attachments.length > 0
        ? `
      <div class="detail-section">
        <h3 class="detail-section-title">Uploaded Images &amp; Documents (${attachments.length})</h3>
        <div class="attachments-grid">
          ${attachmentsCardsHtml}
        </div>
      </div>
    `
        : ''
    }

    <div class="detail-section">
      <h3 class="detail-section-title">Issue Notes (${notes.length})</h3>
      ${notesListHtml}
      <div class="note-composer">
        <textarea
          id="detail-new-note-input"
          class="textarea-input"
          placeholder="Add a troubleshooting update, CDK support ticket number, or resolution note..."
        ></textarea>
        <div class="note-composer-actions">
          <span style="font-size: 0.77rem; color: var(--ink-muted);">
            Syncs automatically to Google Drive &amp; Google Sheets
          </span>
          <button type="button" id="detail-add-note-btn" class="primary-btn">
            Add Note
          </button>
        </div>
      </div>
    </div>
  `;

  // Wire detail interactive handlers
  const editDescBtn = document.getElementById('detail-edit-desc-btn');
  if (editDescBtn) {
    editDescBtn.addEventListener('click', () => {
      state.editingDescIssueId = issue.id;
      renderIssuesPage();
      document.getElementById('detail-edit-desc-input')?.focus();
    });
  }
  const cancelDescBtn = document.getElementById('detail-cancel-desc-btn');
  if (cancelDescBtn) {
    cancelDescBtn.addEventListener('click', () => {
      state.editingDescIssueId = null;
      renderIssuesPage();
    });
  }
  const saveDescBtn = document.getElementById('detail-save-desc-btn');
  const editDescInput = document.getElementById('detail-edit-desc-input');
  if (saveDescBtn && editDescInput) {
    saveDescBtn.addEventListener('click', () =>
      handleDescriptionChange(issue.id, editDescInput, saveDescBtn)
    );
    editDescInput.addEventListener('keydown', (ev) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
        ev.preventDefault();
        handleDescriptionChange(issue.id, editDescInput, saveDescBtn);
      }
    });
  }
  els.issueDetailContent
    .querySelectorAll('[data-change-platform]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        handlePlatformChange(issue.id, btn.getAttribute('data-change-platform'));
      });
    });

  els.issueDetailContent
    .querySelectorAll('[data-change-status]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        handleStatusChange(issue.id, btn.getAttribute('data-change-status'));
      });
    });

  els.issueDetailContent
    .querySelectorAll('[data-change-urgency]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.getAttribute('data-change-urgency');
        const parsed = normalizeUrgency(raw);
        // Tapping an already-active number toggles back to Unranked
        const nextVal = parsed !== null && parsed === curUrg ? null : parsed;
        handleUrgencyChange(issue.id, nextVal);
      });
    });

  const noteInput = document.getElementById('detail-new-note-input');
  const noteBtn = document.getElementById('detail-add-note-btn');
  if (noteBtn && noteInput) {
    noteBtn.addEventListener('click', () =>
      handleAddNote(issue.id, noteInput, noteBtn)
    );
    noteInput.addEventListener('keydown', (ev) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
        ev.preventDefault();
        handleAddNote(issue.id, noteInput, noteBtn);
      }
    });
  }

  const extraFileBtn = document.getElementById('detail-upload-more-btn');
  const extraFileInput = document.getElementById('detail-extra-file-input');
  if (extraFileBtn && extraFileInput) {
    extraFileBtn.addEventListener('click', () => extraFileInput.click());
    extraFileInput.addEventListener('change', () => {
      handleAdditionalFilesOnIssue(issue.id, extraFileInput.files);
    });
  }

  els.issueDetailContent
    .querySelectorAll('[data-preview-url]')
    .forEach((card) => {
      card.addEventListener('click', () => {
        const isImg = card.getAttribute('data-preview-is-img') === '1';
        const url = card.getAttribute('data-preview-url');
        const name = card.getAttribute('data-preview-name');
        const drive = card.getAttribute('data-preview-drive');
        if (isImg && url) {
          els.lightboxImg.src = url;
          els.lightboxFilename.textContent = name || '';
          els.lightboxDriveLink.href = drive || url;
          els.lightbox.classList.remove('hidden');
        } else if (drive && drive !== '#') {
          window.open(drive, '_blank', 'noopener');
        }
      });
    });

  if (resolvedApiBase === 'gis_direct') {
    const sess = readGisSession();
    if (isGisAccessTokenFresh(sess)) {
      els.issueDetailContent
        .querySelectorAll('img[data-drive-img-id]')
        .forEach(async (imgEl) => {
          const fid = imgEl.getAttribute('data-drive-img-id');
          if (!fid) return;
          try {
            let blobUrl = driveBlobUrlCache.get(fid);
            if (!blobUrl) {
              const r = await fetch(
                `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fid)}?alt=media`,
                { headers: { Authorization: `Bearer ${sess.accessToken}` } }
              );
              if (!r.ok) return;
              const blob = await r.blob();
              blobUrl = URL.createObjectURL(blob);
              driveBlobUrlCache.set(fid, blobUrl);
            }
            imgEl.src = blobUrl;
            imgEl.style.display = '';
            const badge = els.issueDetailContent.querySelector(
              `[data-drive-badge-id="${CSS.escape(fid)}"]`
            );
            if (badge) badge.remove();
            const parentCard = imgEl.closest('[data-preview-url]');
            if (parentCard) {
              parentCard.setAttribute('data-preview-url', blobUrl);
              parentCard.setAttribute('data-preview-is-img', '1');
            }
          } catch {}
        });
    }
  }
}

function formatInsightsBriefMarkdown(r) {
  if (!r) return '';
  const lines = [
    '# CDK CRM Diagnostic & Engineering Brief — Preston Automotive Group',
    `Generated: ${r.generatedAt} | Issues Analyzed: ${r.analyzedIssueCount} (${r.platformScope})`,
    '',
    '## 1. Executive Summary & Multi-Location CRM Impact',
    r.executiveSummary || '',
    r.prestonOperationalImpact ? `\nPreston Dealership Impact: ${r.prestonOperationalImpact}` : '',
    '',
    '## 2. Causal Links & Shared Root-Cause Clusters',
    ...(r.causalLinks || []).map(
      (c) =>
        `### ${c.clusterTitle} (${c.affectedPlatforms})\n- Tickets: ${(c.relatedIssueCodes || []).join(', ')}\n- Root Cause: ${c.rootCauseAnalysis}\n- Multi-Location Impact: ${c.multiLocationImpact}`
    ),
    '',
    '## 3. Fastest High-Impact Coding Changes',
    ...(r.quickestCodingChanges || []).map(
      (f) =>
        `### #${f.priorityRank}: ${f.changeTitle} [${f.speedCategory}]\n- Resolves: ${(f.resolvesIssueCodes || []).join(', ')}\n- Hypothesis: ${f.technicalHypothesis}\n- Code Change: ${f.recommendedCodeChange}`
    ),
    '',
    '## 4. Core Application UI Methodology for CDK CRM',
    ...(r.coreUiMethodology || []).map(
      (u) =>
        `### ${u.principleTitle} (${u.targetWorkflow})\n- Pain Point: ${u.currentPainPoint}\n- Recommended Methodology: ${u.recommendedMethodology}`
    ),
  ];
  return lines.join('\n');
}

function renderInsightsPage() {
  if (!els.insightsReportContainer) return;
  const scope = els.insightsPlatformScope?.value || state.insightsPlatformScope;
  const includeRes = Boolean(els.insightsIncludeResolved?.checked);
  const matching = state.issues.filter((iss) => {
    if (!includeRes && iss.status === 'Resolved') return false;
    if (scope === 'Website' && iss.platform !== 'Website') return false;
    if (scope === 'Mobile App' && iss.platform !== 'Mobile App') return false;
    return true;
  });

  if (els.insightsScopeCount) {
    els.insightsScopeCount.textContent = `${matching.length} ${matching.length === 1 ? 'issue' : 'issues'} in scope`;
  }

  const r = state.latestInsights;
  els.insightsCopyBriefBtn?.classList.toggle('hidden', !r);
  if (els.runGeminiInsightsBtn) {
    els.runGeminiInsightsBtn.querySelector('span').textContent = r
      ? 'Refresh Gemini Analysis'
      : 'Analyze Issues with Gemini';
  }

  if (!r) {
    els.insightsReportContainer.innerHTML = `
      <div class="empty-state">
        <h3>${state.issues.length === 0 ? 'Log CDK Issues to Generate Gemini Diagnostics' : `Ready to Synthesize ${matching.length} CDK CRM ${matching.length === 1 ? 'Issue' : 'Issues'}`}</h3>
        <p style="max-width: 580px; margin: 8px auto 0;">
          Google Gemini will analyze your reported CDK Website &amp; Mobile App tickets with full context of Preston Automotive Group's multi-location dealership CRM operations to uncover causal links, rank the fastest coding changes, and recommend core CRM UI methodologies.
        </p>
      </div>
    `;
    return;
  }

  const renderTicketChips = (codes = []) =>
    codes.length
      ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;">${codes
          .map(
            (code) =>
              `<button type="button" class="ticket-jump-chip" data-jump-code="${escapeHtml(code)}">${escapeHtml(code)}</button>`
          )
          .join('')}</div>`
      : '';

  els.insightsReportContainer.innerHTML = `
    <div class="field-hint" style="margin-bottom: 12px; font-weight: 600;">
      Last generated ${escapeHtml(formatDateTime(r.generatedAt))} • Analyzed ${escapeHtml(String(r.analyzedIssueCount || 0))} issues (${escapeHtml(r.platformScope || 'All Platforms')})
    </div>

    <div class="insights-section-card">
      <div class="insights-section-head">
        <h2>1. Executive Summary &amp; Preston Automotive Group CRM Impact</h2>
        <p>Cross-rooftop synthesis across Website &amp; Mobile App CRM workflows</p>
      </div>
      <p style="margin: 0; font-size: 0.94rem; color: var(--ink-strong);">${escapeHtml(r.executiveSummary || '')}</p>
      ${
        r.prestonOperationalImpact
          ? `<div class="insights-code-box" style="border-left-color: var(--brand-primary); margin-top: 12px;">
              <strong>Preston Automotive Group Dealership Impact:</strong> ${escapeHtml(r.prestonOperationalImpact)}
            </div>`
          : ''
      }
    </div>

    <div class="insights-section-card">
      <div class="insights-section-head">
        <h2>2. Causal Links &amp; Shared Root-Cause Clusters</h2>
        <p>How separate Website and Mobile App symptoms trace back to shared underlying causes</p>
      </div>
      ${(r.causalLinks || [])
        .map(
          (c) => `
          <div class="insights-item-card">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:0.95rem;color:var(--ink-strong);">${escapeHtml(c.clusterTitle)}</strong>
              <span class="platform-tag">${escapeHtml(c.affectedPlatforms)}</span>
            </div>
            ${renderTicketChips(c.relatedIssueCodes)}
            <p style="margin:6px 0 0;font-size:0.9rem;">${escapeHtml(c.rootCauseAnalysis)}</p>
            ${
              c.multiLocationImpact
                ? `<p style="margin:6px 0 0;font-size:0.82rem;color:var(--ink-muted);font-style:italic;">Store Impact: ${escapeHtml(c.multiLocationImpact)}</p>`
                : ''
            }
          </div>
        `
        )
        .join('')}
    </div>

    <div class="insights-section-card">
      <div class="insights-section-head">
        <h2>3. High-Impact Coding Changes (Fastest Path to Resolution)</h2>
        <p>Prioritized engineering hypotheses ranked by speed-to-resolution and ticket leverage</p>
      </div>
      ${(r.quickestCodingChanges || [])
        .map(
          (f) => `
          <div class="insights-item-card">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="priority-pill">Priority #${escapeHtml(String(f.priorityRank))}</span>
              <span class="status-badge" data-status="Resolved">${escapeHtml(f.speedCategory)}</span>
              <strong style="font-size:0.95rem;color:var(--ink-strong);">${escapeHtml(f.changeTitle)}</strong>
            </div>
            ${renderTicketChips(f.resolvesIssueCodes)}
            <p style="margin:6px 0 0;font-size:0.9rem;"><strong>Hypothesis:</strong> ${escapeHtml(f.technicalHypothesis)}</p>
            <div class="insights-code-box">
              <strong>Recommended Code Change:</strong> ${escapeHtml(f.recommendedCodeChange)}
            </div>
          </div>
        `
        )
        .join('')}
    </div>

    <div class="insights-section-card">
      <div class="insights-section-head">
        <h2>4. Core Application UI Methodology for a More Functional CDK CRM</h2>
        <p>Actionable UX &amp; frontend architecture methodologies for Preston Automotive Group dealership teams</p>
      </div>
      ${(r.coreUiMethodology || [])
        .map(
          (u) => `
          <div class="insights-item-card">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:0.95rem;color:var(--ink-strong);">${escapeHtml(u.principleTitle)}</strong>
              <span class="platform-tag">${escapeHtml(u.targetWorkflow)}</span>
            </div>
            ${
              u.currentPainPoint
                ? `<p style="margin:6px 0 0;font-size:0.83rem;color:var(--ink-muted);">Current Friction: ${escapeHtml(u.currentPainPoint)}</p>`
                : ''
            }
            <p style="margin:6px 0 0;font-size:0.9rem;">${escapeHtml(u.recommendedMethodology)}</p>
          </div>
        `
        )
        .join('')}
    </div>
  `;
}

async function handleRunGeminiInsights() {
  const okPerm = await ensureGeminiPermissionBeforeParse();
  if (!okPerm) return;

  const platformScope = els.insightsPlatformScope?.value || 'All Platforms';
  const includeResolved = Boolean(els.insightsIncludeResolved?.checked);

  try {
    els.runGeminiInsightsBtn.disabled = true;
    els.runGeminiInsightsBtn.querySelector('span').textContent =
      'Analyzing with Gemini…';
    setSyncIndicator('syncing', 'Synthesizing CRM insights with Gemini…');

    const res = await apiJson('/api/issues/insights', {
      method: 'POST',
      body: JSON.stringify({
        platformScope,
        includeResolved,
        geminiAccessToken: state.geminiAccessToken || '',
      }),
    });

    if (res.report) {
      state.latestInsights = res.report;
    }
    applyServerState(res);
    setSyncIndicator('ok', 'Synced • Just now');
    showToast('Gemini causal links, coding fixes & UI methodology updated!');
  } catch (err) {
    setSyncIndicator('error', 'Analysis error');
    showToast(err.message || 'Failed to generate Gemini insights.');
  } finally {
    els.runGeminiInsightsBtn.disabled = false;
    renderInsightsPage();
  }
}

function renderAll() {
  renderHeaderAndGate();
  if (state.activePage === 'issues') {
    renderIssuesPage();
  }
  if (state.activePage === 'insights') {
    renderInsightsPage();
  }
}

// ============================================================================
// Event Listeners & Automatic App-Open Sync Hooks
// ============================================================================
els.navReportTab.addEventListener('click', () => switchPage('report'));
els.navIssuesTab.addEventListener('click', () => switchPage('issues'));
els.navInsightsTab?.addEventListener('click', () => switchPage('insights'));

els.insightsPlatformScope?.addEventListener('change', () => {
  state.insightsPlatformScope = els.insightsPlatformScope.value;
  renderInsightsPage();
});
els.insightsIncludeResolved?.addEventListener('change', () => {
  state.insightsIncludeResolved = els.insightsIncludeResolved.checked;
  renderInsightsPage();
});
els.insightsGrantPermBtn?.addEventListener('click', () => {
  openGeminiPermissionModal();
});
els.runGeminiInsightsBtn?.addEventListener('click', handleRunGeminiInsights);
els.insightsCopyBriefBtn?.addEventListener('click', async () => {
  if (!state.latestInsights) return;
  try {
    await navigator.clipboard.writeText(formatInsightsBriefMarkdown(state.latestInsights));
    showToast('Copied CDK Engineering & UI Brief to clipboard!');
  } catch {
    showToast('Could not copy to clipboard.');
  }
});
els.insightsReportContainer?.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-jump-code]');
  if (!chip) return;
  const code = chip.getAttribute('data-jump-code').toUpperCase();
  const found = state.issues.find((i) => String(i.issueCode || '').toUpperCase() === code);
  if (found) {
    state.selectedIssueId = found.id;
    state.mobileDetailOpen = true;
    switchPage('issues');
  }
});

els.headerSigninBtn.addEventListener('click', () => {
  openAuthLoginModal();
});
els.gateSigninBtn?.addEventListener('click', () => {
  openAuthLoginModal();
});
els.authCredentialsForm?.addEventListener('submit', handlePasswordLoginSubmit);
els.authGoogleSsoBtn?.addEventListener('click', () => {
  handleGoogleSignIn();
});
els.authTogglePasswordBtn?.addEventListener('click', () => {
  if (!els.authPasswordInput) return;
  const isHidden = els.authPasswordInput.type === 'password';
  els.authPasswordInput.type = isHidden ? 'text' : 'password';
  els.authTogglePasswordBtn.textContent = isHidden ? 'Hide' : 'Show';
  els.authTogglePasswordBtn.setAttribute(
    'aria-label',
    isHidden ? 'Hide password' : 'Show password'
  );
});
els.authModalCloseBtn?.addEventListener('click', () => {
  closeAuthLoginModal(false);
});
els.authLoginModal?.addEventListener('click', (e) => {
  if (e.target === els.authLoginModal) {
    closeAuthLoginModal(false);
  }
});
document.addEventListener('keydown', (e) => {
  if (
    e.key === 'Escape' &&
    els.authLoginModal &&
    !els.authLoginModal.classList.contains('hidden')
  ) {
    closeAuthLoginModal(false);
  }
});
els.signoutBtn.addEventListener('click', handleSignOut);
els.manualSyncBtn.addEventListener('click', () =>
  syncOnAppOpenOrResume(true, { interactive: true })
);

els.platformRadioWebsite.addEventListener('change', () => {
  state.userChangedPlatformInDraft = true;
  updatePlatformCardSelection();
});
els.platformRadioMobile.addEventListener('change', () => {
  state.userChangedPlatformInDraft = true;
  updatePlatformCardSelection();
});

els.reportUrgencyBar?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-report-urgency]');
  if (!btn) return;
  const parsed = normalizeUrgency(btn.getAttribute('data-report-urgency'));
  state.draftUrgency = parsed !== null && parsed === state.draftUrgency ? null : parsed;
  if (state.parsedMultiDrafts.length > 0) {
    state.parsedMultiDrafts = state.parsedMultiDrafts.map((d) => ({
      ...d,
      urgency: state.draftUrgency,
    }));
    renderMultiIssuePreview();
  }
  renderReportUrgencyBar();
});

els.uploadFilesBtn.addEventListener('click', () => els.filesInput.click());
els.filesInput.addEventListener('change', () => {
  stageSelectedFiles(els.filesInput.files);
  els.filesInput.value = '';
});

els.uploadDropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  els.uploadDropzone.classList.add('dragover');
});
els.uploadDropzone.addEventListener('dragleave', () => {
  els.uploadDropzone.classList.remove('dragover');
});
els.uploadDropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  els.uploadDropzone.classList.remove('dragover');
  if (e.dataTransfer?.files?.length) {
    stageSelectedFiles(e.dataTransfer.files);
  }
});

els.stagedFilesContainer.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-remove-staged]');
  if (!btn) return;
  const id = btn.getAttribute('data-remove-staged');
  state.stagedFiles = state.stagedFiles.filter((f) => f.id !== id);
  renderStagedFiles();
});

els.reportForm.addEventListener('submit', handleReportIssueSubmit);

els.grantGeminiPermBtn?.addEventListener('click', () => {
  openGeminiPermissionModal();
});
els.geminiPermCancelBtn?.addEventListener('click', () => {
  closeGeminiPermissionModal(false);
});
els.geminiPermAllowBtn?.addEventListener('click', () => {
  grantGeminiPermissionFlow();
});
els.geminiPermModal?.addEventListener('click', (e) => {
  if (e.target === els.geminiPermModal) {
    closeGeminiPermissionModal(false);
  }
});
els.multiIssuesInput?.addEventListener('input', () => {
  if (state.parsedMultiDrafts.length > 0) {
    state.parsedMultiDrafts = [];
    renderMultiIssuePreview();
  }
});
els.previewMultiIssuesBtn?.addEventListener('click', handlePreviewMultiIssues);
els.parseCreateMultiBtn?.addEventListener('click', handleParseAndCreateMultiIssues);
els.multiIssuesPreviewList?.addEventListener('click', (e) => {
  const platBtn = e.target.closest('[data-draft-plat]');
  if (platBtn) {
    const [idxStr, plat] = platBtn.getAttribute('data-draft-plat').split(':');
    const idx = Number(idxStr);
    if (state.parsedMultiDrafts[idx]) {
      state.parsedMultiDrafts[idx].platform = plat;
      renderMultiIssuePreview();
    }
    return;
  }
  const remBtn = e.target.closest('[data-remove-draft]');
  if (remBtn) {
    const idx = Number(remBtn.getAttribute('data-remove-draft'));
    state.parsedMultiDrafts.splice(idx, 1);
    renderMultiIssuePreview();
  }
});

els.searchInput.addEventListener('input', () => {
  state.searchQuery = els.searchInput.value;
  renderIssuesPage();
});

els.platformFilterSelect.addEventListener('change', () => {
  state.platformFilter = els.platformFilterSelect.value;
  renderIssuesPage();
});

els.urgencyFilterSelect?.addEventListener('change', () => {
  state.urgencyFilter = els.urgencyFilterSelect.value;
  renderIssuesPage();
});

els.sortIssuesSelect?.addEventListener('change', () => {
  state.sortBy = els.sortIssuesSelect.value;
  renderIssuesPage();
});

els.statusFilterBar.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-filter-status]');
  if (!chip) return;
  state.statusFilter = chip.getAttribute('data-filter-status') || 'All';
  renderIssuesPage();
});

els.issuesListPane.addEventListener('click', (e) => {
  const card = e.target.closest('[data-select-issue]');
  if (!card) return;
  const nextId = card.getAttribute('data-select-issue');
  if (state.selectedIssueId !== nextId) {
    state.editingDescIssueId = null;
  }
  const wasMobileDetailOpen = state.mobileDetailOpen;
  state.selectedIssueId = nextId;
  state.mobileDetailOpen = true;
  if (
    window.innerWidth <= 900 &&
    !wasMobileDetailOpen &&
    window.history?.pushState
  ) {
    try {
      window.history.pushState({ cdkMobileDetail: true, issueId: nextId }, '');
    } catch {}
  }
  renderIssuesPage();
});

els.mobileBackBtn.addEventListener('click', () => {
  state.editingDescIssueId = null;
  state.mobileDetailOpen = false;
  if (window.history?.state?.cdkMobileDetail) {
    try {
      window.history.back();
    } catch {}
  }
  renderIssuesPage();
});

window.addEventListener('popstate', () => {
  if (state.mobileDetailOpen) {
    state.editingDescIssueId = null;
    state.mobileDetailOpen = false;
    renderIssuesPage();
  }
});

els.lightboxCloseBtn.addEventListener('click', () => {
  els.lightbox.classList.add('hidden');
  els.lightboxImg.src = '';
});
els.lightbox.addEventListener('click', (e) => {
  if (e.target === els.lightbox) {
    els.lightbox.classList.add('hidden');
    els.lightboxImg.src = '';
  }
});

// Automatic Multi-Device Sync on Every Open, Tab Focus, Page Show & Reconnect
document.addEventListener('DOMContentLoaded', () => {
  try {
    const savedLastPlat = localStorage.getItem(LAST_PLATFORM_KEY);
    if (savedLastPlat === 'Mobile App' || savedLastPlat === 'Website') {
      setReportPlatformSelection(savedLastPlat);
    }
    if (localStorage.getItem(GEMINI_GRANTED_KEY) === '1') {
      state.geminiGranted = true;
    }
    // Hydrate permanent login session immediately before network sync completes
    const savedSession = readGisSession();
    const cachedStore = readStandaloneStore();
    if (savedSession?.signedIn) {
      state.signedIn = true;
      state.user = savedSession.user;
      if (savedSession.geminiGranted) state.geminiGranted = true;
      if (isGisGeminiTokenFresh(savedSession)) {
        state.geminiAccessToken = savedSession.geminiAccessToken;
      }
    } else if (cachedStore?.signedIn && cachedStore?.user) {
      state.signedIn = true;
      state.user = cachedStore.user;
    }
    if (Array.isArray(cachedStore?.issues) && cachedStore.issues.length > 0) {
      applyServerState({
        ...cachedStore,
        signedIn: state.signedIn,
        user: state.signedIn ? state.user : null,
      });
    } else {
      renderAll();
    }
  } catch {}
  syncOnAppOpenOrResume(true);
});

window.addEventListener('storage', (e) => {
  if (e.key === GIS_SESSION_KEY) {
    const updatedSession = readGisSession();
    if (!updatedSession) {
      // Explicit manual Sign out occurred in another tab or browser storage cleared
      state.signedIn = false;
      state.user = null;
      state.geminiAccessToken = '';
      renderAll();
    } else if (updatedSession.signedIn) {
      state.signedIn = true;
      state.user = updatedSession.user;
      if (updatedSession.geminiGranted) state.geminiGranted = true;
      if (isGisGeminiTokenFresh(updatedSession)) {
        state.geminiAccessToken = updatedSession.geminiAccessToken;
      }
      renderAll();
    }
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    syncOnAppOpenOrResume(false);
  }
});

window.addEventListener('focus', () => {
  syncOnAppOpenOrResume(false);
});

window.addEventListener('pageshow', () => {
  syncOnAppOpenOrResume(false);
});

window.addEventListener('online', () => {
  syncOnAppOpenOrResume(true);
});

setInterval(() => {
  if (
    !state.syncing &&
    !state.editingDescIssueId &&
    document.visibilityState === 'visible'
  ) {
    syncOnAppOpenOrResume(false);
  }
}, 25000);
