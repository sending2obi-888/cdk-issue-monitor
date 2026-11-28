/**
 * CDK Issue Monitor — Google Apps Script Backend
 * Runs as USER_ACCESSING: zero API keys, zero OAuth Client IDs.
 * Stores database JSON, uploaded evidence files, and live Google Spreadsheet
 * directly in the signed-in Gmail user's Google Drive.
 */

const DRIVE_ROOT_FOLDER_NAME = 'CDK Issue Monitor';
const DRIVE_ATTACHMENTS_FOLDER_NAME = 'Attachments';
const DRIVE_DB_FILENAME = 'cdk_issue_monitor_db.json';
const SPREADSHEET_TITLE = 'CDK Website & Mobile App Issue Tracker';
const SHEET_TAB_NAME = 'Issues';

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
];

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('CDK Issue Monitor — Website & Mobile App Tracker')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function getCurrentUserEmail_() {
  try {
    return Session.getActiveUser().getEmail() || 'Signed-in Google User';
  } catch (e) {
    return 'Signed-in Google User';
  }
}

function ensureDriveFolders_() {
  const rootIter = DriveApp.getFoldersByName(DRIVE_ROOT_FOLDER_NAME);
  const rootFolder = rootIter.hasNext()
    ? rootIter.next()
    : DriveApp.createFolder(DRIVE_ROOT_FOLDER_NAME);

  const attIter = rootFolder.getFoldersByName(DRIVE_ATTACHMENTS_FOLDER_NAME);
  const attFolder = attIter.hasNext()
    ? attIter.next()
    : rootFolder.createFolder(DRIVE_ATTACHMENTS_FOLDER_NAME);

  return { rootFolder, attFolder };
}

function readOrInitDb_(rootFolder, attFolder) {
  const files = rootFolder.getFilesByName(DRIVE_DB_FILENAME);
  if (files.hasNext()) {
    const file = files.next();
    try {
      const parsed = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
      if (parsed && Array.isArray(parsed.issues)) {
        return { file, db: parsed };
      }
    } catch (e) {}
  }

  const initial = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    updatedBy: getCurrentUserEmail_(),
    driveFolderId: rootFolder.getId(),
    attachmentsFolderId: attFolder.getId(),
    spreadsheetId: '',
    spreadsheetUrl: '',
    nextIssueNumber: 1001,
    deletedIssueIds: {},
    issues: [],
  };
  const created = rootFolder.createFile(
    DRIVE_DB_FILENAME,
    JSON.stringify(initial, null, 2),
    MimeType.PLAIN_TEXT
  );
  return { file: created, db: initial };
}

function saveDb_(file, dbObj) {
  dbObj.updatedAt = new Date().toISOString();
  dbObj.updatedBy = getCurrentUserEmail_();
  file.setContent(JSON.stringify(dbObj, null, 2));
}

function ensureAndSyncSpreadsheet_(rootFolder, dbObj) {
  let ss = null;
  if (dbObj.spreadsheetId) {
    try {
      const f = DriveApp.getFileById(dbObj.spreadsheetId);
      if (!f.isTrashed()) {
        ss = SpreadsheetApp.openById(dbObj.spreadsheetId);
      }
    } catch (e) {
      ss = null;
    }
  }

  if (!ss) {
    const iter = rootFolder.getFilesByName(SPREADSHEET_TITLE);
    if (iter.hasNext()) {
      ss = SpreadsheetApp.open(iter.next());
    }
  }

  if (!ss) {
    ss = SpreadsheetApp.create(SPREADSHEET_TITLE);
    const ssFile = DriveApp.getFileById(ss.getId());
    ssFile.moveTo(rootFolder);
  }

  let sheet = ss.getSheetByName(SHEET_TAB_NAME);
  if (!sheet) {
    sheet = ss.getSheets()[0];
    sheet.setName(SHEET_TAB_NAME);
  }

  const issues = (dbObj.issues || []).slice().sort(function (a, b) {
    return Number(b.issueNumber || 0) - Number(a.issueNumber || 0);
  });

  const rows = [SHEET_HEADERS];
  issues.forEach(function (issue) {
    const notes = issue.notes || [];
    const allNotes = notes.length
      ? notes
          .map(function (n) {
            return '[' + (n.createdAt || '') + ' - ' + (n.authorEmail || 'User') + '] ' + n.text;
          })
          .join('\n')
      : 'No notes yet';
    const latestNote = notes.length ? notes[notes.length - 1].text : '';
    const filesText = (issue.attachments || []).length
      ? issue.attachments
          .map(function (a) {
            return a.name + (a.webViewLink ? ' (' + a.webViewLink + ')' : '');
          })
          .join('\n')
      : 'None';

    rows.push([
      issue.issueCode || '',
      issue.platform || 'Website',
      issue.status || 'Open',
      issue.description || '',
      allNotes,
      latestNote,
      issue.evidenceLink || '',
      filesText,
      issue.createdByEmail || '',
      issue.createdAt || '',
      issue.updatedAt || '',
    ]);
  });

  sheet.clearContents();
  sheet.getRange(1, 1, rows.length, SHEET_HEADERS.length).setValues(rows);
  sheet.setFrozenRows(1);
  sheet
    .getRange(1, 1, 1, SHEET_HEADERS.length)
    .setBackground('#12233D')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold');
  sheet.getRange(1, 1, rows.length, SHEET_HEADERS.length).setWrap(true);

  dbObj.spreadsheetId = ss.getId();
  dbObj.spreadsheetUrl = ss.getUrl();
  return { spreadsheetId: ss.getId(), spreadsheetUrl: ss.getUrl() };
}

function gasSyncAll() {
  const email = getCurrentUserEmail_();
  const folders = ensureDriveFolders_();
  const state = readOrInitDb_(folders.rootFolder, folders.attFolder);
  ensureAndSyncSpreadsheet_(folders.rootFolder, state.db);
  saveDb_(state.file, state.db);

  return {
    ok: true,
    signedIn: true,
    user: { email: email, displayName: email, photoUrl: '' },
    spreadsheetId: state.db.spreadsheetId,
    spreadsheetUrl: state.db.spreadsheetUrl,
    lastSyncedAt: state.db.updatedAt,
    issues: state.db.issues || [],
  };
}

function gasCreateIssue(payload) {
  const email = getCurrentUserEmail_();
  const folders = ensureDriveFolders_();
  const state = readOrInitDb_(folders.rootFolder, folders.attFolder);
  const now = new Date().toISOString();

  const uploaded = [];
  (payload.files || []).forEach(function (f) {
    const bytes = Utilities.base64Decode(f.base64);
    const blob = Utilities.newBlob(bytes, f.mimeType || 'application/octet-stream', f.name);
    const driveFile = folders.attFolder.createFile(blob);
    uploaded.push({
      id: Utilities.getUuid(),
      name: f.name,
      mimeType: f.mimeType || 'application/octet-stream',
      size: bytes.length,
      driveFileId: driveFile.getId(),
      webViewLink: driveFile.getUrl(),
      uploadedAt: now,
    });
  });

  const num = Number(state.db.nextIssueNumber || 1001);
  state.db.nextIssueNumber = num + 1;

  const issue = {
    id: Utilities.getUuid(),
    issueCode: 'CDK-' + num,
    issueNumber: num,
    platform: payload.platform === 'Mobile App' ? 'Mobile App' : 'Website',
    description: String(payload.description || '').trim(),
    evidenceLink: String(payload.evidenceLink || '').trim(),
    status: 'Open',
    attachments: uploaded,
    notes: [],
    createdByEmail: email,
    createdByName: email,
    createdAt: now,
    updatedAt: now,
    statusUpdatedAt: now,
  };

  state.db.issues.unshift(issue);
  ensureAndSyncSpreadsheet_(folders.rootFolder, state.db);
  saveDb_(state.file, state.db);

  return {
    ok: true,
    issue: issue,
    issues: state.db.issues,
    spreadsheetUrl: state.db.spreadsheetUrl,
    syncedAt: state.db.updatedAt,
  };
}

function gasUpdateIssueStatus(issueId, newStatus) {
  const folders = ensureDriveFolders_();
  const state = readOrInitDb_(folders.rootFolder, folders.attFolder);
  const now = new Date().toISOString();

  const target = (state.db.issues || []).find(function (i) {
    return i.id === issueId;
  });
  if (!target) throw new Error('Issue not found');

  target.status = newStatus;
  target.updatedAt = now;
  target.statusUpdatedAt = now;

  ensureAndSyncSpreadsheet_(folders.rootFolder, state.db);
  saveDb_(state.file, state.db);

  return {
    ok: true,
    issue: target,
    issues: state.db.issues,
    spreadsheetUrl: state.db.spreadsheetUrl,
    syncedAt: state.db.updatedAt,
  };
}

function gasUpdateIssuePlatform(issueId, newPlatform) {
  const folders = ensureDriveFolders_();
  const state = readOrInitDb_(folders.rootFolder, folders.attFolder);
  const now = new Date().toISOString();

  const target = (state.db.issues || []).find(function (i) {
    return i.id === issueId;
  });
  if (!target) throw new Error('Issue not found');

  target.platform = newPlatform === 'Mobile App' ? 'Mobile App' : 'Website';
  target.updatedAt = now;

  ensureAndSyncSpreadsheet_(folders.rootFolder, state.db);
  saveDb_(state.file, state.db);

  return {
    ok: true,
    issue: target,
    issues: state.db.issues,
    spreadsheetUrl: state.db.spreadsheetUrl,
    syncedAt: state.db.updatedAt,
  };
}

function gasAddIssueNote(issueId, noteText) {
  const email = getCurrentUserEmail_();
  const folders = ensureDriveFolders_();
  const state = readOrInitDb_(folders.rootFolder, folders.attFolder);
  const now = new Date().toISOString();

  const target = (state.db.issues || []).find(function (i) {
    return i.id === issueId;
  });
  if (!target) throw new Error('Issue not found');

  target.notes = target.notes || [];
  target.notes.push({
    id: Utilities.getUuid(),
    text: String(noteText || '').trim(),
    authorEmail: email,
    authorName: email,
    createdAt: now,
  });
  target.updatedAt = now;

  ensureAndSyncSpreadsheet_(folders.rootFolder, state.db);
  saveDb_(state.file, state.db);

  return {
    ok: true,
    issue: target,
    issues: state.db.issues,
    spreadsheetUrl: state.db.spreadsheetUrl,
    syncedAt: state.db.updatedAt,
  };
}
