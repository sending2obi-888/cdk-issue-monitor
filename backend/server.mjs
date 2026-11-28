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
  listAllIssues,
  updateIssuePlatformLocal,
  updateIssueStatusLocal,
} from './db.mjs';
import {
  getAttachmentBufferFromDrive,
  getAuthAndSyncStatus,
  isSessionSignedIn,
  signInWithGoogleZeroKey,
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

  return issues.filter((issue) => {
    if (platform && platform !== 'all' && issue.platform.toLowerCase() !== platform) {
      return false;
    }
    if (status && status !== 'all' && issue.status.toLowerCase() !== status) {
      return false;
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

    // 1. Health & Auth Status
    if (req.method === 'GET' && pathname === '/api/auth/status') {
      const status = await getAuthAndSyncStatus();
      sendJson(res, 200, {
        ok: true,
        app: 'cdk-issue-monitor',
        ...status,
        issues: status.signedIn ? listAllIssues() : [],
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
      });
      return;
    }

    // 3. Sign Out
    if (req.method === 'POST' && pathname === '/api/auth/signout') {
      signOutSession();
      sendJson(res, 200, { ok: true, signedIn: false });
      return;
    }

    // 4. Automatic App-Open / Multi-Device Sync
    if (req.method === 'POST' && pathname === '/api/sync') {
      if (!isSessionSignedIn() && !bearer) {
        const status = await getAuthAndSyncStatus();
        sendJson(res, 200, {
          ok: false,
          signedIn: false,
          reason: 'Sign in with Google to sync your Drive database.',
          ...status,
          issues: [],
        });
        return;
      }

      const syncRes = await syncAllWithGoogleDrive({ bearerToken: bearer });
      const status = await getAuthAndSyncStatus();
      sendJson(res, 200, {
        ...syncRes,
        ...status,
        issues: listAllIssues(),
      });
      return;
    }

    // 5. List / Search Issues
    if (req.method === 'GET' && pathname === '/api/issues') {
      const status = await getAuthAndSyncStatus();
      const all = status.signedIn || bearer ? listAllIssues() : [];
      const filtered = filterIssues(all, urlObj);
      sendJson(res, 200, {
        ok: true,
        ...status,
        totalCount: all.length,
        issues: filtered,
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

    // 8. Issue-specific routes: Platform update, Status update, Note addition, Attachment addition, Delete
    const issueRouteMatch = pathname.match(
      /^\/api\/issues\/([a-zA-Z0-9_-]+)(?:\/(status|platform|notes|attachments))?$/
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
});
