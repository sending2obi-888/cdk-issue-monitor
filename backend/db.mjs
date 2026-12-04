import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, 'data');
export const UPLOADS_CACHE_DIR = path.join(__dirname, 'uploads_cache');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_CACHE_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'cdk_issue_cache.db');
export const db = new DatabaseSync(DB_PATH);

export const VALID_PLATFORMS = ['Website', 'Mobile App'];
export const VALID_STATUSES = ['Open', 'In Progress', 'Unresolved', 'Resolved'];

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS issues (
    id TEXT PRIMARY KEY,
    issue_code TEXT NOT NULL,
    issue_number INTEGER NOT NULL,
    platform TEXT NOT NULL,
    description TEXT NOT NULL,
    evidence_link TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Open',
    urgency INTEGER DEFAULT NULL,
    attachments_json TEXT NOT NULL DEFAULT '[]',
    notes_json TEXT NOT NULL DEFAULT '[]',
    created_by_email TEXT DEFAULT '',
    created_by_name TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    status_updated_at TEXT NOT NULL,
    urgency_updated_at TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS deleted_issues (
    id TEXT PRIMARY KEY,
    deleted_at TEXT NOT NULL
  );
`);

// Safe migration for existing SQLite databases created before urgency ranking
{
  const cols = db.prepare('PRAGMA table_info(issues)').all().map((c) => c.name);
  if (!cols.includes('urgency')) {
    db.exec('ALTER TABLE issues ADD COLUMN urgency INTEGER DEFAULT NULL');
  }
  if (!cols.includes('urgency_updated_at')) {
    db.exec("ALTER TABLE issues ADD COLUMN urgency_updated_at TEXT DEFAULT ''");
  }
}

export function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSetting(key, value) {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value ?? ''));
}

export function normalizePlatform(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (val.includes('mobile') || val === 'app') return 'Mobile App';
  return 'Website';
}

export function normalizeStatus(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'in progress' || val === 'in_progress' || val === 'in-progress') {
    return 'In Progress';
  }
  if (val === 'unresolved') return 'Unresolved';
  if (val === 'resolved') return 'Resolved';
  return 'Open';
}

export function normalizeUrgency(raw) {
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

function safeParseJsonArray(raw) {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function mapIssueRow(row) {
  if (!row) return null;
  const notes = safeParseJsonArray(row.notes_json).sort((a, b) =>
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  );
  const attachments = safeParseJsonArray(row.attachments_json);
  return {
    id: row.id,
    issueCode: row.issue_code,
    issueNumber: Number(row.issue_number || 1001),
    platform: normalizePlatform(row.platform),
    description: row.description || '',
    evidenceLink: row.evidence_link || '',
    status: normalizeStatus(row.status),
    urgency: normalizeUrgency(row.urgency),
    attachments,
    notes,
    createdByEmail: row.created_by_email || '',
    createdByName: row.created_by_name || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    statusUpdatedAt: row.status_updated_at || row.updated_at,
    urgencyUpdatedAt: row.urgency_updated_at || '',
  };
}

export function listAllIssues() {
  const rows = db
    .prepare('SELECT * FROM issues ORDER BY created_at DESC, issue_number DESC')
    .all();
  return rows.map(mapIssueRow);
}

export function getIssueById(id) {
  const row = db.prepare('SELECT * FROM issues WHERE id = ?').get(id);
  return mapIssueRow(row);
}

function getNextIssueNumber() {
  const stored = Number(getSetting('next_issue_number', '1001')) || 1001;
  const maxRow = db
    .prepare('SELECT MAX(issue_number) AS max_num FROM issues')
    .get();
  const maxInDb = Number(maxRow?.max_num || 1000);
  const next = Math.max(stored, maxInDb + 1);
  setSetting('next_issue_number', String(next + 1));
  return next;
}

export function createIssueLocal({
  id,
  platform,
  description,
  evidenceLink = '',
  urgency = null,
  attachments = [],
  initialNote = '',
  userEmail = '',
  userName = '',
}) {
  const now = new Date().toISOString();
  const issueId = id || crypto.randomUUID();
  const issueNumber = getNextIssueNumber();
  const issueCode = `CDK-${issueNumber}`;
  const cleanPlatform = normalizePlatform(platform);
  const cleanDesc = String(description || '').trim();
  const cleanLink = String(evidenceLink || '').trim();
  const cleanUrgency = normalizeUrgency(urgency);

  const notes = [];
  if (String(initialNote || '').trim()) {
    notes.push({
      id: crypto.randomUUID(),
      text: String(initialNote).trim(),
      authorEmail: userEmail,
      authorName: userName || userEmail || 'User',
      createdAt: now,
    });
  }

  db.prepare(
    `INSERT INTO issues (
      id, issue_code, issue_number, platform, description, evidence_link,
      status, urgency, attachments_json, notes_json, created_by_email, created_by_name,
      created_at, updated_at, status_updated_at, urgency_updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'Open', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    issueId,
    issueCode,
    issueNumber,
    cleanPlatform,
    cleanDesc,
    cleanLink,
    cleanUrgency,
    JSON.stringify(Array.isArray(attachments) ? attachments : []),
    JSON.stringify(notes),
    userEmail,
    userName || userEmail,
    now,
    now,
    now,
    cleanUrgency !== null ? now : ''
  );

  return getIssueById(issueId);
}

export function updateIssueStatusLocal(id, newStatus) {
  const existing = getIssueById(id);
  if (!existing) return null;
  const cleanStatus = normalizeStatus(newStatus);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE issues
     SET status = ?, updated_at = ?, status_updated_at = ?
     WHERE id = ?`
  ).run(cleanStatus, now, now, id);
  return getIssueById(id);
}

export function updateIssueUrgencyLocal(id, newUrgency) {
  const existing = getIssueById(id);
  if (!existing) return null;
  const cleanUrgency = normalizeUrgency(newUrgency);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE issues
     SET urgency = ?, updated_at = ?, urgency_updated_at = ?
     WHERE id = ?`
  ).run(cleanUrgency, now, now, id);
  return getIssueById(id);
}

export function updateIssuePlatformLocal(id, newPlatform) {
  const existing = getIssueById(id);
  if (!existing) return null;
  const cleanPlatform = normalizePlatform(newPlatform);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE issues
     SET platform = ?, updated_at = ?
     WHERE id = ?`
  ).run(cleanPlatform, now, id);
  return getIssueById(id);
}

export function updateIssueDescriptionLocal(id, newDescription) {
  const existing = getIssueById(id);
  if (!existing) return null;
  const cleanDesc = String(newDescription || '').trim();
  if (!cleanDesc) return null;
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE issues
     SET description = ?, updated_at = ?
     WHERE id = ?`
  ).run(cleanDesc, now, id);
  return getIssueById(id);
}

export function addIssueNoteLocal(id, { text, authorEmail = '', authorName = '' }) {
  const existing = getIssueById(id);
  if (!existing) return null;
  const cleanText = String(text || '').trim();
  if (!cleanText) return existing;

  const now = new Date().toISOString();
  const note = {
    id: crypto.randomUUID(),
    text: cleanText,
    authorEmail,
    authorName: authorName || authorEmail || 'Team Member',
    createdAt: now,
  };
  const nextNotes = [...existing.notes, note];
  db.prepare(
    `UPDATE issues
     SET notes_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(JSON.stringify(nextNotes), now, id);
  return getIssueById(id);
}

export function addIssueAttachmentsLocal(id, newAttachments = []) {
  const existing = getIssueById(id);
  if (!existing) return null;
  const merged = mergeAttachmentArrays(existing.attachments, newAttachments);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE issues
     SET attachments_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(JSON.stringify(merged), now, id);
  return getIssueById(id);
}

export function deleteIssueLocal(id) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO deleted_issues (id, deleted_at) VALUES (?, ?)
     ON CONFLICT(id) DO UPDATE SET deleted_at = excluded.deleted_at`
  ).run(id, now);
  db.prepare('DELETE FROM issues WHERE id = ?').run(id);
  return true;
}

function mergeNoteArrays(localNotes = [], remoteNotes = []) {
  const byId = new Map();
  for (const n of [...localNotes, ...remoteNotes]) {
    if (!n || typeof n !== 'object') continue;
    const text = String(n.text || '').trim();
    if (!text) continue;
    const key = String(n.id || `${n.createdAt || ''}::${text}`);
    if (!byId.has(key)) {
      byId.set(key, {
        id: String(n.id || crypto.randomUUID()),
        text,
        authorEmail: String(n.authorEmail || ''),
        authorName: String(n.authorName || n.authorEmail || 'User'),
        createdAt: String(n.createdAt || new Date().toISOString()),
      });
    }
  }
  return Array.from(byId.values()).sort((a, b) =>
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  );
}

function mergeAttachmentArrays(localAtts = [], remoteAtts = []) {
  const byKey = new Map();
  for (const a of [...localAtts, ...remoteAtts]) {
    if (!a || typeof a !== 'object') continue;
    const key = String(a.driveFileId || a.id || a.name || crypto.randomUUID());
    const prev = byKey.get(key);
    byKey.set(key, {
      id: String(a.id || prev?.id || crypto.randomUUID()),
      name: String(a.name || prev?.name || 'attachment'),
      mimeType: String(a.mimeType || prev?.mimeType || 'application/octet-stream'),
      size: Number(a.size || prev?.size || 0),
      driveFileId: String(a.driveFileId || prev?.driveFileId || ''),
      webViewLink: String(a.webViewLink || prev?.webViewLink || ''),
      uploadedAt: String(a.uploadedAt || prev?.uploadedAt || new Date().toISOString()),
    });
  }
  return Array.from(byKey.values());
}

export function getLatestInsightsLocal() {
  const raw = getSetting('latest_insights_json', '');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setLatestInsightsLocal(report) {
  if (!report || typeof report !== 'object') return;
  setSetting('latest_insights_json', JSON.stringify(report));
}

export function exportDatabaseSnapshot(updatedBy = '') {
  const issues = listAllIssues();
  const deletedRows = db.prepare('SELECT id, deleted_at FROM deleted_issues').all();
  const deletedIssueIds = {};
  for (const r of deletedRows) {
    deletedIssueIds[r.id] = r.deleted_at;
  }

  const maxIssueNum = issues.reduce(
    (acc, it) => Math.max(acc, Number(it.issueNumber || 1000)),
    1000
  );
  const storedNext = Number(getSetting('next_issue_number', '1001')) || 1001;
  const latestInsights = getLatestInsightsLocal();

  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    updatedBy,
    driveFolderId: getSetting('drive_folder_id', ''),
    attachmentsFolderId: getSetting('attachments_folder_id', ''),
    spreadsheetId: getSetting('spreadsheet_id', ''),
    spreadsheetUrl: getSetting('spreadsheet_url', ''),
    nextIssueNumber: Math.max(storedNext, maxIssueNum + 1),
    deletedIssueIds,
    issues,
    ...(latestInsights ? { latestInsights } : {}),
  };
}

/**
 * Conflict-free multi-device merge between Google Drive JSON and local cache.
 * Preserves notes and attachments added concurrently across devices.
 */
export function mergeRemoteSnapshotIntoLocal(remote) {
  if (!remote || typeof remote !== 'object') {
    return { mergedCount: listAllIssues().length, changed: false };
  }

  let changed = false;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (remote.driveFolderId) {
      setSetting('drive_folder_id', remote.driveFolderId);
    }
    if (remote.attachmentsFolderId) {
      setSetting('attachments_folder_id', remote.attachmentsFolderId);
    }
    if (remote.spreadsheetId) {
      setSetting('spreadsheet_id', remote.spreadsheetId);
    }
    if (remote.spreadsheetUrl) {
      setSetting('spreadsheet_url', remote.spreadsheetUrl);
    }
    if (remote.latestInsights && typeof remote.latestInsights === 'object') {
      const cur = getLatestInsightsLocal();
      if (
        !cur ||
        String(remote.latestInsights.generatedAt || '') >= String(cur.generatedAt || '')
      ) {
        setLatestInsightsLocal(remote.latestInsights);
      }
    }

    const remoteDeleted =
      remote.deletedIssueIds && typeof remote.deletedIssueIds === 'object'
        ? remote.deletedIssueIds
        : {};

    const upsertDel = db.prepare(
      `INSERT INTO deleted_issues (id, deleted_at) VALUES (?, ?)
       ON CONFLICT(id) DO UPDATE SET deleted_at = CASE
         WHEN excluded.deleted_at > deleted_issues.deleted_at THEN excluded.deleted_at
         ELSE deleted_issues.deleted_at
       END`
    );

    for (const [delId, delAt] of Object.entries(remoteDeleted)) {
      if (!delId || !delAt) continue;
      upsertDel.run(delId, String(delAt));
      const loc = getIssueById(delId);
      if (loc && String(delAt) >= String(loc.updatedAt || loc.createdAt || '')) {
        db.prepare('DELETE FROM issues WHERE id = ?').run(delId);
        changed = true;
      }
    }

    const allDelRows = db.prepare('SELECT id, deleted_at FROM deleted_issues').all();
    const deletedMap = new Map(allDelRows.map((r) => [r.id, r.deleted_at]));

    const upsertIssue = db.prepare(
      `INSERT INTO issues (
        id, issue_code, issue_number, platform, description, evidence_link,
        status, urgency, attachments_json, notes_json, created_by_email, created_by_name,
        created_at, updated_at, status_updated_at, urgency_updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        issue_code = excluded.issue_code,
        issue_number = excluded.issue_number,
        platform = excluded.platform,
        description = excluded.description,
        evidence_link = excluded.evidence_link,
        status = excluded.status,
        urgency = excluded.urgency,
        attachments_json = excluded.attachments_json,
        notes_json = excluded.notes_json,
        created_by_email = excluded.created_by_email,
        created_by_name = excluded.created_by_name,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        status_updated_at = excluded.status_updated_at,
        urgency_updated_at = excluded.urgency_updated_at`
    );

    const remoteIssues = Array.isArray(remote.issues) ? remote.issues : [];
    for (const ri of remoteIssues) {
      if (!ri || !ri.id) continue;
      const riId = String(ri.id);
      const riUpdated = String(ri.updatedAt || ri.createdAt || new Date().toISOString());
      const tomb = deletedMap.get(riId);
      if (tomb && tomb >= riUpdated) {
        continue;
      }

      const riUrgency = normalizeUrgency(ri.urgency);
      const riUrgencyStamp = String(
        ri.urgencyUpdatedAt || (riUrgency !== null ? riUpdated : '')
      );

      const local = getIssueById(riId);
      if (!local) {
        const parsedNum =
          Number(ri.issueNumber) ||
          Number(String(ri.issueCode || '').replace(/\D+/g, '')) ||
          1001;
        upsertIssue.run(
          riId,
          String(ri.issueCode || `CDK-${parsedNum}`),
          parsedNum,
          normalizePlatform(ri.platform),
          String(ri.description || ''),
          String(ri.evidenceLink || ''),
          normalizeStatus(ri.status),
          riUrgency,
          JSON.stringify(mergeAttachmentArrays([], ri.attachments || [])),
          JSON.stringify(mergeNoteArrays([], ri.notes || [])),
          String(ri.createdByEmail || ''),
          String(ri.createdByName || ''),
          String(ri.createdAt || riUpdated),
          riUpdated,
          String(ri.statusUpdatedAt || riUpdated),
          riUrgencyStamp
        );
        changed = true;
      } else {
        const mergedNotes = mergeNoteArrays(local.notes, ri.notes || []);
        const mergedAtts = mergeAttachmentArrays(local.attachments, ri.attachments || []);

        const remoteCoreNewer = riUpdated > String(local.updatedAt || '');
        const riStatusUpdated = String(ri.statusUpdatedAt || riUpdated);
        const locStatusUpdated = String(local.statusUpdatedAt || local.updatedAt || '');
        const remoteStatusNewer = riStatusUpdated >= locStatusUpdated;

        const locUrgencyStamp = String(
          local.urgencyUpdatedAt || (local.urgency !== null ? local.updatedAt || '' : '')
        );
        const remoteUrgencyNewer =
          riUrgencyStamp && locUrgencyStamp
            ? riUrgencyStamp >= locUrgencyStamp
            : riUrgencyStamp
              ? true
              : locUrgencyStamp
                ? false
                : remoteCoreNewer;

        const nextStatus = remoteStatusNewer
          ? normalizeStatus(ri.status)
          : local.status;
        const nextStatusStamp = remoteStatusNewer ? riStatusUpdated : locStatusUpdated;
        const nextUrgency = remoteUrgencyNewer ? riUrgency : local.urgency;
        const nextUrgencyStamp = remoteUrgencyNewer ? riUrgencyStamp : locUrgencyStamp;
        const nextPlatform = remoteCoreNewer
          ? normalizePlatform(ri.platform)
          : local.platform;
        const nextDesc = remoteCoreNewer
          ? String(ri.description || local.description)
          : local.description;
        const nextLink = remoteCoreNewer
          ? String(ri.evidenceLink ?? local.evidenceLink)
          : local.evidenceLink;
        const maxUpdated = riUpdated > local.updatedAt ? riUpdated : local.updatedAt;

        const notesDiff = mergedNotes.length !== local.notes.length;
        const attsDiff = mergedAtts.length !== local.attachments.length;
        const coreDiff =
          nextStatus !== local.status ||
          nextUrgency !== local.urgency ||
          nextPlatform !== local.platform ||
          nextDesc !== local.description ||
          nextLink !== local.evidenceLink;

        if (notesDiff || attsDiff || coreDiff) {
          upsertIssue.run(
            local.id,
            local.issueCode,
            local.issueNumber,
            nextPlatform,
            nextDesc,
            nextLink,
            nextStatus,
            nextUrgency,
            JSON.stringify(mergedAtts),
            JSON.stringify(mergedNotes),
            local.createdByEmail || String(ri.createdByEmail || ''),
            local.createdByName || String(ri.createdByName || ''),
            local.createdAt,
            maxUpdated,
            nextStatusStamp,
            nextUrgencyStamp
          );
          changed = true;
        }
      }
    }

    const remoteNext = Number(remote.nextIssueNumber || 1001);
    const curNext = Number(getSetting('next_issue_number', '1001')) || 1001;
    const maxRow = db
      .prepare('SELECT MAX(issue_number) AS max_num FROM issues')
      .get();
    const finalNext = Math.max(remoteNext, curNext, Number(maxRow?.max_num || 1000) + 1);
    setSetting('next_issue_number', String(finalNext));

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw err;
  }

  return { mergedCount: listAllIssues().length, changed };
}
