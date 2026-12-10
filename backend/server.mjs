import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addIssueAttachmentsLocal,
  addIssueNoteLocal,
  createIssueLocal,
  deleteIssueLocal,
  getIssueById,
  getLatestInsightsLocal,
  listAllIssues,
  normalizeUrgency,
  setLatestInsightsLocal,
  updateIssueDescriptionLocal,
  updateIssuePlatformLocal,
  updateIssueStatusLocal,
  updateIssueUrgencyLocal,
} from './db.mjs';
import {
  getAttachmentBufferFromDrive,
  getAuthAndSyncStatus,
  isSessionSignedIn,
  signInWithGoogleZeroKey,
  signInWithPasswordCredentials,
  signOutSession,
  syncAllWithGoogleDrive,
  uploadAttachmentToGoogleDrive,
} from './google_drive_sheets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_APP_DIR = path.resolve(__dirname, '../web_app');
const FLUTTER_WEB_DIR = path.resolve(__dirname, '../flutter_app/build/web');
const PORT = Number(process.env.PORT || 8080);

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader(
    'Access-Control-Allow-Methods',
    'GET, POST, PATCH, PUT, DELETE, OPTIONS'
  );
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Device-Id'
  );
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res);
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function extractBearer(req) {
  const raw = String(req.headers.authorization || '').trim();
  if (raw.toLowerCase().startsWith('bearer ')) {
    return raw.slice(7).trim();
  }
  return '';
}

function readJsonBody(req, maxBytes = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload exceeds maximum size limit (40 MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        if (!raw.trim()) {
          resolve({});
          return;
        }
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });
    req.on('error', reject);
  });
}

function filterIssues(issues, urlObj) {
  const q = String(urlObj.searchParams.get('q') || '').trim().toLowerCase();
  const platform = String(urlObj.searchParams.get('platform') || '').trim().toLowerCase();
  const status = String(urlObj.searchParams.get('status') || '').trim().toLowerCase();
  const urgencyParam = String(urlObj.searchParams.get('urgency') || '').trim().toLowerCase();
  const sortParam = String(urlObj.searchParams.get('sort') || '').trim().toLowerCase();

  const filtered = issues.filter((issue) => {
    if (platform && platform !== 'all' && issue.platform.toLowerCase() !== platform) {
      return false;
    }
    if (status && status !== 'all' && issue.status.toLowerCase() !== status) {
      return false;
    }
    if (urgencyParam && urgencyParam !== 'all') {
      if (urgencyParam === 'unranked') {
        if (issue.urgency !== null && issue.urgency !== undefined) return false;
      } else if (urgencyParam === 'high') {
        if (Number(issue.urgency || 0) < 4) return false;
      } else {
        const uNum = normalizeUrgency(urgencyParam);
        if (uNum !== null && issue.urgency !== uNum) return false;
      }
    }
    if (q) {
      const notesText = (issue.notes || [])
        .map((n) => `${n.text} ${n.authorName} ${n.authorEmail}`)
        .join(' ');
      const attText = (issue.attachments || []).map((a) => a.name).join(' ');
      const haystack = [
        issue.issueCode,
        issue.platform,
        issue.status,
        issue.urgency ? `urgency ${issue.urgency}` : 'unranked',
        issue.description,
        issue.evidenceLink,
        issue.createdByEmail,
        issue.createdByName,
        notesText,
        attText,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  if (sortParam === 'urgency_desc') {
    filtered.sort((a, b) => {
      const ua = a.urgency ?? -1;
      const ub = b.urgency ?? -1;
      if (ub !== ua) return ub - ua;
      return Number(b.issueNumber || 0) - Number(a.issueNumber || 0);
    });
  } else if (sortParam === 'urgency_asc') {
    filtered.sort((a, b) => {
      const ua = a.urgency ?? 99;
      const ub = b.urgency ?? 99;
      if (ua !== ub) return ua - ub;
      return Number(b.issueNumber || 0) - Number(a.issueNumber || 0);
    });
  }

  return filtered;
}

function serveStaticDirectory(res, baseDir, subPath) {
  let cleanSub = decodeURIComponent(subPath.split('?')[0]);
  if (cleanSub === '' || cleanSub === '/') cleanSub = '/index.html';
  const resolved = path.resolve(baseDir, `.${cleanSub}`);
  if (!resolved.startsWith(baseDir)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  let target = resolved;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    const indexFallback = path.join(baseDir, 'index.html');
    if (fs.existsSync(indexFallback)) {
      target = indexFallback;
    } else {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
  }

  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_MAP[ext] || 'application/octet-stream';
  setCorsHeaders(res);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  });
  fs.createReadStream(target).pipe(res);
}

async function uploadInlineFiles(files = [], bearerToken = '') {
  const uploaded = [];
  if (!Array.isArray(files)) return uploaded;
  for (const f of files) {
    if (!f || !f.base64) continue;
    const cleanBase64 = String(f.base64).includes(',')
      ? String(f.base64).split(',').pop()
      : String(f.base64);
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (!buffer.length) continue;
    const att = await uploadAttachmentToGoogleDrive({
      fileName: f.name || 'attachment',
      mimeType: f.mimeType || 'application/octet-stream',
      buffer,
      bearerToken,
    });
    uploaded.push(att);
  }
  return uploaded;
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;
    const bearer = extractBearer(req);

    // 1. Health & Auth Status (always includes past tickets & insights even when signed out)
    if (req.method === 'GET' && pathname === '/api/auth/status') {
      const status = await getAuthAndSyncStatus();
      sendJson(res, 200, {
        ok: true,
        app: 'cdk-issue-monitor',
        ...status,
        issues: listAllIssues(),
        latestInsights: getLatestInsightsLocal(),
      });
      return;
    }

    // 2. Zero-Key Google Single Sign-On + Auto Spreadsheet Creation in User's Drive
    if (req.method === 'POST' && pathname === '/api/auth/google-sso') {
      const body = await readJsonBody(req);
      const loginRes = await signInWithGoogleZeroKey({
        bearerToken: bearer || body.bearerToken || '',
        emailHint: body.emailHint || '',
        nameHint: body.nameHint || '',
      });
      const status = await getAuthAndSyncStatus();
      sendJson(res, 200, {
        ok: true,
        ...loginRes,
        ...status,
        issues: listAllIssues(),
        latestInsights: getLatestInsightsLocal(),
      });
      return;
    }

    // 2b. Username & Password Login (e.g. Admin credentials)
    if (req.method === 'POST' && pathname === '/api/auth/password-login') {
      const body = await readJsonBody(req);
      try {
        const loginRes = await signInWithPasswordCredentials({
          username: body.username || '',
          password: body.password || '',
        });
        const status = await getAuthAndSyncStatus();
        sendJson(res, 200, {
          ok: true,
          ...loginRes,
          ...status,
          issues: listAllIssues(),
          latestInsights: getLatestInsightsLocal(),
        });
      } catch (authErr) {
        sendJson(res, authErr.statusCode || 401, {
          ok: false,
          error: authErr.message || 'Invalid username or password.',
        });
      }
      return;
    }

    // 3. Sign Out (retains read-only visibility of past tickets)
    if (req.method === 'POST' && pathname === '/api/auth/signout') {
      signOutSession();
      const status = await getAuthAndSyncStatus();
      sendJson(res, 200, {
        ok: true,
        signedIn: false,
        ...status,
        issues: listAllIssues(),
        latestInsights: getLatestInsightsLocal(),
      });
      return;
    }

    // 4. Automatic App-Open / Multi-Device Sync (syncs read-only feed even when signed out)
    if (req.method === 'POST' && pathname === '/api/sync') {
      const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
      const status = await getAuthAndSyncStatus();
      sendJson(res, 200, {
        ...syncRes,
        ok: true,
        ...status,
        issues: listAllIssues(),
        latestInsights: getLatestInsightsLocal(),
      });
      return;
    }

    // 5. List / Search Issues
    if (req.method === 'GET' && pathname === '/api/issues') {
      const status = await getAuthAndSyncStatus();
      const all = listAllIssues();
      const filtered = filterIssues(all, urlObj);
      sendJson(res, 200, {
        ok: true,
        ...status,
        totalCount: all.length,
        issues: filtered,
        latestInsights: getLatestInsightsLocal(),
      });
      return;
    }

    // 6. Upload Images or Documents directly to User's Google Drive
    if (req.method === 'POST' && pathname === '/api/uploads') {
      const body = await readJsonBody(req);
      const uploaded = await uploadInlineFiles(body.files || [], bearer);
      sendJson(res, 200, { ok: true, attachments: uploaded });
      return;
    }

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

  // Split inline numbered sequences like "1. First issue 2. Second issue" or newline items
  const inlineNormalized = cleaned.replace(
    /\s+(?=(?:(?:issue|ticket|item|bug)\s*#?\s*\d+\s*[:.)\-–—]|#\d+\s*[:.)\-–—]|\(\d+\)\s+|\[\d+\]\s+|\d+\s*[.):]\s+))/gi,
    '\n'
  );

  let segments = inlineNormalized
    .split(/\r?\n+/)
    .map((line) => scrubSequentialNumberPrefix(line))
    .filter(Boolean);

  if (segments.length === 1) {
    // Also split multi-issue prose separated by "; " or transitional connectors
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

let cachedWorkingGeminiModelServer = '';
const PREFERRED_GEMINI_MODELS_SERVER = [
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
];

async function resolveGeminiModelsServer(bearerToken) {
  const ordered = [];
  const addUnique = (m) => {
    const clean = String(m || '')
      .trim()
      .replace(/^models\//, '');
    if (clean && !ordered.includes(clean)) ordered.push(clean);
  };
  if (cachedWorkingGeminiModelServer) addUnique(cachedWorkingGeminiModelServer);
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
        .filter(
          (id) =>
            id.startsWith('gemini-') &&
            !/(embedding|tts|image|imagen|veo|live|audio|aqa|robotics|computer-use|omni)/i.test(
              id
            )
        );
      for (const pref of PREFERRED_GEMINI_MODELS_SERVER) {
        if (available.includes(pref)) addUnique(pref);
      }
      for (const rem of available) addUnique(rem);
    }
  } catch {}
  for (const pref of PREFERRED_GEMINI_MODELS_SERVER) addUnique(pref);
  return ordered;
}

function extractGeminiJsonServer(data) {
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

async function invokeGeminiJsonServer({
  systemPrompt,
  userPrompt,
  responseSchema,
  bearerToken,
}) {
  const models = await resolveGeminiModelsServer(bearerToken);
  let lastErr = '';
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
      if (retry.ok) res = retry;
    }
    if (res.status === 404 || res.status === 400) {
      if (cachedWorkingGeminiModelServer === model) {
        cachedWorkingGeminiModelServer = '';
      }
      continue;
    }
    if (res.ok) {
      cachedWorkingGeminiModelServer = model;
      const data = await res.json();
      return extractGeminiJsonServer(data);
    }
    const errJson = await res.json().catch(() => ({}));
    lastErr = errJson?.error?.message || `Gemini HTTP ${res.status}`;
    throw new Error(lastErr);
  }
  throw new Error(lastErr || 'Unable to reach Google Gemini.');
}

async function parseIssuesWithGeminiBearer(rawText, defaultPlatform, bearerToken) {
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

  const parsed = await invokeGeminiJsonServer({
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

    // 7a. Parse Multi-Issue Input via Google Gemini (using user's Gmail OAuth Bearer token)
    if (req.method === 'POST' && pathname === '/api/issues/parse-multi') {
      const body = await readJsonBody(req);
      const rawText = String(body.rawText || '').trim();
      if (!rawText) {
        sendJson(res, 400, { ok: false, error: 'Please describe one or more issues to parse.' });
        return;
      }
      const geminiBearer = String(body.geminiAccessToken || bearer || '').trim();
      const tickets = await parseIssuesWithGeminiBearer(
        rawText,
        body.defaultPlatform || 'Website',
        geminiBearer
      );
      sendJson(res, 200, { ok: true, tickets });
      return;
    }

    // 7b. Create Multiple Parsed Tickets Atomically + Sync Drive & Sheet
    if (req.method === 'POST' && pathname === '/api/issues/batch') {
      const body = await readJsonBody(req);
      const rawTickets = Array.isArray(body.tickets) ? body.tickets : [];
      if (!rawTickets.length) {
        sendJson(res, 400, { ok: false, error: 'No parsed tickets provided.' });
        return;
      }
      const statusInfo = await getAuthAndSyncStatus();
      const inlineUploaded = await uploadInlineFiles(body.files || [], bearer);
      const createdIssues = [];

      for (const item of rawTickets) {
        const cleanDesc = scrubSequentialNumberPrefix(item.description || '');
        if (!cleanDesc) continue;
        const created = createIssueLocal({
          platform: item.platform === 'Mobile App' ? 'Mobile App' : 'Website',
          description: cleanDesc,
          evidenceLink: item.evidenceLink || body.evidenceLink || '',
          urgency: item.urgency !== undefined ? item.urgency : body.urgency,
          attachments: inlineUploaded,
          initialNote: '',
          userEmail: statusInfo.user?.email || body.userEmail || '',
          userName: statusInfo.user?.displayName || body.userName || '',
        });
        createdIssues.push(getIssueById(created.id));
      }

      const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
      const updatedStatus = await getAuthAndSyncStatus();

      sendJson(res, 201, {
        ok: true,
        createdIssues,
        issue: createdIssues[createdIssues.length - 1] || null,
        issues: listAllIssues(),
        sync: syncRes,
        ...updatedStatus,
      });
      return;
    }

function buildPrestonFallbackInsights(scopedIssues = [], platformScope = 'All Platforms') {
  const webCodes = scopedIssues.filter((i) => i.platform === 'Website').map((i) => i.issueCode);
  const mobCodes = scopedIssues.filter((i) => i.platform === 'Mobile App').map((i) => i.issueCode);
  const allCodes = scopedIssues.map((i) => i.issueCode);

  const authCodes = scopedIssues
    .filter((i) => /\b(login|auth|token|session|mfa|push|sign-in|loop|401|403)\b/i.test(`${i.description} ${(i.notes || []).map((n) => n.text).join(' ')}`))
    .map((i) => i.issueCode);
  const perfCodes = scopedIssues
    .filter((i) => /\b(freeze|slow|timeout|hang|stall|latency|500|502|504|404|export|pdf|print|lookup)\b/i.test(`${i.description} ${(i.notes || []).map((n) => n.text).join(' ')}`))
    .map((i) => i.issueCode);
  const syncCodes = scopedIssues
    .filter((i) => !authCodes.includes(i.issueCode) && !perfCodes.includes(i.issueCode))
    .map((i) => i.issueCode);

  const causalLinks = [];
  if (authCodes.length) {
    causalLinks.push({
      clusterTitle: 'Multi-Rooftop Session & OAuth/MFA Token Contention',
      relatedIssueCodes: authCodes,
      affectedPlatforms: mobCodes.some((c) => authCodes.includes(c)) && webCodes.some((c) => authCodes.includes(c))
        ? 'Website & Mobile App'
        : mobCodes.some((c) => authCodes.includes(c)) ? 'Mobile App' : 'Website',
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

async function generateGeminiInsightsWithBearer(scopedIssues, platformScope, bearerToken) {
  if (!bearerToken) {
    return buildPrestonFallbackInsights(scopedIssues, platformScope);
  }

  const systemPrompt = `You are a Principal Automotive CRM Systems Architect, Staff Full-Stack Debugger, and Enterprise UX Director advising CDK engineering leadership.
CRITICAL DOMAIN CONTEXT:
- CDK is an enterprise automotive CRM application actively used across MULTIPLE dealership locations (rooftops) in the Preston Automotive Group of Dealerships.
- Dealership staff across Preston Automotive Group rooftops (Sales Consultants on the lot using the Mobile App, BDC Agents handling multi-store leads on the Website, and Sales Managers switching store contexts) rely on seamless Website & Mobile App sync.
Analyze the reported CDK CRM issues and return valid JSON with keys:
1. executiveSummary & prestonOperationalImpact
2. causalLinks (grouping exact Issue IDs and uncovering shared root causes across Website & Mobile App)
3. quickestCodingChanges (ranked hypotheses on coding changes that will most quickly solve the CDK app issues)
4. coreUiMethodology (core UI/UX methodologies developers should implement for a more functional multi-location CDK CRM app).`;

  const serialized = scopedIssues
    .map((iss) => {
      const notes = (iss.notes || []).map((n) => `${n.authorName || n.authorEmail}: ${n.text}`).join(' | ') || 'None';
      const urgLabel = iss.urgency ? `${iss.urgency}/5` : 'Unranked';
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

  const parsed = await invokeGeminiJsonServer({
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

    // 7c. Page 3: Generate Gemini Causal Links, Fastest Coding Fixes & Core UI Methodology
    if (req.method === 'POST' && pathname === '/api/issues/insights') {
      const body = await readJsonBody(req);
      const platformScope = String(body.platformScope || 'All Platforms');
      const includeResolved = Boolean(body.includeResolved);
      const all = listAllIssues();
      const scoped = all.filter((iss) => {
        if (!includeResolved && iss.status === 'Resolved') return false;
        if (platformScope === 'Website' && iss.platform !== 'Website') return false;
        if (platformScope === 'Mobile App' && iss.platform !== 'Mobile App') return false;
        return true;
      });
      if (!scoped.length) {
        sendJson(res, 400, {
          ok: false,
          error: `No matching CDK issues found for ${platformScope}. Log an issue first or broaden your filter.`,
        });
        return;
      }
      const geminiBearer = String(body.geminiAccessToken || bearer || '').trim();
      const report = await generateGeminiInsightsWithBearer(scoped, platformScope, geminiBearer);
      setLatestInsightsLocal(report);
      if (isSessionSignedIn() || bearer) {
        await syncAllWithGoogleDrive({ bearerToken: bearer }).catch(() => {});
      }
      sendJson(res, 200, { ok: true, report, latestInsights: report });
      return;
    }

    // 7. Create New Issue + Upload Files + Sync Drive DB & Google Spreadsheet
    if (req.method === 'POST' && pathname === '/api/issues') {
      const body = await readJsonBody(req);
      const description = String(body.description || '').trim();
      if (!description) {
        sendJson(res, 400, { ok: false, error: 'Please enter a description of the issue.' });
        return;
      }

      const statusInfo = await getAuthAndSyncStatus();
      const inlineUploaded = await uploadInlineFiles(body.files || [], bearer);
      const combinedAttachments = [
        ...(Array.isArray(body.attachments) ? body.attachments : []),
        ...inlineUploaded,
      ];

      const created = createIssueLocal({
        platform: body.platform || 'Website',
        description,
        evidenceLink: body.evidenceLink || '',
        urgency: body.urgency,
        attachments: combinedAttachments,
        initialNote: body.initialNote || '',
        userEmail: statusInfo.user?.email || body.userEmail || '',
        userName: statusInfo.user?.displayName || body.userName || '',
      });

      const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
      const updatedStatus = await getAuthAndSyncStatus();

      sendJson(res, 201, {
        ok: true,
        issue: getIssueById(created.id),
        issues: listAllIssues(),
        sync: syncRes,
        ...updatedStatus,
      });
      return;
    }

    // 8. Issue-specific routes: Description update, Platform update, Status update, Urgency update, Note addition, Attachment addition, Delete
    const issueRouteMatch = pathname.match(
      /^\/api\/issues\/([a-zA-Z0-9_-]+)(?:\/(status|urgency|platform|description|notes|attachments))?$/
    );
    if (issueRouteMatch) {
      const issueId = issueRouteMatch[1];
      const subAction = issueRouteMatch[2] || '';

      if (req.method === 'GET' && !subAction) {
        const issue = getIssueById(issueId);
        if (!issue) {
          sendJson(res, 404, { ok: false, error: 'Issue not found.' });
          return;
        }
        sendJson(res, 200, { ok: true, issue });
        return;
      }

      if ((req.method === 'PATCH' || req.method === 'POST') && subAction === 'description') {
        const body = await readJsonBody(req);
        const cleanDesc = String(body.description || '').trim();
        if (!cleanDesc) {
          sendJson(res, 400, { ok: false, error: 'Issue description cannot be empty.' });
          return;
        }
        const updated = updateIssueDescriptionLocal(issueId, cleanDesc);
        if (!updated) {
          sendJson(res, 404, { ok: false, error: 'Issue not found.' });
          return;
        }
        const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
        const status = await getAuthAndSyncStatus();
        sendJson(res, 200, {
          ok: true,
          issue: getIssueById(issueId),
          issues: listAllIssues(),
          sync: syncRes,
          ...status,
        });
        return;
      }

      if ((req.method === 'PATCH' || req.method === 'POST') && subAction === 'platform') {
        const body = await readJsonBody(req);
        const updated = updateIssuePlatformLocal(issueId, body.platform);
        if (!updated) {
          sendJson(res, 404, { ok: false, error: 'Issue not found.' });
          return;
        }
        const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
        const status = await getAuthAndSyncStatus();
        sendJson(res, 200, {
          ok: true,
          issue: getIssueById(issueId),
          issues: listAllIssues(),
          sync: syncRes,
          ...status,
        });
        return;
      }

      if ((req.method === 'PATCH' || req.method === 'POST') && subAction === 'status') {
        const body = await readJsonBody(req);
        const updated = updateIssueStatusLocal(issueId, body.status);
        if (!updated) {
          sendJson(res, 404, { ok: false, error: 'Issue not found.' });
          return;
        }
        const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
        const status = await getAuthAndSyncStatus();
        sendJson(res, 200, {
          ok: true,
          issue: getIssueById(issueId),
          issues: listAllIssues(),
          sync: syncRes,
          ...status,
        });
        return;
      }

      if ((req.method === 'PATCH' || req.method === 'POST') && subAction === 'urgency') {
        const body = await readJsonBody(req);
        const updated = updateIssueUrgencyLocal(issueId, body.urgency);
        if (!updated) {
          sendJson(res, 404, { ok: false, error: 'Issue not found.' });
          return;
        }
        const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
        const status = await getAuthAndSyncStatus();
        sendJson(res, 200, {
          ok: true,
          issue: getIssueById(issueId),
          issues: listAllIssues(),
          sync: syncRes,
          ...status,
        });
        return;
      }

      if (req.method === 'POST' && subAction === 'notes') {
        const body = await readJsonBody(req);
        const noteText = String(body.text || '').trim();
        if (!noteText) {
          sendJson(res, 400, { ok: false, error: 'Note text cannot be empty.' });
          return;
        }
        const statusInfo = await getAuthAndSyncStatus();
        const updated = addIssueNoteLocal(issueId, {
          text: noteText,
          authorEmail: statusInfo.user?.email || body.authorEmail || '',
          authorName: statusInfo.user?.displayName || body.authorName || '',
        });
        if (!updated) {
          sendJson(res, 404, { ok: false, error: 'Issue not found.' });
          return;
        }
        const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
        const status = await getAuthAndSyncStatus();
        sendJson(res, 200, {
          ok: true,
          issue: getIssueById(issueId),
          issues: listAllIssues(),
          sync: syncRes,
          ...status,
        });
        return;
      }

      if (req.method === 'POST' && subAction === 'attachments') {
        const body = await readJsonBody(req);
        const uploaded = await uploadInlineFiles(body.files || [], bearer);
        const updated = addIssueAttachmentsLocal(issueId, uploaded);
        if (!updated) {
          sendJson(res, 404, { ok: false, error: 'Issue not found.' });
          return;
        }
        const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
        const status = await getAuthAndSyncStatus();
        sendJson(res, 200, {
          ok: true,
          issue: getIssueById(issueId),
          issues: listAllIssues(),
          sync: syncRes,
          ...status,
        });
        return;
      }

      if (req.method === 'DELETE' && !subAction) {
        deleteIssueLocal(issueId);
        const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
        const status = await getAuthAndSyncStatus();
        sendJson(res, 200, {
          ok: true,
          issues: listAllIssues(),
          sync: syncRes,
          ...status,
        });
        return;
      }
    }

    // 9. Serve Uploaded Images & Documents from Google Drive
    const attMatch = pathname.match(/^\/api\/attachments\/([a-zA-Z0-9_-]+)$/);
    if (req.method === 'GET' && attMatch) {
      const fileData = await getAttachmentBufferFromDrive(attMatch[1], bearer);
      if (!fileData) {
        sendJson(res, 404, { ok: false, error: 'Attachment not found in Google Drive.' });
        return;
      }
      setCorsHeaders(res);
      res.writeHead(200, {
        'Content-Type': fileData.mimeType,
        'Content-Length': fileData.buffer.length,
        'Content-Disposition': `inline; filename="${encodeURIComponent(fileData.name)}"`,
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(fileData.buffer);
      return;
    }

    // 10. Optional Flutter Web preview route under /flutter/*
    if (pathname === '/flutter' || pathname.startsWith('/flutter/')) {
      if (fs.existsSync(FLUTTER_WEB_DIR)) {
        const sub = pathname.slice('/flutter'.length) || '/';
        serveStaticDirectory(res, FLUTTER_WEB_DIR, sub);
        return;
      }
    }

    // 11. Serve Responsive Web App
    serveStaticDirectory(res, WEB_APP_DIR, pathname);
  } catch (err) {
    console.error('[CDK Issue Monitor Server Error]', err);
    sendJson(res, 500, {
      ok: false,
      error: err.message || 'Internal server error.',
    });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(
    `[CDK Issue Monitor] Server running at http://localhost:${PORT} (Google Drive + Sheets Sync Ready)`
  );
  syncAllWithGoogleDrive().catch((err) => {
    console.warn('[Initial Drive Sync]', err?.message || err);
  });
  setInterval(() => {
    syncAllWithGoogleDrive().catch(() => {});
  }, 20000);
});
