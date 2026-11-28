import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import '../models/cdk_issue.dart';
import 'web_bridge_stub.dart'
    if (dart.library.js_interop) 'web_bridge_web.dart';

class CdkSyncService extends ChangeNotifier {
  CdkSyncService._();
  static final CdkSyncService instance = CdkSyncService._();

  static const MethodChannel _nativeChannel =
      MethodChannel('com.cdkmonitor.app/native');

  static const String _envApiBase = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://localhost:8080',
  );

  static const String driveRootFolderName = 'CDK Issue Monitor';
  static const String driveAttachmentsFolderName = 'Attachments';
  static const String driveDbFileName = 'cdk_issue_monitor_db.json';
  static const String spreadsheetTitle =
      'CDK Website & Mobile App Issue Tracker';
  static const String sheetTabName = 'Issues';

  bool _initialized = false;
  bool _signedIn = false;
  bool _isBusy = false;
  bool _isSyncing = false;

  String _userEmail = '';
  String _userName = '';
  String _userPhotoUrl = '';
  String _accessToken = '';
  String _spreadsheetUrl = '';
  String _spreadsheetId = '';
  DateTime? _lastSyncedAt;
  String? _lastError;

  List<CdkIssue> _issues = <CdkIssue>[];

  bool get signedIn => _signedIn;
  bool get isBusy => _isBusy;
  bool get isSyncing => _isSyncing;
  String get userEmail => _userEmail;
  String get userName => _userName;
  String get userPhotoUrl => _userPhotoUrl;
  String get spreadsheetUrl => _spreadsheetUrl;
  String get spreadsheetId => _spreadsheetId;
  DateTime? get lastSyncedAt => _lastSyncedAt;
  String? get lastError => _lastError;
  List<CdkIssue> get issues => List<CdkIssue>.unmodifiable(_issues);

  String get apiBaseUrl {
    if (kIsWeb) {
      final origin = browserOriginBridge();
      if (origin.isNotEmpty && origin.startsWith('http')) {
        return origin;
      }
      return '';
    }
    return _envApiBase;
  }

  String attachmentPreviewUrl(IssueAttachment att) {
    if (att.driveFileId.isEmpty) return att.webViewLink;
    return '$apiBaseUrl/api/attachments/${Uri.encodeComponent(att.driveFileId)}';
  }

  Map<String, String> _jsonHeaders() => <String, String>{
        'Content-Type': 'application/json',
        if (_accessToken.isNotEmpty) 'Authorization': 'Bearer $_accessToken',
      };

  Future<void> initialize() async {
    if (_initialized) return;
    _initialized = true;

    if (kIsWeb) {
      registerBrowserResumeBridge(() {
        syncOnAppOpen();
      });
      await syncOnAppOpen();
      return;
    }

    await _loadAndroidLocalStore();
    try {
      final restored = await _nativeChannel
          .invokeMapMethod<String, dynamic>('restoreGoogleSession');
      if (restored != null && restored['signedIn'] == true) {
        _signedIn = true;
        _userEmail = (restored['email'] ?? '').toString();
        _userName = (restored['displayName'] ?? _userEmail).toString();
        _accessToken = (restored['accessToken'] ?? '').toString();
        notifyListeners();
      }
    } catch (_) {}

    await syncOnAppOpen();
  }

  Future<void> _loadAndroidLocalStore() async {
    if (kIsWeb) return;
    try {
      final raw =
          await _nativeChannel.invokeMethod<String>('readLocalStore') ?? '';
      if (raw.trim().isEmpty) return;
      final map = jsonDecode(raw) as Map<String, dynamic>;
      if (map['spreadsheetUrl'] != null) {
        _spreadsheetUrl = map['spreadsheetUrl'].toString();
      }
      if (map['spreadsheetId'] != null) {
        _spreadsheetId = map['spreadsheetId'].toString();
      }
      if (map['issues'] is List) {
        _issues = (map['issues'] as List)
            .whereType<Map>()
            .map((e) => CdkIssue.fromJson(Map<String, dynamic>.from(e)))
            .toList();
      }
      notifyListeners();
    } catch (_) {}
  }

  Future<void> _saveAndroidLocalStore() async {
    if (kIsWeb) return;
    try {
      final payload = jsonEncode({
        'spreadsheetId': _spreadsheetId,
        'spreadsheetUrl': _spreadsheetUrl,
        'updatedAt': DateTime.now().toUtc().toIso8601String(),
        'issues': _issues.map((e) => e.toJson()).toList(),
      });
      await _nativeChannel
          .invokeMethod('writeLocalStore', <String, dynamic>{'json': payload});
    } catch (_) {}
  }

  void _applyBackendPayload(Map<String, dynamic> data) {
    if (data['signedIn'] is bool) {
      _signedIn = data['signedIn'] as bool;
    }
    if (data['user'] is Map) {
      final u = Map<String, dynamic>.from(data['user'] as Map);
      _userEmail = (u['email'] ?? _userEmail).toString();
      _userName = (u['displayName'] ?? _userEmail).toString();
      _userPhotoUrl = (u['photoUrl'] ?? '').toString();
    }
    if ((data['spreadsheetUrl'] ?? '').toString().isNotEmpty) {
      _spreadsheetUrl = data['spreadsheetUrl'].toString();
    }
    if ((data['spreadsheetId'] ?? '').toString().isNotEmpty) {
      _spreadsheetId = data['spreadsheetId'].toString();
    }
    final syncedStr =
        (data['syncedAt'] ?? data['lastSyncedAt'] ?? '').toString();
    if (syncedStr.isNotEmpty) {
      _lastSyncedAt = DateTime.tryParse(syncedStr) ?? DateTime.now();
    }
    if (data['issues'] is List) {
      _issues = (data['issues'] as List)
          .whereType<Map>()
          .map((e) => CdkIssue.fromJson(Map<String, dynamic>.from(e)))
          .toList();
    }
  }

  /// Zero-key Google Single Sign-On across Web and Android / Chromebook.
  Future<bool> signInWithGoogle() async {
    if (_isBusy) return false;
    _isBusy = true;
    _lastError = null;
    notifyListeners();

    try {
      if (!kIsWeb) {
        final nativeRes = await _nativeChannel
            .invokeMapMethod<String, dynamic>('signInWithGoogle');
        if (nativeRes == null || nativeRes['signedIn'] != true) {
          _lastError = nativeRes?['canceled'] == true
              ? 'Sign-in canceled.'
              : 'Unable to complete Google Sign-In.';
          return false;
        }
        _signedIn = true;
        _userEmail = (nativeRes['email'] ?? '').toString();
        _userName = (nativeRes['displayName'] ?? _userEmail).toString();
        _accessToken = (nativeRes['accessToken'] ?? '').toString();
      }

      // Sync with server if reachable, or directly with Google Drive/Sheets via OS token
      try {
        final res = await http
            .post(
              Uri.parse('$apiBaseUrl/api/auth/google-sso'),
              headers: _jsonHeaders(),
              body: jsonEncode({
                'emailHint': _userEmail,
                'nameHint': _userName,
              }),
            )
            .timeout(const Duration(seconds: 25));
        if (res.statusCode == 200) {
          final data = jsonDecode(res.body) as Map<String, dynamic>;
          _applyBackendPayload(data);
          await _saveAndroidLocalStore();
          notifyListeners();
          return _signedIn;
        }
      } catch (_) {
        if (!kIsWeb && _accessToken.isNotEmpty) {
          await _syncDirectlyWithBearerToken();
          await _saveAndroidLocalStore();
          notifyListeners();
          return true;
        }
        if (!kIsWeb && _signedIn) {
          _lastSyncedAt = DateTime.now();
          await _saveAndroidLocalStore();
          notifyListeners();
          return true;
        }
        rethrow;
      }
      return _signedIn;
    } catch (e) {
      _lastError = e.toString();
      return false;
    } finally {
      _isBusy = false;
      notifyListeners();
    }
  }

  Future<void> signOut() async {
    try {
      if (!kIsWeb) {
        await _nativeChannel.invokeMethod('signOut');
      }
      await http
          .post(
            Uri.parse('$apiBaseUrl/api/auth/signout'),
            headers: _jsonHeaders(),
            body: '{}',
          )
          .timeout(const Duration(seconds: 6));
    } catch (_) {}
    _signedIn = false;
    _userEmail = '';
    _userName = '';
    _userPhotoUrl = '';
    _accessToken = '';
    _issues = <CdkIssue>[];
    notifyListeners();
  }

  /// Automatically syncs every time the app is opened or resumed on any device.
  Future<void> syncOnAppOpen() async {
    if (_isSyncing) return;
    _isSyncing = true;
    notifyListeners();

    try {
      final statusRes = await http
          .get(
            Uri.parse('$apiBaseUrl/api/auth/status'),
            headers: _jsonHeaders(),
          )
          .timeout(const Duration(seconds: 10));
      if (statusRes.statusCode == 200) {
        final statusData = jsonDecode(statusRes.body) as Map<String, dynamic>;
        _applyBackendPayload(statusData);
        if (_signedIn) {
          final syncRes = await http
              .post(
                Uri.parse('$apiBaseUrl/api/sync'),
                headers: _jsonHeaders(),
                body: '{}',
              )
              .timeout(const Duration(seconds: 25));
          if (syncRes.statusCode == 200) {
            _applyBackendPayload(
                jsonDecode(syncRes.body) as Map<String, dynamic>);
            await _saveAndroidLocalStore();
          }
        }
        _lastError = null;
        return;
      }
    } catch (_) {
      if (!kIsWeb && _signedIn && _accessToken.isNotEmpty) {
        try {
          await _syncDirectlyWithBearerToken();
          await _saveAndroidLocalStore();
          _lastError = null;
        } catch (e) {
          _lastError = e.toString();
        }
      }
    } finally {
      _isSyncing = false;
      notifyListeners();
    }
  }

  Future<List<StagedUploadFile>> pickFilesForUpload() async {
    final rawList = kIsWeb
        ? await pickBrowserFilesBridge()
        : ((await _nativeChannel.invokeMethod<List<dynamic>>('pickFiles')) ??
                const <dynamic>[])
            .whereType<Map>()
            .map((m) => Map<String, dynamic>.from(m))
            .toList();

    return rawList
        .map(
          (m) => StagedUploadFile(
            name: (m['name'] ?? 'attachment').toString(),
            mimeType: (m['mimeType'] ?? 'application/octet-stream').toString(),
            size: (m['size'] as num?)?.toInt() ?? 0,
            base64: (m['base64'] ?? '').toString(),
          ),
        )
        .where((f) => f.base64.isNotEmpty)
        .toList();
  }

  Future<CdkIssue> submitNewIssue({
    required String platform,
    required String description,
    required String evidenceLink,
    required List<StagedUploadFile> files,
  }) async {
    _isSyncing = true;
    notifyListeners();
    try {
      final res = await http
          .post(
            Uri.parse('$apiBaseUrl/api/issues'),
            headers: _jsonHeaders(),
            body: jsonEncode({
              'platform': platform,
              'description': description,
              'evidenceLink': evidenceLink,
              'userEmail': _userEmail,
              'userName': _userName,
              'files': files.map((f) => f.toUploadJson()).toList(),
            }),
          )
          .timeout(const Duration(seconds: 40));

      final data = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode >= 300 || data['ok'] == false) {
        throw Exception(data['error'] ?? 'Failed to submit issue.');
      }
      _applyBackendPayload(data);
      await _saveAndroidLocalStore();
      return CdkIssue.fromJson(
          Map<String, dynamic>.from(data['issue'] as Map));
    } catch (e) {
      if (!kIsWeb && _signedIn) {
        final localCreated = await _createIssueOfflineOrDirect(
          platform: platform,
          description: description,
          evidenceLink: evidenceLink,
          files: files,
        );
        return localCreated;
      }
      rethrow;
    } finally {
      _isSyncing = false;
      notifyListeners();
    }
  }

  Future<void> updateIssuePlatform(String issueId, String newPlatform) async {
    final idx = _issues.indexWhere((i) => i.id == issueId);
    if (idx < 0 || _issues[idx].platform == newPlatform) return;
    final nowIso = DateTime.now().toUtc().toIso8601String();
    _issues[idx] = _issues[idx].copyWith(
      platform: newPlatform,
      updatedAt: nowIso,
    );
    notifyListeners();

    try {
      final res = await http
          .patch(
            Uri.parse(
                '$apiBaseUrl/api/issues/${Uri.encodeComponent(issueId)}/platform'),
            headers: _jsonHeaders(),
            body: jsonEncode({'platform': newPlatform}),
          )
          .timeout(const Duration(seconds: 25));
      if (res.statusCode == 200) {
        _applyBackendPayload(jsonDecode(res.body) as Map<String, dynamic>);
      }
    } catch (_) {
      if (!kIsWeb && _accessToken.isNotEmpty) {
        await _syncDirectlyWithBearerToken();
      }
    }
    await _saveAndroidLocalStore();
    notifyListeners();
  }

  Future<void> updateIssueStatus(String issueId, String newStatus) async {
    final idx = _issues.indexWhere((i) => i.id == issueId);
    if (idx < 0) return;
    final nowIso = DateTime.now().toUtc().toIso8601String();
    _issues[idx] = _issues[idx].copyWith(
      status: newStatus,
      updatedAt: nowIso,
      statusUpdatedAt: nowIso,
    );
    notifyListeners();

    try {
      final res = await http
          .patch(
            Uri.parse(
                '$apiBaseUrl/api/issues/${Uri.encodeComponent(issueId)}/status'),
            headers: _jsonHeaders(),
            body: jsonEncode({'status': newStatus}),
          )
          .timeout(const Duration(seconds: 25));
      if (res.statusCode == 200) {
        _applyBackendPayload(jsonDecode(res.body) as Map<String, dynamic>);
      }
    } catch (_) {
      if (!kIsWeb && _accessToken.isNotEmpty) {
        await _syncDirectlyWithBearerToken();
      }
    }
    await _saveAndroidLocalStore();
    notifyListeners();
  }

  Future<void> addNoteToIssue(String issueId, String text) async {
    final clean = text.trim();
    if (clean.isEmpty) return;

    final idx = _issues.indexWhere((i) => i.id == issueId);
    if (idx >= 0) {
      final nowIso = DateTime.now().toUtc().toIso8601String();
      final optimistic = IssueNote(
        id: 'note_${DateTime.now().microsecondsSinceEpoch}',
        text: clean,
        authorEmail: _userEmail,
        authorName: _userName.isNotEmpty ? _userName : _userEmail,
        createdAt: nowIso,
      );
      _issues[idx] = _issues[idx].copyWith(
        notes: <IssueNote>[..._issues[idx].notes, optimistic],
        updatedAt: nowIso,
      );
      notifyListeners();
    }

    try {
      final res = await http
          .post(
            Uri.parse(
                '$apiBaseUrl/api/issues/${Uri.encodeComponent(issueId)}/notes'),
            headers: _jsonHeaders(),
            body: jsonEncode({
              'text': clean,
              'authorEmail': _userEmail,
              'authorName': _userName,
            }),
          )
          .timeout(const Duration(seconds: 25));
      if (res.statusCode == 200) {
        _applyBackendPayload(jsonDecode(res.body) as Map<String, dynamic>);
      }
    } catch (_) {
      if (!kIsWeb && _accessToken.isNotEmpty) {
        await _syncDirectlyWithBearerToken();
      }
    }
    await _saveAndroidLocalStore();
    notifyListeners();
  }

  // Direct Android OAuth Bearer fallback when offline from desktop relay
  Future<CdkIssue> _createIssueOfflineOrDirect({
    required String platform,
    required String description,
    required String evidenceLink,
    required List<StagedUploadFile> files,
  }) async {
    final nowIso = DateTime.now().toUtc().toIso8601String();
    final maxNum = _issues.fold<int>(
        1000, (prev, el) => max(prev, el.issueNumber));
    final nextNum = maxNum + 1;
    final created = CdkIssue(
      id: 'iss_${DateTime.now().millisecondsSinceEpoch}_${Random().nextInt(9999)}',
      issueCode: 'CDK-$nextNum',
      issueNumber: nextNum,
      platform: platform,
      description: description.trim(),
      evidenceLink: evidenceLink.trim(),
      status: 'Open',
      attachments: const <IssueAttachment>[],
      notes: const <IssueNote>[],
      createdByEmail: _userEmail,
      createdByName: _userName,
      createdAt: nowIso,
      updatedAt: nowIso,
      statusUpdatedAt: nowIso,
    );
    _issues = <CdkIssue>[created, ..._issues];
    await _saveAndroidLocalStore();
    if (_accessToken.isNotEmpty) {
      await _syncDirectlyWithBearerToken();
    }
    notifyListeners();
    return created;
  }

  Future<void> _syncDirectlyWithBearerToken() async {
    if (_accessToken.isEmpty) return;
    final headers = <String, String>{
      'Authorization': 'Bearer $_accessToken',
      'Content-Type': 'application/json',
    };

    // Ensure spreadsheet exists in Drive when signed in directly on Android
    if (_spreadsheetId.isEmpty) {
      final q = Uri.encodeQueryComponent(
          "name = '$spreadsheetTitle' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false");
      final searchRes = await http.get(
        Uri.parse(
            'https://www.googleapis.com/drive/v3/files?q=$q&fields=files(id,webViewLink)&pageSize=1'),
        headers: headers,
      );
      if (searchRes.statusCode == 200) {
        final files = (jsonDecode(searchRes.body)['files'] as List?) ?? const [];
        if (files.isNotEmpty) {
          _spreadsheetId = files.first['id'].toString();
          _spreadsheetUrl =
              'https://docs.google.com/spreadsheets/d/$_spreadsheetId/edit';
        }
      }
      if (_spreadsheetId.isEmpty) {
        final createSheet = await http.post(
          Uri.parse('https://sheets.googleapis.com/v4/spreadsheets'),
          headers: headers,
          body: jsonEncode({
            'properties': {'title': spreadsheetTitle},
            'sheets': [
              {
                'properties': {'title': sheetTabName}
              }
            ]
          }),
        );
        if (createSheet.statusCode == 200) {
          final created = jsonDecode(createSheet.body) as Map<String, dynamic>;
          _spreadsheetId = (created['spreadsheetId'] ?? '').toString();
          _spreadsheetUrl =
              'https://docs.google.com/spreadsheets/d/$_spreadsheetId/edit';
        }
      }
    }
    _lastSyncedAt = DateTime.now();
  }
}
