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

function findNewestDbFileGlobal_() {
  const iter = DriveApp.getFilesByName(DRIVE_DB_FILENAME);
  let best = null;
  let bestMs = -1;
  while (iter.hasNext()) {
    const f = iter.next();
    if (f.isTrashed()) continue;
    const ms = f.getLastUpdated() ? f.getLastUpdated().getTime() : 0;
    if (ms > bestMs) {
      best = f;
      bestMs = ms;
    }
  }
  return best;
}

function ensureDriveFolders_() {
  const activeDb = findNewestDbFileGlobal_();
  let rootFolder = null;
  if (activeDb) {
    const parents = activeDb.getParents();
    if (parents.hasNext()) {
      rootFolder = parents.next();
    }
  }
  if (!rootFolder) {
    const rootIter = DriveApp.getFoldersByName(DRIVE_ROOT_FOLDER_NAME);
    rootFolder = rootIter.hasNext()
      ? rootIter.next()
      : DriveApp.createFolder(DRIVE_ROOT_FOLDER_NAME);
  }

  const attIter = rootFolder.getFoldersByName(DRIVE_ATTACHMENTS_FOLDER_NAME);
  const attFolder = attIter.hasNext()
    ? attIter.next()
    : rootFolder.createFolder(DRIVE_ATTACHMENTS_FOLDER_NAME);

  return { rootFolder, attFolder, activeDb };
}

function readOrInitDb_(rootFolder, attFolder) {
  const globalDb = findNewestDbFileGlobal_();
  const files = rootFolder.getFilesByName(DRIVE_DB_FILENAME);
  const file = globalDb || (files.hasNext() ? files.next() : null);
  if (file) {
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

function gasUpdateIssueDescription(issueId, newDescription) {
  var cleanDesc = String(newDescription || '').trim();
  if (!cleanDesc) throw new Error('Issue description cannot be empty.');
  const folders = ensureDriveFolders_();
  const state = readOrInitDb_(folders.rootFolder, folders.attFolder);
  const now = new Date().toISOString();

  const target = (state.db.issues || []).find(function (i) {
    return i.id === issueId;
  });
  if (!target) throw new Error('Issue not found');

  target.description = cleanDesc;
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

function scrubSequentialNumberPrefix_(input) {
  var s = String(input || '').trim();
  var pattern = /^(?:[-*•]\s*)?(?:(?:issue|ticket|item|bug|problem)\s*#?\s*\d+\s*[:.)\-–—]+\s*|#\s*\d+\s*[:.)\-–—]*\s*|\(\s*\d+\s*\)\s*[:.\-–—]*\s*|\[\s*\d+\s*\]\s*[:.\-–—]*\s*|\d+\s*(?:[.):\-–—]+)\s*)/i;
  while (pattern.test(s)) {
    s = s.replace(pattern, '').trim();
  }
  return s.trim();
}

function invokeGeminiJsonGas_(oauthToken, bodyObj) {
  if (bodyObj.generationConfig && bodyObj.generationConfig.temperature !== undefined) {
    delete bodyObj.generationConfig.temperature;
  }
  var models = [
    'gemini-flash-latest',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite',
    'gemini-4-hydrogen',
    'gemini-2.5-flash'
  ];
  var lastCode = 0;
  var lastText = '';
  for (var i = 0; i < models.length; i++) {
    var resp = UrlFetchApp.fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + models[i] + ':generateContent',
      {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + oauthToken },
        payload: JSON.stringify(bodyObj),
        muteHttpExceptions: true
      }
    );
    lastCode = resp.getResponseCode();
    lastText = resp.getContentText();
    if (lastCode === 404 || lastCode === 400) continue;
    if (lastCode >= 200 && lastCode < 300) {
      var decoded = JSON.parse(lastText);
      var parts = (((decoded.candidates || [])[0] || {}).content || {}).parts || [];
      var chosen = '';
      for (var j = parts.length - 1; j >= 0; j--) {
        if (parts[j] && parts[j].thought !== true && parts[j].text) {
          chosen = String(parts[j].text).trim();
          break;
        }
      }
      if (!chosen && parts.length) chosen = String(parts[parts.length - 1].text || '{}').trim();
      chosen = chosen.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      var fb = chosen.indexOf('{');
      var lb = chosen.lastIndexOf('}');
      if (fb >= 0 && lb > fb) chosen = chosen.slice(fb, lb + 1);
      return JSON.parse(chosen || '{}');
    }
    throw new Error('Gemini API error (' + lastCode + '): ' + lastText);
  }
  throw new Error('Gemini API error (' + lastCode + '): ' + lastText);
}

function gasParseMultiIssues(rawText, defaultPlatform) {
  var cleaned = String(rawText || '').trim();
  if (!cleaned) throw new Error('Please describe one or more issues to parse.');
  var defPlat = defaultPlatform === 'Mobile App' ? 'Mobile App' : 'Website';
  var oauthToken = ScriptApp.getOAuthToken();

  var systemPrompt =
    'You are an expert CDK dealership software issue triage parser.\n' +
    'Split the user input into separate, distinct issue tickets.\n' +
    '1. Extract each distinct issue from paragraphs, bullet points, or sequentially numbered lists ("1. ... 2. ...", "1) ... 2) ...", "#1: ...", "Issue 1 - ...").\n' +
    '2. CRITICAL: Completely scrub all leading sequential numbers, bullets, and issue-index labels from the start of every ticket description while preserving genuine technical numbers (like 404 or 2026).\n' +
    '3. Set platform to "Mobile App" or "Website" (default "' + defPlat + '").\n' +
    '4. Set evidenceLink to any URL tied to that issue, or "".';

  var bodyObj = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: cleaned }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          tickets: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                description: { type: 'STRING' },
                platform: { type: 'STRING', enum: ['Website', 'Mobile App'] },
                evidenceLink: { type: 'STRING' }
              },
              required: ['description', 'platform']
            }
          }
        },
        required: ['tickets']
      }
    }
  };

  var parsed = invokeGeminiJsonGas_(oauthToken, bodyObj);
  var tickets = (parsed.tickets || [])
    .map(function (t) {
      return {
        description: scrubSequentialNumberPrefix_(t.description),
        platform: t.platform === 'Mobile App' ? 'Mobile App' : (t.platform === 'Website' ? 'Website' : defPlat),
        evidenceLink: String(t.evidenceLink || '').trim()
      };
    })
    .filter(function (t) {
      return t.description.length > 0;
    });

  return { ok: true, tickets: tickets };
}

function gasCreateBatchIssues(payload) {
  var email = getCurrentUserEmail_();
  var folders = ensureDriveFolders_();
  var state = readOrInitDb_(folders.rootFolder, folders.attFolder);
  var nowMs = Date.now();

  var uploaded = [];
  (payload.files || []).forEach(function (f) {
    var bytes = Utilities.base64Decode(f.base64);
    var blob = Utilities.newBlob(bytes, f.mimeType || 'application/octet-stream', f.name);
    var driveFile = folders.attFolder.createFile(blob);
    uploaded.push({
      id: Utilities.getUuid(),
      name: f.name,
      mimeType: f.mimeType || 'application/octet-stream',
      size: bytes.length,
      driveFileId: driveFile.getId(),
      webViewLink: driveFile.getUrl(),
      uploadedAt: new Date(nowMs).toISOString(),
    });
  });

  var nextNum = Number(state.db.nextIssueNumber || 1001);
  var createdIssues = [];
  (payload.tickets || []).forEach(function (t, idx) {
    var cleanDesc = scrubSequentialNumberPrefix_(t.description);
    if (!cleanDesc) return;
    var stamp = new Date(nowMs + idx).toISOString();
    var num = nextNum++;
    createdIssues.push({
      id: Utilities.getUuid(),
      issueCode: 'CDK-' + num,
      issueNumber: num,
      platform: t.platform === 'Mobile App' ? 'Mobile App' : 'Website',
      description: cleanDesc,
      evidenceLink: String(t.evidenceLink || payload.evidenceLink || '').trim(),
      status: 'Open',
      attachments: uploaded,
      notes: [],
      createdByEmail: email,
      createdByName: email,
      createdAt: stamp,
      updatedAt: stamp,
      statusUpdatedAt: stamp,
    });
  });

  state.db.nextIssueNumber = nextNum;
  for (var i = 0; i < createdIssues.length; i++) {
    state.db.issues.unshift(createdIssues[i]);
  }
  ensureAndSyncSpreadsheet_(folders.rootFolder, state.db);
  saveDb_(state.file, state.db);

  return {
    ok: true,
    createdIssues: createdIssues,
    issue: createdIssues[createdIssues.length - 1] || null,
    issues: state.db.issues,
    spreadsheetUrl: state.db.spreadsheetUrl,
    syncedAt: state.db.updatedAt,
  };
}

function gasGenerateGeminiInsights(payload) {
  var folders = ensureDriveFolders_();
  var state = readOrInitDb_(folders.rootFolder, folders.attFolder);
  var platformScope = (payload && payload.platformScope) || 'All Platforms';
  var includeResolved = Boolean(payload && payload.includeResolved);

  var scoped = (state.db.issues || []).filter(function (iss) {
    if (!includeResolved && iss.status === 'Resolved') return false;
    if (platformScope === 'Website' && iss.platform !== 'Website') return false;
    if (platformScope === 'Mobile App' && iss.platform !== 'Mobile App') return false;
    return true;
  });

  if (!scoped.length) {
    throw new Error('No matching CDK issues found for ' + platformScope + '.');
  }

  var oauthToken = ScriptApp.getOAuthToken();
  var systemPrompt =
    'You are a Principal Automotive CRM Systems Architect, Staff Full-Stack Debugger, and Enterprise UX Director.\n' +
    'CRITICAL CONTEXT: CDK is an automotive CRM application used across MULTIPLE dealership locations (rooftops) in the Preston Automotive Group of Dealerships.\n' +
    'Summarize the reported CDK issues, uncover causal links across Website & Mobile App, hypothesize the coding changes that will most quickly solve the CDK app issues, and suggest core application UI methodology for a more functional multi-location CDK CRM app.';

  var serialized = scoped
    .map(function (iss) {
      var notes = (iss.notes || [])
        .map(function (n) { return (n.authorEmail || 'User') + ': ' + n.text; })
        .join(' | ') || 'None';
      return '- ' + iss.issueCode + ' | CDK ' + iss.platform + ' | Status: ' + iss.status + '\n  Description: ' + iss.description + '\n  Notes: ' + notes;
    })
    .join('\n\n');

  var bodyObj = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: 'Analyze these ' + scoped.length + ' CDK CRM issues (' + platformScope + ') across Preston Automotive Group:\n\n' + serialized }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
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
                multiLocationImpact: { type: 'STRING' }
              },
              required: ['clusterTitle', 'relatedIssueCodes', 'affectedPlatforms', 'rootCauseAnalysis', 'multiLocationImpact']
            }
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
                recommendedCodeChange: { type: 'STRING' }
              },
              required: ['priorityRank', 'changeTitle', 'speedCategory', 'resolvesIssueCodes', 'technicalHypothesis', 'recommendedCodeChange']
            }
          },
          coreUiMethodology: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                principleTitle: { type: 'STRING' },
                targetWorkflow: { type: 'STRING' },
                currentPainPoint: { type: 'STRING' },
                recommendedMethodology: { type: 'STRING' }
              },
              required: ['principleTitle', 'targetWorkflow', 'currentPainPoint', 'recommendedMethodology']
            }
          }
        },
        required: ['executiveSummary', 'prestonOperationalImpact', 'causalLinks', 'quickestCodingChanges', 'coreUiMethodology']
      }
    }
  };

  var parsed = invokeGeminiJsonGas_(oauthToken, bodyObj);
  parsed.generatedAt = new Date().toISOString();
  parsed.analyzedIssueCount = scoped.length;
  parsed.platformScope = platformScope;

  state.db.latestInsights = parsed;
  saveDb_(state.file, state.db);

  return {
    ok: true,
    report: parsed,
    latestInsights: parsed,
    issues: state.db.issues,
    syncedAt: state.db.updatedAt
  };
}


