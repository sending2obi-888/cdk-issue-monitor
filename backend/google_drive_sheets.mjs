import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  UPLOADS_CACHE_DIR,
  exportDatabaseSnapshot,
  getSetting,
  listAllIssues,
  mergeRemoteSnapshotIntoLocal,
  setSetting,
} from './db.mjs';

const execFileAsync = promisify(execFile);

export const DRIVE_ROOT_FOLDER_NAME = 'CDK Issue Monitor';
export const DRIVE_ATTACHMENTS_FOLDER_NAME = 'Attachments';
export const DRIVE_DB_FILENAME = 'cdk_issue_monitor_db.json';
export const SPREADSHEET_TITLE = 'CDK Website & Mobile App Issue Tracker';
export const SHEET_TAB_NAME = 'Issues';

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

const URGENCY_SHEET_LABELS = {
  1: '1 - Not Urgent',
  2: '2 - Low',
  3: '3 - Moderate',
  4: '4 - High',
  5: '5 - Urgent',
};

function formatUrgencyForSheet(urgency) {
  const n = Number(urgency);
  return URGENCY_SHEET_LABELS[n] || '';
}

let cachedAccount = null;
let lastSyncedAt = getSetting('last_synced_at', '') || null;
let lastSyncError = null;
let syncInFlight = null;
let pendingResync = false;
let spreadsheetFormattedOnce = new Set();

function parseJsonSafe(raw, fallback = null) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function extractDriveIdFromOutput(stdout = '') {
  const parsed = parseJsonSafe(stdout);
  if (parsed && typeof parsed === 'object') {
    if (parsed.id) return String(parsed.id);
    if (parsed.spreadsheetId) return String(parsed.spreadsheetId);
    if (parsed.file?.id) return String(parsed.file.id);
  }
  const urlMatch = String(stdout).match(/\/(?:d|folders)\/([a-zA-Z0-9_-]{15,})/);
  if (urlMatch) return urlMatch[1];
  const idLineMatch = String(stdout).match(/(?:ID|Id|id)\s*[:=]\s*([a-zA-Z0-9_-]{15,})/);
  if (idLineMatch) return idLineMatch[1];
  return '';
}

function formatTimestampReadable(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}

function formatIssueNotesForSheet(notes = []) {
  if (!Array.isArray(notes) || notes.length === 0) return 'No notes yet';
  return notes
    .map((n) => {
      const stamp = formatTimestampReadable(n.createdAt);
      const who = n.authorName || n.authorEmail || 'User';
      return `[${stamp} - ${who}] ${String(n.text || '').trim()}`;
    })
    .join('\n');
}

function formatAttachmentsForSheet(attachments = []) {
  if (!Array.isArray(attachments) || attachments.length === 0) return 'None';
  return attachments
    .map((a) => {
      const link =
        a.webViewLink ||
        (a.driveFileId ? `https://drive.google.com/file/d/${a.driveFileId}/view` : '');
      return link ? `${a.name} (${link})` : a.name;
    })
    .join('\n');
}

export function buildSpreadsheetRows(issues = []) {
  const sorted = [...issues].sort(
    (a, b) => Number(b.issueNumber || 0) - Number(a.issueNumber || 0)
  );
  const rows = [SHEET_HEADERS];
  for (const issue of sorted) {
    const notes = Array.isArray(issue.notes) ? issue.notes : [];
    const latestNote =
      notes.length > 0 ? String(notes[notes.length - 1].text || '').trim() : '';
    const reporter =
      issue.createdByName &&
      issue.createdByEmail &&
      issue.createdByName !== issue.createdByEmail
        ? `${issue.createdByName} <${issue.createdByEmail}>`
        : issue.createdByEmail || issue.createdByName || 'Signed-in User';

    rows.push([
      String(issue.issueCode || ''),
      String(issue.platform || 'Website'),
      String(issue.status || 'Open'),
      String(issue.description || ''),
      formatIssueNotesForSheet(notes),
      latestNote,
      String(issue.evidenceLink || ''),
      formatAttachmentsForSheet(issue.attachments || []),
      reporter,
      formatTimestampReadable(issue.createdAt),
      formatTimestampReadable(issue.updatedAt),
      formatUrgencyForSheet(issue.urgency),
    ]);
  }
  return rows;
}

// ============================================================================
// Connected Workspace Google CLI Helpers (Zero API / OAuth Keys Required)
// ============================================================================

export async function detectConnectedGoogleAccount() {
  try {
    const { stdout, stderr } = await execFileAsync('gdrive', ['auth', 'status'], {
      timeout: 8000,
    });
    const combined = `${stdout || ''}\n${stderr || ''}`;
    if (!/Authentication Status:\s*Logged in/i.test(combined)) {
      return { available: false, email: '', displayName: '', photoUrl: '' };
    }

    if (!cachedAccount) {
      try {
        const { stdout: recentOut } = await execFileAsync(
          'gdrive',
          ['readonly', 'recent', '--max', '5', '--json'],
          { timeout: 10000 }
        );
        const parsed = parseJsonSafe(recentOut, []);
        const files = Array.isArray(parsed) ? parsed : parsed?.files || [];
        for (const f of files) {
          if (!f?.id) continue;
          const { stdout: infoOut } = await execFileAsync(
            'gdrive',
            ['readonly', 'info', String(f.id), '--json'],
            { timeout: 8000 }
          );
          const info = parseJsonSafe(infoOut, {});
          const meOwner = Array.isArray(info?.owners)
            ? info.owners.find((o) => o?.me) || info.owners[0]
            : null;
          if (meOwner?.emailAddress) {
            cachedAccount = {
              email: meOwner.emailAddress,
              displayName: meOwner.displayName || meOwner.emailAddress,
              photoUrl: meOwner.photoLink || '',
            };
            break;
          }
        }
      } catch {
        // Fallback if Drive is completely empty
      }
    }

    return {
      available: true,
      email: cachedAccount?.email || getSetting('signed_in_email') || 'Connected Gmail Account',
      displayName:
        cachedAccount?.displayName ||
        getSetting('signed_in_name') ||
        'Google Account',
      photoUrl: cachedAccount?.photoUrl || getSetting('signed_in_photo') || '',
    };
  } catch {
    return { available: false, email: '', displayName: '', photoUrl: '' };
  }
}

async function verifyDriveItemAliveCli(fileId) {
  if (!fileId) return null;
  try {
    const { stdout } = await execFileAsync(
      'gdrive',
      ['readonly', 'info', fileId, '--json'],
      { timeout: 10000 }
    );
    const info = parseJsonSafe(stdout, null);
    if (!info || info.trashed) return null;
    if (!cachedAccount && Array.isArray(info.owners)) {
      const meOwner = info.owners.find((o) => o?.me) || info.owners[0];
      if (meOwner?.emailAddress) {
        cachedAccount = {
          email: meOwner.emailAddress,
          displayName: meOwner.displayName || meOwner.emailAddress,
          photoUrl: meOwner.photoLink || '',
        };
      }
    }
    return info;
  } catch {
    return null;
  }
}

async function searchDriveAllExactCli({ name, mimeType = '', parentId = '' }) {
  const args = ['readonly', 'search', '--name-contains', name, '--json'];
  if (parentId) {
    args.push('--parent-id', parentId);
  }
  const { stdout } = await execFileAsync('gdrive', args, { timeout: 15000 });
  const parsed = parseJsonSafe(stdout, []);
  const list = Array.isArray(parsed) ? parsed : parsed?.files || [];
  return list
    .filter((f) => {
      if (!f || f.trashed || f.name !== name) return false;
      if (mimeType && f.mimeType && f.mimeType !== mimeType) return false;
      return true;
    })
    .sort((a, b) =>
      String(b.modifiedTime || '').localeCompare(String(a.modifiedTime || ''))
    );
}

async function searchDriveExactCli({ name, mimeType = '', parentId = '' }) {
  const matches = await searchDriveAllExactCli({ name, mimeType, parentId });
  return matches[0] || null;
}

async function ensureFoldersCli() {
  // Always check if an active cdk_issue_monitor_db.json already exists (e.g. from Android app)
  let preferredRootId = '';
  const dbMatches = await searchDriveAllExactCli({ name: DRIVE_DB_FILENAME });
  if (dbMatches.length > 0) {
    setSetting('drive_db_file_id', dbMatches[0].id);
    const dbInfo = await verifyDriveItemAliveCli(dbMatches[0].id);
    if (Array.isArray(dbInfo?.parents) && dbInfo.parents[0]) {
      preferredRootId = String(dbInfo.parents[0]);
    }
  }

  let rootFolderId = preferredRootId || getSetting('drive_folder_id', '');
  if (rootFolderId) {
    const ok = await verifyDriveItemAliveCli(rootFolderId);
    if (!ok) rootFolderId = '';
  }
  if (preferredRootId && rootFolderId === preferredRootId) {
    const prevRoot = getSetting('drive_folder_id', '');
    if (prevRoot && prevRoot !== preferredRootId) {
      setSetting('attachments_folder_id', '');
    }
    setSetting('drive_folder_id', preferredRootId);
  }
  if (!rootFolderId) {
    const found = await searchDriveExactCli({
      name: DRIVE_ROOT_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    });
    if (found?.id) {
      rootFolderId = found.id;
    } else {
      const { stdout } = await execFileAsync(
        'gdrive',
        ['mutate', 'mkdir', DRIVE_ROOT_FOLDER_NAME, '--json'],
        { timeout: 15000 }
      );
      rootFolderId = extractDriveIdFromOutput(stdout);
      if (!rootFolderId) {
        const retry = await searchDriveExactCli({
          name: DRIVE_ROOT_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder',
        });
        rootFolderId = retry?.id || '';
      }
    }
    if (rootFolderId) setSetting('drive_folder_id', rootFolderId);
  }

  let attFolderId = getSetting('attachments_folder_id', '');
  if (attFolderId) {
    const ok = await verifyDriveItemAliveCli(attFolderId);
    if (!ok) attFolderId = '';
  }
  if (!attFolderId && rootFolderId) {
    const foundAtt = await searchDriveExactCli({
      name: DRIVE_ATTACHMENTS_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
      parentId: rootFolderId,
    });
    if (foundAtt?.id) {
      attFolderId = foundAtt.id;
    } else {
      const { stdout } = await execFileAsync(
        'gdrive',
        ['mutate', 'mkdir', DRIVE_ATTACHMENTS_FOLDER_NAME, '--parent', rootFolderId, '--json'],
        { timeout: 15000 }
      );
      attFolderId = extractDriveIdFromOutput(stdout);
      if (!attFolderId) {
        const retry = await searchDriveExactCli({
          name: DRIVE_ATTACHMENTS_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder',
          parentId: rootFolderId,
        });
        attFolderId = retry?.id || '';
      }
    }
    if (attFolderId) setSetting('attachments_folder_id', attFolderId);
  }

  return { rootFolderId, attFolderId };
}

async function findDbFileCli(rootFolderId) {
  // Always discover the newest non-trashed cdk_issue_monitor_db.json across Drive so Android & Web stay unified
  const allMatches = await searchDriveAllExactCli({ name: DRIVE_DB_FILENAME });
  if (allMatches.length > 0) {
    setSetting('drive_db_file_id', allMatches[0].id);
    return allMatches[0].id;
  }
  if (rootFolderId) {
    const inFolder = await searchDriveExactCli({
      name: DRIVE_DB_FILENAME,
      parentId: rootFolderId,
    });
    if (inFolder?.id) {
      setSetting('drive_db_file_id', inFolder.id);
      return inFolder.id;
    }
  }
  return '';
}

async function pullDbJsonCli(rootFolderId) {
  const allMatches = await searchDriveAllExactCli({ name: DRIVE_DB_FILENAME });
  const ids = allMatches.length
    ? allMatches.map((m) => m.id)
    : [await findDbFileCli(rootFolderId)].filter(Boolean);
  if (!ids.length) return null;

  let primaryParsed = null;
  // Pull oldest-to-newest so newest wins timestamp comparisons while unioning all issues/notes
  for (const fileId of [...ids].reverse()) {
    const tmpFile = path.join(
      os.tmpdir(),
      `cdk_db_pull_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.json`
    );
    try {
      await execFileAsync('gdrive', ['readonly', 'download', fileId, '--out', tmpFile], {
        timeout: 20000,
      });
      const raw = fs.readFileSync(tmpFile, 'utf8');
      const parsed = parseJsonSafe(raw, null);
      if (parsed && typeof parsed === 'object') {
        mergeRemoteSnapshotIntoLocal(parsed);
        primaryParsed = parsed;
      }
    } finally {
      try {
        fs.unlinkSync(tmpFile);
      } catch {}
    }
  }
  return primaryParsed;
}

async function pushDbJsonCli(rootFolderId, snapshot) {
  let fileId = await findDbFileCli(rootFolderId);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdk-issue-db-'));
  const tmpFile = path.join(tmpDir, DRIVE_DB_FILENAME);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(snapshot, null, 2), 'utf8');
    if (fileId) {
      await execFileAsync(
        'gdrive',
        [
          'mutate',
          'update',
          fileId,
          tmpFile,
          '--mime-type',
          'application/json',
          '--ignore-sharing-checks',
        ],
        { timeout: 25000 }
      );
    } else {
      const uploadArgs = [
        'mutate',
        'upload',
        tmpFile,
        '--mime-type',
        'application/json',
        '--ignore-sharing-checks',
        '--json',
      ];
      if (rootFolderId) {
        uploadArgs.push('--parent', rootFolderId);
      }
      const { stdout } = await execFileAsync('gdrive', uploadArgs, { timeout: 25000 });
      fileId = extractDriveIdFromOutput(stdout);
      if (!fileId) {
        fileId = await findDbFileCli(rootFolderId);
      }
      if (fileId) {
        setSetting('drive_db_file_id', fileId);
      }
    }
    if (fileId && !cachedAccount) {
      await verifyDriveItemAliveCli(fileId);
    }
    return fileId;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

async function ensureSpreadsheetCli(rootFolderId) {
  let spreadsheetId = getSetting('spreadsheet_id', '');
  if (spreadsheetId) {
    const ok = await verifyDriveItemAliveCli(spreadsheetId);
    if (!ok) spreadsheetId = '';
  }

  if (!spreadsheetId) {
    const existing = await searchDriveExactCli({
      name: SPREADSHEET_TITLE,
      mimeType: 'application/vnd.google-apps.spreadsheet',
    });
    if (existing?.id) {
      spreadsheetId = existing.id;
    }
  }

  let newlyCreated = false;
  if (!spreadsheetId) {
    const { stdout } = await execFileAsync(
      'gsheets',
      ['mutate', 'create', '--title', SPREADSHEET_TITLE, '--json'],
      { timeout: 20000 }
    );
    spreadsheetId = extractDriveIdFromOutput(stdout);
    if (!spreadsheetId) {
      const created = await searchDriveExactCli({
        name: SPREADSHEET_TITLE,
        mimeType: 'application/vnd.google-apps.spreadsheet',
      });
      spreadsheetId = created?.id || '';
    }
    newlyCreated = Boolean(spreadsheetId);

    if (spreadsheetId && rootFolderId) {
      try {
        await execFileAsync(
          'gdrive',
          ['mutate', 'mv', spreadsheetId, rootFolderId, '--ignore-sharing-checks'],
          { timeout: 15000 }
        );
      } catch {
        // Safe to ignore if already in desired parent
      }
    }
  }

  if (!spreadsheetId) {
    throw new Error('Unable to create or locate Google Spreadsheet in Drive.');
  }

  const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
  setSetting('spreadsheet_id', spreadsheetId);
  setSetting('spreadsheet_url', spreadsheetUrl);

  // Ensure sheet 0 is named "Issues" and cleanly formatted
  if (newlyCreated || !spreadsheetFormattedOnce.has(spreadsheetId)) {
    try {
      const { stdout: sheetsOut } = await execFileAsync(
        'gsheets',
        ['readonly', 'list-sheets', spreadsheetId, '--json'],
        { timeout: 12000 }
      );
      const sheetsInfo = parseJsonSafe(sheetsOut, []);
      const list = Array.isArray(sheetsInfo) ? sheetsInfo : sheetsInfo?.sheets || [];
      const hasIssuesTab = list.some(
        (s) => (s?.title || s?.properties?.title) === SHEET_TAB_NAME
      );
      if (!hasIssuesTab) {
        const firstId =
          list[0]?.sheetId ?? list[0]?.properties?.sheetId ?? 0;
        await execFileAsync(
          'gsheets',
          [
            'mutate',
            'rename-sheet',
            spreadsheetId,
            '--sheet-id',
            String(firstId),
            '--title',
            SHEET_TAB_NAME,
          ],
          { timeout: 12000 }
        );
      }

      const targetSheet = list.find(
        (s) => (s?.title || s?.properties?.title) === SHEET_TAB_NAME
      );
      const sheetNumericId =
        targetSheet?.sheetId ?? targetSheet?.properties?.sheetId ?? 0;

      await execFileAsync(
        'gsheets',
        [
          'mutate',
          'freeze',
          spreadsheetId,
          '--sheet-id',
          String(sheetNumericId),
          '--rows',
          '1',
        ],
        { timeout: 10000 }
      );

      await execFileAsync(
        'gsheets',
        [
          'mutate',
          'format',
          spreadsheetId,
          '--sheet-id',
          String(sheetNumericId),
          '--start-row',
          '0',
          '--end-row',
          '1',
          '--start-col',
          '0',
          '--end-col',
          String(SHEET_HEADERS.length),
          '--bold',
          '--bg-color',
          '#12233D',
          '--fg-color',
          '#FFFFFF',
          '--wrap',
        ],
        { timeout: 12000 }
      );

      spreadsheetFormattedOnce.add(spreadsheetId);
    } catch {
      // Non-fatal styling step
    }
  }

  return { spreadsheetId, spreadsheetUrl };
}

async function syncIssuesToSpreadsheetCli(spreadsheetId, issues = []) {
  if (!spreadsheetId) return;
  const rows = buildSpreadsheetRows(issues);
  const ops = [
    {
      op: 'clear',
      range: `${SHEET_TAB_NAME}!A1:L1000`,
    },
    {
      op: 'write',
      range: `${SHEET_TAB_NAME}!A1`,
      data: rows,
      value_input: 'RAW',
    },
  ];

  const tmpBatch = path.join(
    os.tmpdir(),
    `cdk_sheets_batch_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.json`
  );
  try {
    fs.writeFileSync(tmpBatch, JSON.stringify(ops), 'utf8');
    await execFileAsync(
      'gsheets',
      [
        'mutate',
        'batch',
        spreadsheetId,
        '-f',
        tmpBatch,
        '--value-input',
        'RAW',
        '--ignore-sharing-checks',
      ],
      { timeout: 25000 }
    );
  } finally {
    try {
      fs.unlinkSync(tmpBatch);
    } catch {}
  }
}

// ============================================================================
// Direct OAuth Bearer Token Helpers (Drive v3 + Sheets v4 REST APIs)
// ============================================================================

async function fetchGoogleUserInfoBearer(token) {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return { email: 'Google User', displayName: 'Google User', photoUrl: '' };
  const data = await res.json();
  return {
    email: data.email || 'Google User',
    displayName: data.name || data.email || 'Google User',
    photoUrl: data.picture || '',
  };
}

async function findDriveFilesBearer(token, { name, mimeType = '', parentId = '' }) {
  const parts = [`name = '${name.replace(/'/g, "\\'")}'`, 'trashed = false'];
  if (mimeType) parts.push(`mimeType = '${mimeType}'`);
  if (parentId) parts.push(`'${parentId}' in parents`);
  const q = encodeURIComponent(parts.join(' and '));
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&spaces=drive&fields=files(id,name,mimeType,parents,modifiedTime,webViewLink)&pageSize=10`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    }
  );
  if (!res.ok) throw new Error(`Google Drive search failed (${res.status})`);
  const data = await res.json();
  return Array.isArray(data?.files) ? data.files : [];
}

async function findDriveFileBearer(token, opts) {
  const files = await findDriveFilesBearer(token, opts);
  return files[0] || null;
}

async function createDriveFolderBearer(token, name, parentId = '') {
  const body = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
    ...(parentId ? { parents: [parentId] } : {}),
  };
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    }
  );
  if (!res.ok) throw new Error(`Google Drive folder creation failed (${res.status})`);
  return res.json();
}

async function ensureFoldersBearer(token) {
  const dbFiles = await findDriveFilesBearer(token, { name: DRIVE_DB_FILENAME });
  let rootId = dbFiles[0]?.parents?.[0] || '';
  if (!rootId) {
    let root = await findDriveFileBearer(token, {
      name: DRIVE_ROOT_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    });
    if (!root) {
      root = await createDriveFolderBearer(token, DRIVE_ROOT_FOLDER_NAME);
    }
    rootId = root.id;
  }
  let att = await findDriveFileBearer(token, {
    name: DRIVE_ATTACHMENTS_FOLDER_NAME,
    mimeType: 'application/vnd.google-apps.folder',
    parentId: rootId,
  });
  if (!att) {
    att = await createDriveFolderBearer(token, DRIVE_ATTACHMENTS_FOLDER_NAME, rootId);
  }
  return { rootFolderId: rootId, attFolderId: att.id };
}

async function pullDbJsonBearer(token, rootFolderId) {
  const dbFiles = await findDriveFilesBearer(token, { name: DRIVE_DB_FILENAME });
  const existing =
    dbFiles[0] ||
    (await findDriveFileBearer(token, {
      name: DRIVE_DB_FILENAME,
      parentId: rootFolderId,
    }));
  if (!existing?.id) return { fileId: '', data: null };
  for (const f of [...(dbFiles.length ? dbFiles : [existing])].reverse()) {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}?alt=media`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20000),
      }
    );
    if (res.ok) {
      const parsed = await res.json().catch(() => null);
      if (parsed && typeof parsed === 'object') {
        mergeRemoteSnapshotIntoLocal(parsed);
      }
    }
  }
  return { fileId: existing.id, data: null };
}

async function pushDbJsonBearer(token, rootFolderId, existingFileId, snapshot) {
  const bodyStr = JSON.stringify(snapshot, null, 2);
  if (existingFileId) {
    const res = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingFileId
      )}?uploadType=media`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: bodyStr,
        signal: AbortSignal.timeout(25000),
      }
    );
    if (!res.ok) throw new Error(`Drive DB update failed (${res.status})`);
    return existingFileId;
  }

  const boundary = `cdk_db_${Date.now()}`;
  const metadata = JSON.stringify({
    name: DRIVE_DB_FILENAME,
    mimeType: 'application/json',
    ...(rootFolderId ? { parents: [rootFolderId] } : {}),
  });
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${bodyStr}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipart,
      signal: AbortSignal.timeout(25000),
    }
  );
  if (!res.ok) throw new Error(`Drive DB create failed (${res.status})`);
  const created = await res.json();
  return created?.id || '';
}

async function ensureAndSyncSpreadsheetBearer(token, rootFolderId, issues) {
  let existing = await findDriveFileBearer(token, {
    name: SPREADSHEET_TITLE,
    mimeType: 'application/vnd.google-apps.spreadsheet',
  });
  let spreadsheetId = existing?.id || '';

  if (!spreadsheetId) {
    const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: { title: SPREADSHEET_TITLE },
        sheets: [
          {
            properties: {
              title: SHEET_TAB_NAME,
              gridProperties: { frozenRowCount: 1 },
            },
          },
        ],
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (createRes.ok) {
      const created = await createRes.json();
      spreadsheetId = created?.spreadsheetId || '';
    }
  }

  if (!spreadsheetId) return { spreadsheetId: '', spreadsheetUrl: '' };

  const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
  const rows = buildSpreadsheetRows(issues);

  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${SHEET_TAB_NAME}!A1:L1000`)}:clear`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    }
  );

  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${SHEET_TAB_NAME}!A1`)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range: `${SHEET_TAB_NAME}!A1`,
        majorDimension: 'ROWS',
        values: rows,
      }),
      signal: AbortSignal.timeout(20000),
    }
  );

  return { spreadsheetId, spreadsheetUrl };
}

// ============================================================================
// Public Auth, Sync & Attachment APIs
// ============================================================================

const CONFIGURED_PASSWORD_ACCOUNTS = [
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

export function verifyPasswordAccountCredentials(username = '', password = '') {
  const cleanUser = String(username || '').trim();
  const rawPass = String(password || '');
  if (!cleanUser || !rawPass) return null;

  for (const rec of CONFIGURED_PASSWORD_ACCOUNTS) {
    if (rec.username.toLowerCase() === cleanUser.toLowerCase()) {
      const saltBuf = Buffer.from(rec.saltHex, 'hex');
      const expectedBuf = Buffer.from(rec.derivedKeyHex, 'hex');
      const actualBuf = crypto.pbkdf2Sync(
        rawPass,
        saltBuf,
        rec.iterations,
        expectedBuf.length,
        'sha256'
      );
      if (
        actualBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(actualBuf, expectedBuf)
      ) {
        return {
          username: rec.username,
          displayName: rec.displayName,
          email: rec.email,
          role: rec.role,
          isAdmin: rec.role.toLowerCase() === 'admin',
        };
      }
      return null;
    }
  }
  return null;
}

export function isSessionSignedIn() {
  return getSetting('sso_signed_in', 'false') === 'true';
}

export async function getAuthAndSyncStatus() {
  const cli = await detectConnectedGoogleAccount();
  const signedIn = isSessionSignedIn();
  const authMethod = signedIn ? getSetting('signed_in_auth_method', 'google') : '';
  const username = signedIn ? getSetting('signed_in_username', '') : '';
  const role = signedIn ? getSetting('signed_in_role', '') : '';
  const email = signedIn
    ? getSetting('signed_in_email', '') || cli.email
    : '';
  const displayName = signedIn
    ? getSetting('signed_in_name', '') || cli.displayName || username || email
    : '';
  const photoUrl = signedIn
    ? getSetting('signed_in_photo', '') || cli.photoUrl
    : '';

  return {
    signedIn,
    authMethod,
    zeroKeySsoReady: cli.available,
    user: signedIn
      ? {
          email,
          displayName,
          photoUrl,
          username,
          role,
          isAdmin: role.toLowerCase() === 'admin',
          authMethod,
        }
      : null,
    driveFolderId: getSetting('drive_folder_id', ''),
    spreadsheetId: getSetting('spreadsheet_id', ''),
    spreadsheetUrl: getSetting('spreadsheet_url', ''),
    lastSyncedAt,
    lastSyncError,
  };
}

/**
 * Signs in using configured Username & Password credentials (e.g. Admin account)
 * and syncs with Google Drive & Google Sheets if connected.
 */
export async function signInWithPasswordCredentials({ username = '', password = '' } = {}) {
  const verified = verifyPasswordAccountCredentials(username, password);
  if (!verified) {
    const err = new Error('Invalid username or password.');
    err.statusCode = 401;
    throw err;
  }

  setSetting('sso_signed_in', 'true');
  setSetting('signed_in_auth_method', 'password');
  setSetting('signed_in_username', verified.username);
  setSetting('signed_in_role', verified.role);
  setSetting('signed_in_email', verified.email);
  setSetting('signed_in_name', verified.displayName);
  setSetting('signed_in_photo', '');

  let syncRes = {};
  try {
    syncRes = await syncAllWithGoogleDrive({ forceEnsureSpreadsheet: false });
  } catch {}

  return {
    ok: true,
    signedIn: true,
    authMethod: 'password',
    user: {
      email: verified.email,
      displayName: verified.displayName,
      photoUrl: '',
      username: verified.username,
      role: verified.role,
      isAdmin: verified.isAdmin,
      authMethod: 'password',
    },
    ...syncRes,
  };
}

/**
 * Signs in with Google Single Sign-On (zero API keys / zero OAuth keys) and immediately
 * initializes the Google Drive database + Google Spreadsheet in the user's Google Drive.
 */
export async function signInWithGoogleZeroKey({ bearerToken = '', emailHint = '', nameHint = '' } = {}) {
  if (bearerToken) {
    const profile = await fetchGoogleUserInfoBearer(bearerToken);
    setSetting('sso_signed_in', 'true');
    setSetting('signed_in_auth_method', 'google');
    setSetting('signed_in_username', '');
    setSetting('signed_in_role', '');
    setSetting('signed_in_email', profile.email);
    setSetting('signed_in_name', profile.displayName);
    setSetting('signed_in_photo', profile.photoUrl || '');
    const syncRes = await syncAllWithGoogleDrive({
      bearerToken,
      forceEnsureSpreadsheet: true,
    });
    return {
      ok: true,
      signedIn: true,
      authMethod: 'google',
      user: { ...profile, authMethod: 'google' },
      ...syncRes,
    };
  }

  const cli = await detectConnectedGoogleAccount();
  if (!cli.available) {
    throw new Error('Google Drive SSO is not currently connected.');
  }

  const finalEmail = cli.email || emailHint || 'Connected Gmail User';
  const finalName = cli.displayName || nameHint || finalEmail;

  setSetting('sso_signed_in', 'true');
  setSetting('signed_in_auth_method', 'google');
  setSetting('signed_in_username', '');
  setSetting('signed_in_role', '');
  setSetting('signed_in_email', finalEmail);
  setSetting('signed_in_name', finalName);
  setSetting('signed_in_photo', cli.photoUrl || '');

  const syncRes = await syncAllWithGoogleDrive({
    forceEnsureSpreadsheet: true,
  });

  // Re-read account after Drive folder/file creation in case Drive was previously empty
  const refreshedCli = await detectConnectedGoogleAccount();
  if (refreshedCli.email) {
    setSetting('signed_in_email', refreshedCli.email);
    setSetting('signed_in_name', refreshedCli.displayName || refreshedCli.email);
    setSetting('signed_in_photo', refreshedCli.photoUrl || '');
  }

  return {
    ok: true,
    signedIn: true,
    authMethod: 'google',
    user: {
      email: getSetting('signed_in_email', finalEmail),
      displayName: getSetting('signed_in_name', finalName),
      photoUrl: getSetting('signed_in_photo', ''),
      authMethod: 'google',
    },
    ...syncRes,
  };
}

export function signOutSession() {
  setSetting('sso_signed_in', 'false');
  setSetting('signed_in_auth_method', '');
  setSetting('signed_in_username', '');
  setSetting('signed_in_role', '');
  return { ok: true, signedIn: false };
}

/**
 * Uploads an image or document directly into the user's Google Drive (`CDK Issue Monitor/Attachments`)
 * and caches a local copy for fast inline thumbnail previewing across devices.
 */
export async function uploadAttachmentToGoogleDrive({
  fileName,
  mimeType = 'application/octet-stream',
  buffer,
  bearerToken = '',
}) {
  const safeName =
    String(fileName || 'attachment')
      .replace(/[/\\?%*:|"<>]/g, '_')
      .trim() || 'attachment';

  if (bearerToken) {
    const { attFolderId } = await ensureFoldersBearer(bearerToken);
    const boundary = `cdk_att_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const meta = JSON.stringify({
      name: safeName,
      mimeType,
      ...(attFolderId ? { parents: [attFolderId] } : {}),
    });
    const pre = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
        `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      'utf8'
    );
    const post = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const body = Buffer.concat([pre, buffer, post]);

    const res = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
        signal: AbortSignal.timeout(30000),
      }
    );
    if (!res.ok) throw new Error(`Drive attachment upload failed (${res.status})`);
    const uploaded = await res.json();
    const driveFileId = String(uploaded.id || '');
    if (driveFileId) {
      fs.writeFileSync(path.join(UPLOADS_CACHE_DIR, driveFileId), buffer);
    }
    return {
      id: crypto.randomUUID(),
      name: safeName,
      mimeType,
      size: buffer.length,
      driveFileId,
      webViewLink:
        uploaded.webViewLink ||
        (driveFileId ? `https://drive.google.com/file/d/${driveFileId}/view` : ''),
      uploadedAt: new Date().toISOString(),
    };
  }

  const { attFolderId } = await ensureFoldersCli();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdk-att-'));
  const tmpPath = path.join(tmpDir, safeName);
  try {
    fs.writeFileSync(tmpPath, buffer);
    const args = [
      'mutate',
      'upload',
      tmpPath,
      '--mime-type',
      mimeType,
      '--ignore-sharing-checks',
      '--json',
    ];
    if (attFolderId) {
      args.push('--parent', attFolderId);
    }
    const { stdout } = await execFileAsync('gdrive', args, { timeout: 30000 });
    let driveFileId = extractDriveIdFromOutput(stdout);
    if (!driveFileId && attFolderId) {
      const found = await searchDriveExactCli({
        name: safeName,
        parentId: attFolderId,
      });
      driveFileId = found?.id || '';
    }

    let webViewLink = driveFileId
      ? `https://drive.google.com/file/d/${driveFileId}/view`
      : '';
    if (driveFileId) {
      fs.writeFileSync(path.join(UPLOADS_CACHE_DIR, driveFileId), buffer);
      fs.writeFileSync(
        path.join(UPLOADS_CACHE_DIR, `${driveFileId}.meta.json`),
        JSON.stringify({ name: safeName, mimeType }),
        'utf8'
      );
      const info = await verifyDriveItemAliveCli(driveFileId);
      if (info?.webViewLink) webViewLink = info.webViewLink;
    }

    return {
      id: crypto.randomUUID(),
      name: safeName,
      mimeType,
      size: buffer.length,
      driveFileId,
      webViewLink,
      uploadedAt: new Date().toISOString(),
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

export async function getAttachmentBufferFromDrive(driveFileId, bearerToken = '') {
  const cleanId = String(driveFileId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanId) return null;

  const cachePath = path.join(UPLOADS_CACHE_DIR, cleanId);
  const metaPath = path.join(UPLOADS_CACHE_DIR, `${cleanId}.meta.json`);

  if (fs.existsSync(cachePath)) {
    const meta = fs.existsSync(metaPath)
      ? parseJsonSafe(fs.readFileSync(metaPath, 'utf8'), {})
      : {};
    return {
      buffer: fs.readFileSync(cachePath),
      mimeType: meta?.mimeType || 'application/octet-stream',
      name: meta?.name || cleanId,
    };
  }

  if (bearerToken) {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cleanId)}?alt=media`,
      {
        headers: { Authorization: `Bearer ${bearerToken}` },
        signal: AbortSignal.timeout(20000),
      }
    );
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    const buf = Buffer.from(arr);
    const ct = res.headers.get('content-type') || 'application/octet-stream';
    fs.writeFileSync(cachePath, buf);
    return { buffer: buf, mimeType: ct, name: cleanId };
  }

  const info = await verifyDriveItemAliveCli(cleanId);
  await execFileAsync('gdrive', ['readonly', 'download', cleanId, '--out', cachePath], {
    timeout: 25000,
  });
  if (!fs.existsSync(cachePath)) return null;
  const meta = {
    name: info?.name || cleanId,
    mimeType: info?.mimeType || 'application/octet-stream',
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta), 'utf8');
  return {
    buffer: fs.readFileSync(cachePath),
    mimeType: meta.mimeType,
    name: meta.name,
  };
}

/**
 * Pulls `cdk_issue_monitor_db.json` from Google Drive, performs a conflict-free merge
 * across devices, pushes the updated database JSON back to Google Drive, and updates
 * the `CDK Website & Mobile App Issue Tracker` Google Spreadsheet.
 */
export async function syncAllWithGoogleDrive({
  bearerToken = '',
  forceEnsureSpreadsheet = false,
} = {}) {
  if (syncInFlight) {
    pendingResync = true;
    return syncInFlight;
  }

  syncInFlight = (async () => {
    try {
      lastSyncError = null;

      if (bearerToken) {
        const { rootFolderId, attFolderId } = await ensureFoldersBearer(bearerToken);
        setSetting('drive_folder_id', rootFolderId);
        setSetting('attachments_folder_id', attFolderId);

        const pulled = await pullDbJsonBearer(bearerToken, rootFolderId);
        if (pulled.data) {
          mergeRemoteSnapshotIntoLocal(pulled.data);
        }

        const issues = listAllIssues();
        const sheetInfo = await ensureAndSyncSpreadsheetBearer(
          bearerToken,
          rootFolderId,
          issues
        );
        if (sheetInfo.spreadsheetId) {
          setSetting('spreadsheet_id', sheetInfo.spreadsheetId);
          setSetting('spreadsheet_url', sheetInfo.spreadsheetUrl);
        }

        const snapshot = exportDatabaseSnapshot(getSetting('signed_in_email', ''));
        await pushDbJsonBearer(bearerToken, rootFolderId, pulled.fileId, snapshot);

        lastSyncedAt = new Date().toISOString();
        setSetting('last_synced_at', lastSyncedAt);
        return {
          ok: true,
          syncedAt: lastSyncedAt,
          issueCount: issues.length,
          spreadsheetId: getSetting('spreadsheet_id', ''),
          spreadsheetUrl: getSetting('spreadsheet_url', ''),
        };
      }

      const cli = await detectConnectedGoogleAccount();
      if (!cli.available) {
        return {
          ok: false,
          reason: 'Google Drive not connected.',
        };
      }

      const { rootFolderId } = await ensureFoldersCli();
      const remoteData = await pullDbJsonCli(rootFolderId);
      if (remoteData) {
        mergeRemoteSnapshotIntoLocal(remoteData);
      }

      let spreadsheetId = getSetting('spreadsheet_id', '');
      let spreadsheetUrl = getSetting('spreadsheet_url', '');

      if (forceEnsureSpreadsheet || isSessionSignedIn() || spreadsheetId) {
        const ensured = await ensureSpreadsheetCli(rootFolderId);
        spreadsheetId = ensured.spreadsheetId;
        spreadsheetUrl = ensured.spreadsheetUrl;
      }

      const mergedIssues = listAllIssues();
      if (spreadsheetId) {
        await syncIssuesToSpreadsheetCli(spreadsheetId, mergedIssues);
      }

      const snapshot = exportDatabaseSnapshot(
        cli.email || getSetting('signed_in_email', '')
      );
      await pushDbJsonCli(rootFolderId, snapshot);

      lastSyncedAt = new Date().toISOString();
      setSetting('last_synced_at', lastSyncedAt);

      return {
        ok: true,
        syncedAt: lastSyncedAt,
        issueCount: mergedIssues.length,
        driveFolderId: rootFolderId,
        spreadsheetId,
        spreadsheetUrl,
      };
    } catch (err) {
      lastSyncError = err.message || String(err);
      return {
        ok: false,
        error: lastSyncError,
      };
    } finally {
      syncInFlight = null;
      if (pendingResync) {
        pendingResync = false;
        syncAllWithGoogleDrive({ bearerToken }).catch(() => {});
      }
    }
  })();

  return syncInFlight;
}
