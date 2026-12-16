import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import '../models/cdk_gemini_insights.dart';
import '../models/cdk_issue.dart';
import 'auth_credentials.dart';
import 'web_bridge_stub.dart'
    if (dart.library.js_interop) 'web_bridge_web.dart';

class _DriveAuthExpiredException implements Exception {
  const _DriveAuthExpiredException();
}

class CdkSyncService extends ChangeNotifier {
  CdkSyncService._();
  static final CdkSyncService instance = CdkSyncService._();

  static const MethodChannel _nativeChannel =
      MethodChannel('com.cdkmonitor.app/native');

  /// Developer-baked Google Cloud OAuth 2.0 Client IDs (so end-users never enter keys).
  static const String embeddedWebClientId = String.fromEnvironment(
    'GOOGLE_WEB_CLIENT_ID',
    defaultValue:
        '950017495663-me7m8thd9sf9mssvcaga1ceqbacf7r0o.apps.googleusercontent.com',
  );
  static const String embeddedDeviceClientId = String.fromEnvironment(
    'GOOGLE_DEVICE_CLIENT_ID',
    defaultValue: '',
  );
  static const String embeddedDeviceClientSecret = String.fromEnvironment(
    'GOOGLE_DEVICE_CLIENT_SECRET',
    defaultValue: '',
  );

  static const String _envApiBase = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: '',
  );

  static const String driveRootFolderName = 'CDK Issue Monitor';
  static const String driveAttachmentsFolderName = 'Attachments';
  static const String driveDbFileName = 'cdk_issue_monitor_db.json';
  static const String spreadsheetTitle =
      'CDK Website & Mobile App Issue Tracker';
  static const String sheetTabName = 'Issues';
  static const String driveScope = 'https://www.googleapis.com/auth/drive.file';
  static const String publicReadDbFileId =
      '1MKANv-OZw0GPFL_Xtr6ch3IV_t5bGuDd';
  static const String publicReadSheetId =
      '18j3oaWsDim-QAJwDHE0_trmJS6olWcD0V5idm9HyAME';

  static const List<String> _sheetHeaders = <String>[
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

  bool _initialized = false;
  bool _signedIn = false;
  bool _isBusy = false;
  bool _isSyncing = false;
  bool _pendingFollowUpSync = false;
  Future<bool>? _activeSyncFuture;
  Future<bool>? _tokenRefreshInFlight;
  Timer? _foregroundPollTimer;

  static const Duration _proactiveTokenRefreshAge = Duration(minutes: 45);

  /// Optional UI callback registered by HomeShell so write actions while signed out
  /// open the dual Username/Password + Google Single Sign-On dialog.
  Future<bool> Function()? interactiveSignInPrompt;

  String _authMethod = ''; // 'google' | 'password' | ''
  String _username = '';
  String _userRole = '';
  String _userEmail = '';
  String _userName = '';
  String _userPhotoUrl = '';
  String _accessToken = '';
  DateTime? _accessTokenMintedAt;
  String _geminiAccessToken = '';
  DateTime? _geminiTokenMintedAt;
  bool _geminiPermissionGranted = false;
  bool _geminiPromptShownThisSession = false;
  bool _sheetsScopeUpgradePromptedThisSession = false;
  String _refreshToken = '';
  String _driveRootFolderId = '';
  String _driveAttFolderId = '';
  String _driveDbFileId = '';
  String _spreadsheetUrl =
      'https://docs.google.com/spreadsheets/d/18j3oaWsDim-QAJwDHE0_trmJS6olWcD0V5idm9HyAME/edit';
  String _spreadsheetId = '18j3oaWsDim-QAJwDHE0_trmJS6olWcD0V5idm9HyAME';
  int _nextIssueNumber = 1001;
  String _lastUsedPlatform = '';
  Map<String, String> _deletedIssueIds = <String, String>{};
  DateTime? _lastSyncedAt;
  String? _lastError;

  List<CdkIssue> _issues = <CdkIssue>[];
  CdkGeminiInsightsReport? _latestInsightsReport;

  bool get signedIn => _signedIn;
  bool get isBusy => _isBusy;
  bool get isSyncing => _isSyncing;
  String get authMethod => _authMethod;
  String get username => _username;
  String get userRole => _userRole;
  bool get isAdmin => _userRole.toLowerCase() == 'admin';
  String get userEmail => _userEmail;
  String get userName => _userName;
  String get userPhotoUrl => _userPhotoUrl;
  String get accountDisplayLabel {
    if (_username.isNotEmpty) {
      return _userRole.isNotEmpty ? '$_username • $_userRole' : _username;
    }
    return _userEmail.isNotEmpty ? _userEmail : 'Signed In';
  }

  String get accountAvatarInitial {
    if (_username.isNotEmpty) return _username[0].toUpperCase();
    if (_userEmail.isNotEmpty) return _userEmail[0].toUpperCase();
    return 'U';
  }

  String get accessToken => _accessToken;
  String get geminiAccessToken => _geminiAccessToken;
  bool get geminiPermissionGranted => _geminiPermissionGranted;
  bool get shouldShowStartupGeminiPermissionPrompt =>
      _signedIn &&
      _authMethod != 'password' &&
      !_geminiPermissionGranted &&
      !_geminiPromptShownThisSession;
  String get spreadsheetUrl => _spreadsheetUrl;
  String get spreadsheetId => _spreadsheetId;
  DateTime? get lastSyncedAt => _lastSyncedAt;
  String? get lastError => _lastError;
  List<CdkIssue> get issues => List<CdkIssue>.unmodifiable(_issues);
  CdkGeminiInsightsReport? get latestInsightsReport => _latestInsightsReport;

  bool get _isAccessTokenStale =>
      _accessToken.isEmpty ||
      _accessTokenMintedAt == null ||
      DateTime.now().difference(_accessTokenMintedAt!) >=
          _proactiveTokenRefreshAge;

  bool get _isGeminiTokenStale =>
      _geminiAccessToken.isEmpty ||
      _geminiTokenMintedAt == null ||
      DateTime.now().difference(_geminiTokenMintedAt!) >=
          _proactiveTokenRefreshAge;

  void markGeminiPromptShown() {
    _geminiPromptShownThisSession = true;
    notifyListeners();
  }

  /// Defaults to the target platform chosen on the most recent issue (or saved preference).
  String get defaultNextPlatform {
    if (_issues.isNotEmpty) {
      return _issues.first.platform;
    }
    if (_lastUsedPlatform == 'Mobile App' || _lastUsedPlatform == 'Website') {
      return _lastUsedPlatform;
    }
    return 'Website';
  }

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
    if (att.webViewLink.isNotEmpty) return att.webViewLink;
    if (att.driveFileId.isNotEmpty) {
      return 'https://drive.google.com/file/d/${att.driveFileId}/view';
    }
    return '';
  }

  Map<String, String> _jsonHeaders() => <String, String>{
        'Content-Type': 'application/json',
        if (_accessToken.isNotEmpty) 'Authorization': 'Bearer $_accessToken',
      };

  void _restoreWebPersistentAuthSession() {
    if (!kIsWeb) return;
    final saved = readWebAuthSessionBridge();
    if (saved == null) return;
    final wasSignedIn = saved['signedIn'] == true ||
        (saved['userEmail'] ?? '').toString().trim().isNotEmpty ||
        (saved['username'] ?? '').toString().trim().isNotEmpty;
    if (wasSignedIn) {
      _signedIn = true;
      _authMethod = (saved['authMethod'] ?? '').toString();
      _username = (saved['username'] ?? '').toString();
      _userRole = (saved['userRole'] ?? '').toString();
      _userEmail = (saved['userEmail'] ?? _userEmail).toString();
      _userName = (saved['userName'] ?? (_username.isNotEmpty ? _username : _userEmail)).toString();
      _userPhotoUrl = (saved['userPhotoUrl'] ?? '').toString();
      _geminiPermissionGranted = saved['geminiPermissionGranted'] == true;
      notifyListeners();
    }
  }

  void _persistWebAuthSession() {
    if (!kIsWeb) return;
    if (!_signedIn) {
      writeWebAuthSessionBridge(null);
      return;
    }
    writeWebAuthSessionBridge(<String, dynamic>{
      'signedIn': true,
      'authMethod': _authMethod,
      'username': _username,
      'userRole': _userRole,
      'userEmail': _userEmail,
      'userName': _userName,
      'userPhotoUrl': _userPhotoUrl,
      'geminiPermissionGranted': _geminiPermissionGranted,
      'updatedAt': DateTime.now().toUtc().toIso8601String(),
    });
  }

  Future<void> initialize() async {
    if (_initialized) return;
    _initialized = true;

    if (kIsWeb) {
      _restoreWebPersistentAuthSession();
      registerBrowserResumeBridge(() {
        onAppResumed();
      });
      await syncOnAppOpen(pushAfterMerge: _signedIn);
      _startForegroundPolling();
      return;
    }

    await _loadAndroidLocalStore();
    await _ensureFreshDriveAccessToken(forceInvalidate: false);
    await syncOnAppOpen(pushAfterMerge: _signedIn && _accessToken.isNotEmpty);
    _startForegroundPolling();
  }

  /// Called whenever the Android/Web app returns to the foreground after sleeping.
  /// Keeps the user signed in indefinitely and silently refreshes stale OAuth tokens.
  Future<void> onAppResumed() async {
    if (!kIsWeb && _signedIn && _isAccessTokenStale) {
      await _ensureFreshDriveAccessToken(forceInvalidate: _accessToken.isNotEmpty);
    }
    if (!_isSyncing && !_isBusy) {
      await syncOnAppOpen(pushAfterMerge: _signedIn && _accessToken.isNotEmpty);
    }
  }

  void _startForegroundPolling() {
    _foregroundPollTimer?.cancel();
    _foregroundPollTimer = Timer.periodic(const Duration(seconds: 25), (_) async {
      if (_isSyncing || _isBusy) return;
      if (!kIsWeb && _signedIn && _isAccessTokenStale) {
        await _ensureFreshDriveAccessToken(
          forceInvalidate: _accessToken.isNotEmpty,
        );
      }
      await syncOnAppOpen(pushAfterMerge: false);
    });
  }

  /// Single-flight silent OAuth access token refresh for the signed-in Google account.
  /// Never logs the user out even if the device is temporarily offline.
  Future<bool> _ensureFreshDriveAccessToken({bool forceInvalidate = false}) async {
    if (kIsWeb) return _signedIn;
    if (!forceInvalidate && !_isAccessTokenStale) {
      return true;
    }
    if (_tokenRefreshInFlight != null) {
      return _tokenRefreshInFlight!;
    }
    final tokenToClear =
        (forceInvalidate || _isAccessTokenStale) && _accessToken.isNotEmpty
            ? _accessToken
            : null;
    final fut = _restoreOrRefreshNativeToken(invalidateToken: tokenToClear);
    _tokenRefreshInFlight = fut;
    try {
      return await fut;
    } finally {
      if (identical(_tokenRefreshInFlight, fut)) {
        _tokenRefreshInFlight = null;
      }
    }
  }

  Future<bool> _restoreOrRefreshNativeToken({String? invalidateToken}) async {
    if (kIsWeb) return _signedIn && _accessToken.isNotEmpty;

    // 1. Try native OS GoogleAuthUtil token restore/refresh
    try {
      final restored = await _nativeChannel.invokeMapMethod<String, dynamic>(
        'restoreGoogleSession',
        <String, dynamic>{'invalidateToken': invalidateToken},
      );
      if (restored != null) {
        if (restored['signedIn'] == true) {
          _signedIn = true;
          final method = (restored['authMethod'] ?? '').toString().trim();
          final uname = (restored['username'] ?? '').toString().trim();
          final role = (restored['role'] ?? '').toString().trim();
          final em = (restored['email'] ?? '').toString().trim();
          final nm = (restored['displayName'] ?? '').toString().trim();
          if (method.isNotEmpty) _authMethod = method;
          if (uname.isNotEmpty) _username = uname;
          if (role.isNotEmpty) _userRole = role;
          if (em.isNotEmpty) _userEmail = em;
          if (nm.isNotEmpty) _userName = nm;
          if (restored['geminiGranted'] == true) {
            _geminiPermissionGranted = true;
          }
          final freshDriveTok = (restored['accessToken'] ?? '').toString();
          if (freshDriveTok.isNotEmpty) {
            _accessToken = freshDriveTok;
            _accessTokenMintedAt = DateTime.now();
            final gemTok = (restored['geminiAccessToken'] ?? '').toString();
            if (gemTok.isNotEmpty) {
              _geminiAccessToken = gemTok;
              _geminiTokenMintedAt = DateTime.now();
              _geminiPermissionGranted = true;
            }
            _lastError = null;
            await _saveAndroidLocalStore();
            notifyListeners();
            return true;
          }
          // Transient offline/network failure or password-only device: keep _signedIn = true!
          notifyListeners();
        }
      }
    } catch (_) {}

    // 2. Try OAuth refresh token if signed in via embedded Device Client ID
    if (_refreshToken.isNotEmpty && embeddedDeviceClientId.isNotEmpty) {
      try {
        final body = <String, String>{
          'client_id': embeddedDeviceClientId,
          'refresh_token': _refreshToken,
          'grant_type': 'refresh_token',
          if (embeddedDeviceClientSecret.isNotEmpty)
            'client_secret': embeddedDeviceClientSecret,
        };
        final res = await http
            .post(
              Uri.parse('https://oauth2.googleapis.com/token'),
              headers: {'Content-Type': 'application/x-www-form-urlencoded'},
              body: body,
            )
            .timeout(const Duration(seconds: 15));
        if (res.statusCode == 200) {
          final data = jsonDecode(res.body) as Map<String, dynamic>;
          final tok = (data['access_token'] ?? '').toString();
          if (tok.isNotEmpty) {
            _accessToken = tok;
            _accessTokenMintedAt = DateTime.now();
            _signedIn = true;
            await _saveAndroidLocalStore();
            notifyListeners();
            return true;
          }
        }
      } catch (_) {}
    }

    return _signedIn && _accessToken.isNotEmpty;
  }

  @visibleForTesting
  void applyLocalStoreMapForTest(Map<String, dynamic> map) {
    _applyLocalStoreMap(map);
  }

  @visibleForTesting
  Map<String, dynamic> buildLocalStoreMapForTest() {
    return _buildLocalStoreMap();
  }

  void _applyLocalStoreMap(Map<String, dynamic> map) {
    _driveRootFolderId = (map['driveFolderId'] ?? '').toString();
    _driveAttFolderId = (map['attachmentsFolderId'] ?? '').toString();
    _driveDbFileId = (map['driveDbFileId'] ?? '').toString();
    final savedSheetId = (map['spreadsheetId'] ?? '').toString();
    final savedSheetUrl = (map['spreadsheetUrl'] ?? '').toString();
    if (savedSheetId.isNotEmpty) _spreadsheetId = savedSheetId;
    if (savedSheetUrl.isNotEmpty) _spreadsheetUrl = savedSheetUrl;
    _refreshToken = (map['refreshToken'] ?? '').toString();
    _authMethod = (map['authMethod'] ?? '').toString();
    _username = (map['username'] ?? '').toString();
    _userRole = (map['userRole'] ?? '').toString();
    _userEmail = (map['userEmail'] ?? '').toString();
    _userName = (map['userName'] ?? '').toString();
    _userPhotoUrl = (map['userPhotoUrl'] ?? '').toString();
    if (map.containsKey('signedIn')) {
      _signedIn = map['signedIn'] == true;
    } else {
      // Backwards-compatible upgrade from older builds: keep existing signed-in users logged in
      _signedIn =
          _userEmail.trim().isNotEmpty || _username.trim().isNotEmpty;
    }
    if (map['geminiPermissionGranted'] == true) {
      _geminiPermissionGranted = true;
    }
    _nextIssueNumber = (map['nextIssueNumber'] as num?)?.toInt() ?? 1001;
    _lastUsedPlatform = (map['lastUsedPlatform'] ?? '').toString();
    if (map['deletedIssueIds'] is Map) {
      _deletedIssueIds = (map['deletedIssueIds'] as Map).map(
        (k, v) => MapEntry(k.toString(), v.toString()),
      );
    }
    if (map['issues'] is List) {
      _issues = (map['issues'] as List)
          .whereType<Map>()
          .map((e) => CdkIssue.fromJson(Map<String, dynamic>.from(e)))
          .toList();
    }
    if (map['latestInsights'] is Map) {
      _latestInsightsReport = CdkGeminiInsightsReport.fromJson(
        Map<String, dynamic>.from(map['latestInsights'] as Map),
      );
    }
  }

  Map<String, dynamic> _buildLocalStoreMap() {
    return <String, dynamic>{
      'signedIn': _signedIn,
      'authMethod': _authMethod,
      'username': _username,
      'userRole': _userRole,
      'driveFolderId': _driveRootFolderId,
      'attachmentsFolderId': _driveAttFolderId,
      'driveDbFileId': _driveDbFileId,
      'spreadsheetId': _spreadsheetId,
      'spreadsheetUrl': _spreadsheetUrl,
      'refreshToken': _refreshToken,
      'userEmail': _userEmail,
      'userName': _userName,
      'userPhotoUrl': _userPhotoUrl,
      'geminiPermissionGranted': _geminiPermissionGranted,
      'nextIssueNumber': _nextIssueNumber,
      'lastUsedPlatform': defaultNextPlatform,
      'deletedIssueIds': _deletedIssueIds,
      'updatedAt': DateTime.now().toUtc().toIso8601String(),
      'issues': _issues.map((e) => e.toJson()).toList(),
      if (_latestInsightsReport != null)
        'latestInsights': _latestInsightsReport!.toJson(),
    };
  }

  Future<void> _loadAndroidLocalStore() async {
    if (kIsWeb) return;
    try {
      final raw =
          await _nativeChannel.invokeMethod<String>('readLocalStore') ?? '';
      if (raw.trim().isEmpty) return;
      final map = jsonDecode(raw) as Map<String, dynamic>;
      _applyLocalStoreMap(map);
      notifyListeners();
    } catch (_) {}
  }

  Future<void> _saveAndroidLocalStore() async {
    if (kIsWeb) {
      _persistWebAuthSession();
      return;
    }
    try {
      final payload = jsonEncode(_buildLocalStoreMap());
      await _nativeChannel
          .invokeMethod('writeLocalStore', <String, dynamic>{'json': payload});
    } catch (_) {}
  }

  /// Signs in using configured Username & Password credentials (e.g. Admin `ObiOnyeador`)
  /// and persists the session indefinitely until manual Sign out or app data deletion.
  Future<bool> signInWithCredentials({
    required String username,
    required String password,
  }) async {
    if (_isBusy) return false;
    _isBusy = true;
    _lastError = null;
    notifyListeners();

    try {
      final verified = verifyLocalAccountCredentials(
        username: username,
        password: password,
      );
      if (verified == null) {
        _lastError = 'Invalid username or password.';
        return false;
      }

      // If connected to a sync backend server, also authenticate the backend session
      if (apiBaseUrl.isNotEmpty) {
        try {
          final res = await http
              .post(
                Uri.parse('$apiBaseUrl/api/auth/password-login'),
                headers: _jsonHeaders(),
                body: jsonEncode({
                  'username': verified.username,
                  'password': password,
                }),
              )
              .timeout(const Duration(seconds: 15));
          if (res.statusCode == 200) {
            final data = jsonDecode(res.body) as Map<String, dynamic>;
            _applyBackendPayload(data);
          }
        } catch (_) {}
      }

      _signedIn = true;
      _authMethod = 'password';
      _username = verified.username;
      _userRole = verified.role;
      _userName = verified.displayName;
      _userEmail = verified.email;
      _userPhotoUrl = '';
      _lastError = null;

      if (!kIsWeb) {
        try {
          final nativeRes = await _nativeChannel.invokeMapMethod<String, dynamic>(
            'savePasswordSession',
            <String, dynamic>{
              'username': verified.username,
              'displayName': verified.displayName,
              'email': verified.email,
              'role': verified.role,
            },
          );
          final tok = (nativeRes?['accessToken'] ?? '').toString();
          if (tok.isNotEmpty) {
            _accessToken = tok;
            _accessTokenMintedAt = DateTime.now();
          }
          final gemTok = (nativeRes?['geminiAccessToken'] ?? '').toString();
          if (gemTok.isNotEmpty) {
            _geminiAccessToken = gemTok;
            _geminiTokenMintedAt = DateTime.now();
            _geminiPermissionGranted = true;
          }
        } catch (_) {}
      }

      _persistWebAuthSession();
      await _saveAndroidLocalStore();
      await syncOnAppOpen(pushAfterMerge: _accessToken.isNotEmpty);
      return true;
    } catch (e) {
      _lastError = e.toString();
      return false;
    } finally {
      _isBusy = false;
      notifyListeners();
    }
  }

  Future<bool> signInWithGoogle() async {
    if (_isBusy) return false;
    _isBusy = true;
    _lastError = null;
    notifyListeners();

    try {
      if (!kIsWeb) {
        final nativeRes = await _nativeChannel
            .invokeMapMethod<String, dynamic>('signInWithGoogle');
        if (nativeRes == null || nativeRes['canceled'] == true) {
          _lastError = 'Sign-in was canceled.';
          return false;
        }

        final tok = (nativeRes['accessToken'] ?? '').toString();
        if (nativeRes['signedIn'] == true && tok.isNotEmpty) {
          _signedIn = true;
          _authMethod = 'google';
          _username = '';
          _userRole = '';
          _userEmail = (nativeRes['email'] ?? '').toString();
          _userName = (nativeRes['displayName'] ?? _userEmail).toString();
          _accessToken = tok;
          _accessTokenMintedAt = DateTime.now();
          final gemTok = (nativeRes['geminiAccessToken'] ?? '').toString();
          if (gemTok.isNotEmpty) {
            _geminiAccessToken = gemTok;
            _geminiTokenMintedAt = DateTime.now();
            _geminiPermissionGranted = true;
          } else if (nativeRes['geminiGranted'] == true) {
            _geminiPermissionGranted = true;
          }
          await _fetchGoogleUserInfoIfAvailable();
          await _saveAndroidLocalStore();
          await syncOnAppOpen(pushAfterMerge: true);
          return true;
        }

        // If a sync server is explicitly configured, connect via sync server
        if (apiBaseUrl.isNotEmpty) {
          final ok = await _trySignInViaBackendServer(
            emailHint: (nativeRes['selectedEmail'] ?? '').toString(),
          );
          if (ok) return true;
        }

        final pkg = (nativeRes['packageName'] ?? 'com.cdkmonitor.cdk_issue_monitor').toString();
        final sha = (nativeRes['sha1'] ?? '').toString();
        _lastError =
            'Google Cloud Android OAuth Client registration needed for $pkg (SHA-1: $sha).';
        return false;
      }

      // Web backend sign-in
      return await _trySignInViaBackendServer();
    } catch (e) {
      _lastError = e.toString();
      return false;
    } finally {
      _isBusy = false;
      notifyListeners();
    }
  }

  Future<void> _fetchGoogleUserInfoIfAvailable() async {
    if (_accessToken.isEmpty) return;
    try {
      final res = await http
          .get(
            Uri.parse('https://www.googleapis.com/oauth2/v3/userinfo'),
            headers: {'Authorization': 'Bearer $_accessToken'},
          )
          .timeout(const Duration(seconds: 8));
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        final em = (data['email'] ?? '').toString();
        final nm = (data['name'] ?? '').toString();
        final pic = (data['picture'] ?? '').toString();
        if (em.isNotEmpty) _userEmail = em;
        if (nm.isNotEmpty) _userName = nm;
        if (pic.isNotEmpty) _userPhotoUrl = pic;
      }
    } catch (_) {}
  }

  Future<bool> _trySignInViaBackendServer({String emailHint = ''}) async {
    final res = await http
        .post(
          Uri.parse('$apiBaseUrl/api/auth/google-sso'),
          headers: _jsonHeaders(),
          body: jsonEncode({
            'emailHint': emailHint.isNotEmpty ? emailHint : _userEmail,
            'nameHint': _userName,
          }),
        )
        .timeout(const Duration(seconds: 25));
    if (res.statusCode == 200) {
      final data = jsonDecode(res.body) as Map<String, dynamic>;
      _authMethod = 'google';
      _username = '';
      _userRole = '';
      _applyBackendPayload(data);
      _persistWebAuthSession();
      await _saveAndroidLocalStore();
      notifyListeners();
      return _signedIn;
    }
    return false;
  }

  void _applyBackendPayload(Map<String, dynamic> data) {
    // Only promote _signedIn to true; NEVER automatically log out a signed-in user!
    if (data['signedIn'] == true) {
      _signedIn = true;
    }
    final method = (data['authMethod'] ?? '').toString();
    if (method.isNotEmpty) _authMethod = method;
    if (data['user'] is Map) {
      final u = Map<String, dynamic>.from(data['user'] as Map);
      final em = (u['email'] ?? '').toString();
      final nm = (u['displayName'] ?? '').toString();
      final pic = (u['photoUrl'] ?? '').toString();
      final uname = (u['username'] ?? '').toString();
      final role = (u['role'] ?? '').toString();
      final uMethod = (u['authMethod'] ?? '').toString();
      if (em.isNotEmpty) _userEmail = em;
      if (nm.isNotEmpty) _userName = nm;
      if (pic.isNotEmpty) _userPhotoUrl = pic;
      if (uname.isNotEmpty) _username = uname;
      if (role.isNotEmpty) _userRole = role;
      if (uMethod.isNotEmpty) _authMethod = uMethod;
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
    if (data['latestInsights'] is Map) {
      _latestInsightsReport = CdkGeminiInsightsReport.fromJson(
        Map<String, dynamic>.from(data['latestInsights'] as Map),
      );
    }
  }

  /// Manual Sign Out — the ONLY code path that sets `_signedIn = false`
  /// (aside from deleting app/browser data from the device).
  Future<void> signOut() async {
    try {
      if (!kIsWeb) {
        await _nativeChannel.invokeMethod('signOut');
      } else if (apiBaseUrl.isNotEmpty) {
        await http
            .post(
              Uri.parse('$apiBaseUrl/api/auth/signout'),
              headers: _jsonHeaders(),
              body: '{}',
            )
            .timeout(const Duration(seconds: 6));
      }
    } catch (_) {}
    _signedIn = false;
    _authMethod = '';
    _username = '';
    _userRole = '';
    _accessToken = '';
    _accessTokenMintedAt = null;
    _geminiAccessToken = '';
    _geminiTokenMintedAt = null;
    _geminiPermissionGranted = false;
    _geminiPromptShownThisSession = false;
    _refreshToken = '';
    _userEmail = '';
    _userName = '';
    _userPhotoUrl = '';
    _persistWebAuthSession();
    // Keep _issues and _latestInsightsReport intact so past tickets stay visible when signed out!
    await _saveAndroidLocalStore();
    notifyListeners();
  }

  String _normalizeSheetTs(String raw) {
    final s = raw.trim();
    if (s.isEmpty) return DateTime.now().toUtc().toIso8601String();
    final m =
        RegExp(r'^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s*UTC$', caseSensitive: false)
            .firstMatch(s);
    if (m != null) return '${m.group(1)}T${m.group(2)}Z';
    return DateTime.tryParse(s)?.toUtc().toIso8601String() ?? s;
  }

  List<IssueNote> _parseSheetNotes(String raw) {
    final s = raw.trim();
    if (s.isEmpty || s.toLowerCase() == 'no notes yet') return const <IssueNote>[];
    final lines = s.split(RegExp(r'\r?\n+'));
    final out = <IssueNote>[];
    for (var i = 0; i < lines.length; i++) {
      final line = lines[i].trim();
      if (line.isEmpty) continue;
      final m = RegExp(r'^\[(.*?)\s+-\s+(.*?)\]\s*(.*)$').firstMatch(line);
      if (m != null) {
        final who = (m.group(2) ?? '').trim();
        final txt = (m.group(3) ?? '').trim();
        if (txt.isEmpty) continue;
        out.add(
          IssueNote(
            id: 'sheet_note_${i}_${m.group(1)}',
            text: txt,
            authorEmail: who.contains('@') ? who : '',
            authorName: who,
            createdAt: _normalizeSheetTs(m.group(1) ?? ''),
          ),
        );
      } else {
        out.add(
          IssueNote(
            id: 'sheet_note_$i',
            text: line,
            authorEmail: '',
            authorName: 'Team Member',
            createdAt: '',
          ),
        );
      }
    }
    return out;
  }

  List<IssueAttachment> _parseSheetAttachments(String raw) {
    final s = raw.trim();
    if (s.isEmpty || s.toLowerCase() == 'none') return const <IssueAttachment>[];
    final lines = s.split(RegExp(r'\r?\n+'));
    final out = <IssueAttachment>[];
    for (var i = 0; i < lines.length; i++) {
      final line = lines[i].trim();
      if (line.isEmpty) continue;
      final m = RegExp(r'^(.*?)\s*\((https?:\/\/[^)]+)\)\s*$').firstMatch(line);
      final name = (m != null ? (m.group(1) ?? '') : line).trim();
      final link = m != null ? (m.group(2) ?? '').trim() : '';
      final idMatch = RegExp(r'\/d\/([a-zA-Z0-9_-]{10,})').firstMatch(link);
      final fid = idMatch != null ? (idMatch.group(1) ?? '') : '';
      final ext = name.contains('.') ? name.split('.').last.toLowerCase() : '';
      final isImg =
          const <String>{'png', 'jpg', 'jpeg', 'gif', 'webp'}.contains(ext);
      out.add(
        IssueAttachment(
          id: fid.isNotEmpty ? fid : 'sheet_att_$i',
          name: name,
          mimeType: isImg
              ? 'image/${ext == 'jpg' ? 'jpeg' : ext}'
              : 'application/octet-stream',
          size: 0,
          driveFileId: fid,
          webViewLink: link,
          uploadedAt: '',
        ),
      );
    }
    return out;
  }

  Future<String> _fetchSilentBackgroundSyncToken({String? invalidateToken}) async {
    if (kIsWeb) return '';
    try {
      final res = await _nativeChannel.invokeMapMethod<String, dynamic>(
        'getSilentBackgroundSyncToken',
        <String, dynamic>{'invalidateToken': invalidateToken},
      );
      return (res?['accessToken'] ?? '').toString().trim();
    } catch (_) {
      return '';
    }
  }

  /// Fetches and merges live tickets from BOTH the authoritative Drive JSON database
  /// (`drive.usercontent.google.com`, CORS-enabled) AND the Google Tracker Sheet (`gviz/tq`)
  /// without requiring any login, so signed-out and signed-in sessions on Android and Web
  /// always display 100% of issues.
  Future<bool> _syncPublicReadOnlyFeed() async {
    bool pulledAny = false;
    final targetDbId =
        _driveDbFileId.isNotEmpty ? _driveDbFileId : publicReadDbFileId;
    final cb = DateTime.now().millisecondsSinceEpoch;

    // 1. Direct zero-auth download of cdk_issue_monitor_db.json (CORS-enabled on Web & Native)
    final candidateUrls = <String>[
      'https://drive.usercontent.google.com/download?id=$targetDbId&export=download&cb=$cb',
      if (!kIsWeb)
        'https://drive.google.com/uc?export=download&id=$targetDbId',
    ];
    for (final rawUrl in candidateUrls) {
      try {
        final res = await http
            .get(Uri.parse(rawUrl))
            .timeout(const Duration(seconds: 15));
        if (res.statusCode == 200 && res.body.trimLeft().startsWith('{')) {
          final parsed = jsonDecode(res.body) as Map<String, dynamic>;
          if (parsed['issues'] is List) {
            _mergeRemoteSnapshotIntoLocal(parsed);
            pulledAny = true;
            break;
          }
        }
      } catch (_) {}
    }

    // 2. Also merge live Google Sheet via Google Visualization JSON endpoint so neither source ever lags
    try {
      final sheetId =
          _spreadsheetId.isNotEmpty ? _spreadsheetId : publicReadSheetId;
      final res = await http
          .get(
            Uri.parse(
                'https://docs.google.com/spreadsheets/d/$sheetId/gviz/tq?tqx=out:json&sheet=${Uri.encodeComponent(sheetTabName)}'),
          )
          .timeout(const Duration(seconds: 15));
      if (res.statusCode == 200) {
        final raw = res.body;
        final fb = raw.indexOf('{');
        final lb = raw.lastIndexOf('}');
        if (fb >= 0 && lb > fb) {
          final gviz =
              jsonDecode(raw.substring(fb, lb + 1)) as Map<String, dynamic>;
          final rows = (gviz['table']?['rows'] as List?) ?? const [];
          final sheetIssues = <CdkIssue>[];
          for (final r in rows) {
            if (r is! Map) continue;
            final cells = (r['c'] as List?) ?? const [];
            String cellAt(int idx) {
              if (idx >= cells.length || cells[idx] is! Map) return '';
              final cell = cells[idx] as Map;
              final val = cell['f'] ?? cell['v'];
              return val == null ? '' : val.toString().trim();
            }

            final code = cellAt(0).toUpperCase();
            if (!RegExp(r'^CDK-\d+$').hasMatch(code)) continue;
            final num = int.tryParse(code.replaceFirst('CDK-', '')) ?? 1001;
            final plat =
                cellAt(1) == 'Mobile App' ? 'Mobile App' : 'Website';
            final stRaw = cellAt(2);
            const validSt = <String>{
              'Open',
              'In Progress',
              'Unresolved',
              'Resolved',
            };
            final st = validSt.contains(stRaw) ? stRaw : 'Open';
            final reporter = cellAt(8);
            final createdAt = _normalizeSheetTs(cellAt(9));
            final updatedAt = _normalizeSheetTs(cellAt(10));
            final sheetUrgency = CdkIssue.normalizeUrgency(cellAt(11));
            sheetIssues.add(
              CdkIssue(
                id: 'readonly_sheet_$code',
                issueCode: code,
                issueNumber: num,
                platform: plat,
                description: cellAt(3),
                evidenceLink: cellAt(6),
                status: st,
                urgency: sheetUrgency,
                attachments: _parseSheetAttachments(cellAt(7)),
                notes: _parseSheetNotes(cellAt(4)),
                createdByEmail: reporter,
                createdByName: reporter,
                createdAt: createdAt,
                updatedAt: updatedAt,
                statusUpdatedAt: updatedAt,
                urgencyUpdatedAt: sheetUrgency != null ? updatedAt : '',
              ),
            );
          }

          if (sheetIssues.isNotEmpty) {
            final existingByCode = <String, CdkIssue>{
              for (final ex in _issues) ex.issueCode.toUpperCase(): ex,
            };
            final combined = <CdkIssue>[];
            final seen = <String>{};
            for (final si in sheetIssues) {
              seen.add(si.issueCode);
              final ex = existingByCode[si.issueCode];
              if (ex != null &&
                  (!ex.id.startsWith('readonly_sheet_') ||
                      ex.updatedAt.compareTo(si.updatedAt) > 0)) {
                final newer = si.updatedAt.compareTo(ex.updatedAt) > 0;
                combined.add(
                  ex.copyWith(
                    platform: newer ? si.platform : ex.platform,
                    status: newer ? si.status : ex.status,
                    urgency: newer ? si.urgency : (ex.urgency ?? si.urgency),
                    description: newer ? si.description : ex.description,
                    notes: si.notes.length > ex.notes.length
                        ? si.notes
                        : ex.notes,
                    attachments: ex.attachments.isNotEmpty
                        ? ex.attachments
                        : si.attachments,
                    updatedAt: newer ? si.updatedAt : ex.updatedAt,
                  ),
                );
              } else {
                combined.add(si);
              }
            }
            for (final ex in _issues) {
              if (!seen.contains(ex.issueCode.toUpperCase()) &&
                  !ex.id.startsWith('readonly_sheet_')) {
                combined.add(ex);
              }
            }
            combined.removeWhere((issue) {
              final delAt = _deletedIssueIds[issue.id];
              return delAt != null && delAt.compareTo(issue.updatedAt) >= 0;
            });
            combined.sort((a, b) => b.issueNumber.compareTo(a.issueNumber));
            _issues = combined;
            _spreadsheetId = sheetId;
            _spreadsheetUrl =
                'https://docs.google.com/spreadsheets/d/$sheetId/edit';
            pulledAny = true;
          }
        }
      }
    } catch (_) {}

    if (pulledAny) {
      _lastSyncedAt = DateTime.now();
      _lastError = null;
      await _saveAndroidLocalStore();
      return true;
    }
    return _issues.isNotEmpty;
  }

  /// Automatically pulls, merges conflict-free, and pushes `cdk_issue_monitor_db.json`
  /// + updates `CDK Website & Mobile App Issue Tracker` Google Sheet across all devices
  /// regardless of whether or not a person has logged in.
  Future<bool> syncOnAppOpen({bool pushAfterMerge = true}) async {
    if (_activeSyncFuture != null) {
      if (pushAfterMerge) _pendingFollowUpSync = true;
      return _activeSyncFuture!;
    }

    final completer = Completer<bool>();
    _activeSyncFuture = completer.future;
    _isSyncing = true;
    notifyListeners();

    try {
      bool ok = false;
      if (!kIsWeb) {
        // Always pull both public Drive JSON DB and Google Sheet first so signed-out
        // and signed-in devices immediately reflect all 50+ shared issues.
        final publicOk = await _syncPublicReadOnlyFeed();

        if (_signedIn && _isAccessTokenStale) {
          await _ensureFreshDriveAccessToken(
            forceInvalidate: _accessToken.isNotEmpty,
          );
        }

        String syncToken = _accessToken;
        if (syncToken.isEmpty) {
          // Even when logged out or signed in with Username & Password, check if an
          // already-authorized Google account on the device can push/sync silently.
          syncToken = await _fetchSilentBackgroundSyncToken();
        }

        if (syncToken.isNotEmpty) {
          final hasLocalRealIssues =
              _issues.any((i) => !i.id.startsWith('readonly_sheet_'));
          final directOk = await _syncDirectWithGoogleDriveAndSheets(
            pushAfterMerge: pushAfterMerge || hasLocalRealIssues,
            allowRetryOn401: _signedIn,
            tokenOverride: syncToken,
          );
          ok = directOk || publicOk;
        } else if (apiBaseUrl.isNotEmpty) {
          final backendOk = await _syncViaBackendServer();
          ok = backendOk || publicOk;
        } else {
          ok = publicOk;
        }
      } else {
        bool backendOk = false;
        if (apiBaseUrl.isNotEmpty) {
          try {
            backendOk = await _syncViaBackendServer();
          } catch (_) {
            backendOk = false;
          }
        }
        final publicOk = await _syncPublicReadOnlyFeed();
        ok = backendOk || publicOk;
      }
      completer.complete(ok);
      return ok;
    } catch (e) {
      _lastError = e.toString();
      completer.complete(false);
      return false;
    } finally {
      _isSyncing = false;
      _activeSyncFuture = null;
      notifyListeners();
      if (_pendingFollowUpSync) {
        _pendingFollowUpSync = false;
        syncOnAppOpen(pushAfterMerge: true);
      }
    }
  }

  Future<bool> _syncViaBackendServer() async {
    final statusRes = await http
        .get(Uri.parse('$apiBaseUrl/api/auth/status'), headers: _jsonHeaders())
        .timeout(const Duration(seconds: 10));
    if (statusRes.statusCode != 200) return false;
    final statusData = jsonDecode(statusRes.body) as Map<String, dynamic>;
    _applyBackendPayload(statusData);
    // Sync regardless of whether the user has signed in
    final syncRes = await http
        .post(
          Uri.parse('$apiBaseUrl/api/sync'),
          headers: _jsonHeaders(),
          body: '{}',
        )
        .timeout(const Duration(seconds: 25));
    if (syncRes.statusCode == 200) {
      _applyBackendPayload(jsonDecode(syncRes.body) as Map<String, dynamic>);
      await _saveAndroidLocalStore();
    }
    _lastError = null;
    return true;
  }

  Future<T> _runWithDriveAuthRetry<T>(
    Future<T> Function(String token) operation,
  ) async {
    if (_isAccessTokenStale) {
      await _ensureFreshDriveAccessToken(
        forceInvalidate: _accessToken.isNotEmpty,
      );
    }
    if (_accessToken.isEmpty) {
      await _ensureFreshDriveAccessToken(forceInvalidate: false);
    }
    if (_accessToken.isEmpty) {
      final silentTok = await _fetchSilentBackgroundSyncToken();
      if (silentTok.isNotEmpty) {
        _accessToken = silentTok;
        _accessTokenMintedAt = DateTime.now();
      }
    }
    if (_accessToken.isEmpty) {
      throw Exception(
        'Waiting for network connection to refresh Google Drive token — your account remains signed in.',
      );
    }
    try {
      return await operation(_accessToken);
    } on _DriveAuthExpiredException {
      final refreshed =
          await _ensureFreshDriveAccessToken(forceInvalidate: true);
      if (refreshed && _accessToken.isNotEmpty) {
        return await operation(_accessToken);
      }
      throw Exception(
        'Could not refresh Google Drive token right now — check your connection and try again.',
      );
    }
  }

  // ===========================================================================
  // Direct Google Drive v3 + Google Sheets v4 Multi-Device Sync Engine
  // ===========================================================================
  Future<bool> _syncDirectWithGoogleDriveAndSheets({
    required bool pushAfterMerge,
    required bool allowRetryOn401,
    String? tokenOverride,
  }) async {
    final activeToken =
        (tokenOverride != null && tokenOverride.isNotEmpty)
            ? tokenOverride
            : _accessToken;
    if (activeToken.isEmpty) return false;
    try {
      final folders = await _ensureDriveFolders(activeToken);
      _driveRootFolderId = folders.$1;
      _driveAttFolderId = folders.$2;

      final pulled =
          await _pullDbJsonFromDrive(activeToken, _driveRootFolderId);
      if (pulled.$1.isNotEmpty) _driveDbFileId = pulled.$1;
      if (pulled.$2 != null) {
        _mergeRemoteSnapshotIntoLocal(pulled.$2!);
      }

      if (pushAfterMerge || _spreadsheetId.isEmpty || pulled.$2 == null) {
        await _ensureAndWriteGoogleSheet(activeToken, _driveRootFolderId);
        final snapshot = _exportLocalSnapshot();
        _driveDbFileId = await _pushDbJsonToDrive(
          token: activeToken,
          rootFolderId: _driveRootFolderId,
          existingFileId:
              _driveDbFileId.isNotEmpty ? _driveDbFileId : publicReadDbFileId,
          snapshot: snapshot,
        );
      }

      _lastSyncedAt = DateTime.now();
      _lastError = null;
      await _saveAndroidLocalStore();
      return true;
    } on _DriveAuthExpiredException {
      if (allowRetryOn401) {
        final refreshed =
            await _ensureFreshDriveAccessToken(forceInvalidate: true);
        if (refreshed && _accessToken.isNotEmpty) {
          return _syncDirectWithGoogleDriveAndSheets(
            pushAfterMerge: pushAfterMerge,
            allowRetryOn401: false,
            tokenOverride: _accessToken,
          );
        }
      } else if (tokenOverride != null && tokenOverride.isNotEmpty) {
        final refreshedSilent = await _fetchSilentBackgroundSyncToken(
          invalidateToken: tokenOverride,
        );
        if (refreshedSilent.isNotEmpty) {
          return _syncDirectWithGoogleDriveAndSheets(
            pushAfterMerge: pushAfterMerge,
            allowRetryOn401: false,
            tokenOverride: refreshedSilent,
          );
        }
      }
      // Keep user signed in permanently; retry automatically on next poll/resume
      _lastError = null;
      return false;
    }
  }

  Future<Map<String, dynamic>?> _findDriveFile(
    String token, {
    required String name,
    String mimeType = '',
    String parentId = '',
  }) async {
    final escapedName = name.replaceAll("'", "\\'");
    final parts = <String>["name = '$escapedName'", 'trashed = false'];
    if (mimeType.isNotEmpty) parts.add("mimeType = '$mimeType'");
    if (parentId.isNotEmpty) parts.add("'$parentId' in parents");

    final uri = Uri.https('www.googleapis.com', '/drive/v3/files', {
      'q': parts.join(' and '),
      'spaces': 'drive',
      'fields': 'files(id,name,mimeType,webViewLink,modifiedTime)',
      'orderBy': 'modifiedTime desc',
      'pageSize': '5',
    });
    final res = await http
        .get(uri, headers: {'Authorization': 'Bearer $token'})
        .timeout(const Duration(seconds: 15));
    if (res.statusCode == 401) throw const _DriveAuthExpiredException();
    if (res.statusCode != 200) {
      throw Exception('Google Drive search HTTP ${res.statusCode}');
    }
    final files = (jsonDecode(res.body)['files'] as List?) ?? const [];
    if (files.isEmpty) return null;
    return Map<String, dynamic>.from(files.first as Map);
  }

  Future<String> _createDriveFolder(
    String token,
    String name, {
    String parentId = '',
  }) async {
    final res = await http
        .post(
          Uri.https('www.googleapis.com', '/drive/v3/files', {'fields': 'id'}),
          headers: {
            'Authorization': 'Bearer $token',
            'Content-Type': 'application/json',
          },
          body: jsonEncode({
            'name': name,
            'mimeType': 'application/vnd.google-apps.folder',
            if (parentId.isNotEmpty) 'parents': <String>[parentId],
          }),
        )
        .timeout(const Duration(seconds: 15));
    if (res.statusCode == 401) throw const _DriveAuthExpiredException();
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw Exception('Google Drive folder create HTTP ${res.statusCode}');
    }
    return (jsonDecode(res.body)['id'] ?? '').toString();
  }

  Future<(String, String)> _ensureDriveFolders(String token) async {
    var root = await _findDriveFile(
      token,
      name: driveRootFolderName,
      mimeType: 'application/vnd.google-apps.folder',
    );
    final rootId = root != null
        ? root['id'].toString()
        : await _createDriveFolder(token, driveRootFolderName);

    var att = await _findDriveFile(
      token,
      name: driveAttachmentsFolderName,
      mimeType: 'application/vnd.google-apps.folder',
      parentId: rootId,
    );
    final attId = att != null
        ? att['id'].toString()
        : await _createDriveFolder(
            token,
            driveAttachmentsFolderName,
            parentId: rootId,
          );
    return (rootId, attId);
  }

  Future<(String, Map<String, dynamic>?)> _pullDbJsonFromDrive(
    String token,
    String rootFolderId,
  ) async {
    final found = (await _findDriveFile(
          token,
          name: driveDbFileName,
          parentId: rootFolderId,
        )) ??
        (await _findDriveFile(token, name: driveDbFileName));
    final fid = found != null
        ? (found['id'] ?? '').toString()
        : (_driveDbFileId.isNotEmpty ? _driveDbFileId : publicReadDbFileId);
    if (fid.isEmpty) return ('', null);

    final res = await http
        .get(
          Uri.https('www.googleapis.com', '/drive/v3/files/$fid', {'alt': 'media'}),
          headers: {'Authorization': 'Bearer $token'},
        )
        .timeout(const Duration(seconds: 20));
    if (res.statusCode == 401) throw const _DriveAuthExpiredException();
    if (res.statusCode != 200 || res.body.trim().isEmpty) return (fid, null);
    return (fid, Map<String, dynamic>.from(jsonDecode(res.body) as Map));
  }

  Future<String> _pushDbJsonToDrive({
    required String token,
    required String rootFolderId,
    required String existingFileId,
    required Map<String, dynamic> snapshot,
  }) async {
    final jsonBody = const JsonEncoder.withIndent('  ').convert(snapshot);

    if (existingFileId.isNotEmpty) {
      final res = await http
          .patch(
            Uri.https(
              'www.googleapis.com',
              '/upload/drive/v3/files/$existingFileId',
              {'uploadType': 'media', 'fields': 'id'},
            ),
            headers: {
              'Authorization': 'Bearer $token',
              'Content-Type': 'application/json; charset=utf-8',
            },
            body: jsonBody,
          )
          .timeout(const Duration(seconds: 25));
      if (res.statusCode == 401) throw const _DriveAuthExpiredException();
      if (res.statusCode == 404) {
        return _pushDbJsonToDrive(
          token: token,
          rootFolderId: rootFolderId,
          existingFileId: '',
          snapshot: snapshot,
        );
      }
      if (res.statusCode >= 200 && res.statusCode < 300) {
        return existingFileId;
      }
      throw Exception('Drive DB update HTTP ${res.statusCode}');
    }

    final boundary = 'cdk_sync_${DateTime.now().millisecondsSinceEpoch}';
    final meta = jsonEncode({
      'name': driveDbFileName,
      'mimeType': 'application/json',
      if (rootFolderId.isNotEmpty) 'parents': <String>[rootFolderId],
    });
    final multipart =
        '--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$meta\r\n'
        '--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$jsonBody\r\n'
        '--$boundary--';

    final res = await http
        .post(
          Uri.https(
            'www.googleapis.com',
            '/upload/drive/v3/files',
            {'uploadType': 'multipart', 'fields': 'id'},
          ),
          headers: {
            'Authorization': 'Bearer $token',
            'Content-Type': 'multipart/related; boundary=$boundary',
          },
          body: multipart,
        )
        .timeout(const Duration(seconds: 25));
    if (res.statusCode == 401) throw const _DriveAuthExpiredException();
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw Exception('Drive DB create HTTP ${res.statusCode}');
    }
    return (jsonDecode(res.body)['id'] ?? '').toString();
  }

  Future<IssueAttachment> _uploadStagedFileToDrive(
    String token,
    String attFolderId,
    StagedUploadFile file,
  ) async {
    final rawBytes = base64Decode(file.base64);
    final boundary =
        'cdk_att_${DateTime.now().millisecondsSinceEpoch}_${Random().nextInt(9999)}';
    final meta = jsonEncode({
      'name': file.name,
      'mimeType': file.mimeType,
      if (attFolderId.isNotEmpty) 'parents': <String>[attFolderId],
    });
    final prefix = utf8.encode(
      '--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$meta\r\n'
      '--$boundary\r\nContent-Type: ${file.mimeType}\r\n\r\n',
    );
    final suffix = utf8.encode('\r\n--$boundary--');
    final bodyBytes = <int>[...prefix, ...rawBytes, ...suffix];

    final res = await http
        .post(
          Uri.https(
            'www.googleapis.com',
            '/upload/drive/v3/files',
            {
              'uploadType': 'multipart',
              'fields': 'id,name,mimeType,size,webViewLink',
            },
          ),
          headers: {
            'Authorization': 'Bearer $token',
            'Content-Type': 'multipart/related; boundary=$boundary',
          },
          body: bodyBytes,
        )
        .timeout(const Duration(seconds: 40));
    if (res.statusCode == 401) throw const _DriveAuthExpiredException();
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw Exception('Attachment upload HTTP ${res.statusCode}');
    }
    final uploaded = jsonDecode(res.body) as Map<String, dynamic>;
    final fid = (uploaded['id'] ?? '').toString();
    return IssueAttachment(
      id: 'att_${DateTime.now().microsecondsSinceEpoch}',
      name: file.name,
      mimeType: file.mimeType,
      size: rawBytes.length,
      driveFileId: fid,
      webViewLink: (uploaded['webViewLink'] ??
              (fid.isNotEmpty ? 'https://drive.google.com/file/d/$fid/view' : ''))
          .toString(),
      uploadedAt: DateTime.now().toUtc().toIso8601String(),
    );
  }

  Future<String> _tryUpgradeSheetsScopeOn403(String currentToken) async {
    if (kIsWeb || _sheetsScopeUpgradePromptedThisSession) return '';
    _sheetsScopeUpgradePromptedThisSession = true;
    try {
      final res = await _nativeChannel.invokeMapMethod<String, dynamic>(
        'requestSheetsSyncScope',
        <String, dynamic>{
          'email': _userEmail,
          'invalidateToken': currentToken,
        },
      );
      final tok = (res?['accessToken'] ?? '').toString().trim();
      if (tok.isNotEmpty) {
        _accessToken = tok;
        _accessTokenMintedAt = DateTime.now();
        return tok;
      }
    } catch (_) {}
    return '';
  }

  Future<void> _ensureAndWriteGoogleSheet(
    String token,
    String rootFolderId, {
    bool allowScopeUpgrade = true,
  }) async {
    final headers = <String, String>{
      'Authorization': 'Bearer $token',
      'Content-Type': 'application/json',
    };

    if (_spreadsheetId.isEmpty) {
      final found = await _findDriveFile(
        token,
        name: spreadsheetTitle,
        mimeType: 'application/vnd.google-apps.spreadsheet',
      );
      if (found != null) {
        _spreadsheetId = (found['id'] ?? '').toString();
      }
    }

    if (_spreadsheetId.isEmpty) {
      final createRes = await http
          .post(
            Uri.parse('https://sheets.googleapis.com/v4/spreadsheets'),
            headers: headers,
            body: jsonEncode({
              'properties': {'title': spreadsheetTitle},
              'sheets': [
                {
                  'properties': {
                    'title': sheetTabName,
                    'gridProperties': {'frozenRowCount': 1},
                  },
                },
              ],
            }),
          )
          .timeout(const Duration(seconds: 20));
      if (createRes.statusCode == 401) throw const _DriveAuthExpiredException();
      if (createRes.statusCode == 403 && allowScopeUpgrade) {
        final upgraded = await _tryUpgradeSheetsScopeOn403(token);
        if (upgraded.isNotEmpty) {
          return _ensureAndWriteGoogleSheet(
            upgraded,
            rootFolderId,
            allowScopeUpgrade: false,
          );
        }
        return;
      }
      if (createRes.statusCode == 200) {
        final created = jsonDecode(createRes.body) as Map<String, dynamic>;
        _spreadsheetId = (created['spreadsheetId'] ?? '').toString();
        if (_spreadsheetId.isNotEmpty && rootFolderId.isNotEmpty) {
          try {
            await http.patch(
              Uri.https('www.googleapis.com', '/drive/v3/files/$_spreadsheetId', {
                'addParents': rootFolderId,
                'fields': 'id,parents',
              }),
              headers: headers,
              body: '{}',
            );
          } catch (_) {}
        }
      }
    }

    if (_spreadsheetId.isEmpty) return;
    _spreadsheetUrl =
        'https://docs.google.com/spreadsheets/d/$_spreadsheetId/edit';

    // Ensure "Issues" tab exists (in case spreadsheet was created with Sheet1)
    final metaRes = await http
        .get(
          Uri.parse(
              'https://sheets.googleapis.com/v4/spreadsheets/$_spreadsheetId?fields=sheets.properties'),
          headers: headers,
        )
        .timeout(const Duration(seconds: 12));
    if (metaRes.statusCode == 401) throw const _DriveAuthExpiredException();
    if (metaRes.statusCode == 403 && allowScopeUpgrade) {
      final upgraded = await _tryUpgradeSheetsScopeOn403(token);
      if (upgraded.isNotEmpty) {
        return _ensureAndWriteGoogleSheet(
          upgraded,
          rootFolderId,
          allowScopeUpgrade: false,
        );
      }
      return;
    }
    if (metaRes.statusCode == 200) {
      try {
        final sheets = (jsonDecode(metaRes.body)['sheets'] as List?) ?? const [];
        final hasIssues = sheets.any(
          (s) => (s['properties']?['title'] ?? '') == sheetTabName,
        );
        if (!hasIssues && sheets.isNotEmpty) {
          final firstSheetId = sheets.first['properties']?['sheetId'] ?? 0;
          await http.post(
            Uri.parse(
                'https://sheets.googleapis.com/v4/spreadsheets/$_spreadsheetId:batchUpdate'),
            headers: headers,
            body: jsonEncode({
              'requests': [
                {
                  'updateSheetProperties': {
                    'properties': {
                      'sheetId': firstSheetId,
                      'title': sheetTabName,
                    },
                    'fields': 'title',
                  }
                }
              ]
            }),
          );
        }
      } catch (_) {}
    }

    final sorted = <CdkIssue>[..._issues]
      ..sort((a, b) => b.issueNumber.compareTo(a.issueNumber));
    final rows = <List<String>>[_sheetHeaders];
    for (final issue in sorted) {
      final allNotes = issue.notes.isEmpty
          ? 'No notes yet'
          : issue.notes
              .map((n) => '[${n.createdAt} - ${n.authorName}] ${n.text}')
              .join('\n');
      final latestNote =
          issue.notes.isEmpty ? '' : issue.notes.last.text.trim();
      final filesStr = issue.attachments.isEmpty
          ? 'None'
          : issue.attachments
              .map((a) =>
                  a.webViewLink.isNotEmpty ? '${a.name} (${a.webViewLink})' : a.name)
              .join('\n');
      rows.add(<String>[
        issue.issueCode,
        issue.platform,
        issue.status,
        issue.description,
        allNotes,
        latestNote,
        issue.evidenceLink,
        filesStr,
        issue.createdByEmail.isNotEmpty
            ? issue.createdByEmail
            : issue.createdByName,
        issue.createdAt,
        issue.updatedAt,
        CdkIssue.formatUrgencyForSheet(issue.urgency),
      ]);
    }

    final clearRes = await http
        .post(
          Uri.parse(
              'https://sheets.googleapis.com/v4/spreadsheets/$_spreadsheetId/values/${Uri.encodeComponent('$sheetTabName!A1:L1000')}:clear'),
          headers: headers,
        )
        .timeout(const Duration(seconds: 15));
    if (clearRes.statusCode == 401) throw const _DriveAuthExpiredException();
    if (clearRes.statusCode == 403 && allowScopeUpgrade) {
      final upgraded = await _tryUpgradeSheetsScopeOn403(token);
      if (upgraded.isNotEmpty) {
        return _ensureAndWriteGoogleSheet(
          upgraded,
          rootFolderId,
          allowScopeUpgrade: false,
        );
      }
      return;
    }

    final putRes = await http
        .put(
          Uri.parse(
              'https://sheets.googleapis.com/v4/spreadsheets/$_spreadsheetId/values/${Uri.encodeComponent('$sheetTabName!A1')}?valueInputOption=RAW'),
          headers: headers,
          body: jsonEncode({
            'range': '$sheetTabName!A1',
            'majorDimension': 'ROWS',
            'values': rows,
          }),
        )
        .timeout(const Duration(seconds: 20));
    if (putRes.statusCode == 401) throw const _DriveAuthExpiredException();
  }

  Map<String, dynamic> _exportLocalSnapshot() {
    final realIssues =
        _issues.where((i) => !i.id.startsWith('readonly_sheet_')).toList();
    final maxNum =
        realIssues.fold<int>(1000, (prev, el) => max(prev, el.issueNumber));
    _nextIssueNumber = max(_nextIssueNumber, maxNum + 1);
    return <String, dynamic>{
      'schemaVersion': 1,
      'updatedAt': DateTime.now().toUtc().toIso8601String(),
      'updatedBy': _userEmail,
      'driveFolderId': _driveRootFolderId,
      'attachmentsFolderId': _driveAttFolderId,
      'spreadsheetId': _spreadsheetId,
      'spreadsheetUrl': _spreadsheetUrl,
      'nextIssueNumber': _nextIssueNumber,
      'deletedIssueIds': _deletedIssueIds,
      'issues': realIssues.map((i) => i.toJson()).toList(),
      if (_latestInsightsReport != null)
        'latestInsights': _latestInsightsReport!.toJson(),
    };
  }

  void _mergeRemoteSnapshotIntoLocal(Map<String, dynamic> remote) {
    if ((remote['spreadsheetId'] ?? '').toString().isNotEmpty) {
      _spreadsheetId = remote['spreadsheetId'].toString();
    }
    if ((remote['spreadsheetUrl'] ?? '').toString().isNotEmpty) {
      _spreadsheetUrl = remote['spreadsheetUrl'].toString();
    }
    if (remote['latestInsights'] is Map) {
      final remInsights = CdkGeminiInsightsReport.fromJson(
        Map<String, dynamic>.from(remote['latestInsights'] as Map),
      );
      if (_latestInsightsReport == null ||
          remInsights.generatedAt
                  .compareTo(_latestInsightsReport!.generatedAt) >=
              0) {
        _latestInsightsReport = remInsights;
      }
    }

    if (remote['deletedIssueIds'] is Map) {
      for (final entry in (remote['deletedIssueIds'] as Map).entries) {
        final k = entry.key.toString();
        final v = entry.value.toString();
        final prev = _deletedIssueIds[k] ?? '';
        if (v.compareTo(prev) > 0) _deletedIssueIds[k] = v;
      }
    }

    final remoteList = (remote['issues'] as List?) ?? const [];
    final remoteCodes = <String>{
      for (final raw in remoteList)
        if (raw is Map && (raw['issueCode'] ?? '').toString().isNotEmpty)
          (raw['issueCode'] ?? '').toString().toUpperCase(),
    };

    final byId = <String, CdkIssue>{
      for (final loc in _issues)
        if (!(loc.id.startsWith('readonly_sheet_') &&
            remoteCodes.contains(loc.issueCode.toUpperCase())))
          loc.id: loc,
    };

    for (final raw in remoteList) {
      if (raw is! Map) continue;
      final ri = CdkIssue.fromJson(Map<String, dynamic>.from(raw));
      if (ri.id.isEmpty) continue;

      final loc = byId[ri.id];
      if (loc == null) {
        byId[ri.id] = ri;
      } else {
        // Union notes by id (dropping synthetic sheet_note_ placeholders)
        final notesMap = <String, IssueNote>{
          for (final n in loc.notes)
            if (!n.id.startsWith('sheet_note_')) n.id: n,
          for (final n in ri.notes) n.id: n,
        };
        final mergedNotes = notesMap.values.toList()
          ..sort((a, b) => a.createdAt.compareTo(b.createdAt));

        // Union attachments by driveFileId || id
        final attMap = <String, IssueAttachment>{
          for (final a in loc.attachments)
            (a.driveFileId.isNotEmpty ? a.driveFileId : a.id): a,
          for (final a in ri.attachments)
            (a.driveFileId.isNotEmpty ? a.driveFileId : a.id): a,
        };

        final remoteCoreNewer = ri.updatedAt.compareTo(loc.updatedAt) >= 0;
        final remoteStatusNewer =
            ri.statusUpdatedAt.compareTo(loc.statusUpdatedAt) >= 0;

        final riUrgStamp = ri.urgencyUpdatedAt.isNotEmpty
            ? ri.urgencyUpdatedAt
            : (ri.urgency != null ? ri.updatedAt : '');
        final locUrgStamp = loc.urgencyUpdatedAt.isNotEmpty
            ? loc.urgencyUpdatedAt
            : (loc.urgency != null ? loc.updatedAt : '');
        final bool remoteUrgencyNewer =
            riUrgStamp.isNotEmpty && locUrgStamp.isNotEmpty
                ? riUrgStamp.compareTo(locUrgStamp) >= 0
                : (riUrgStamp.isNotEmpty
                    ? true
                    : (locUrgStamp.isNotEmpty ? false : remoteCoreNewer));

        byId[ri.id] = CdkIssue(
          id: loc.id,
          issueCode: loc.issueCode,
          issueNumber: loc.issueNumber,
          platform: remoteCoreNewer ? ri.platform : loc.platform,
          description: remoteCoreNewer ? ri.description : loc.description,
          evidenceLink: remoteCoreNewer ? ri.evidenceLink : loc.evidenceLink,
          status: remoteStatusNewer ? ri.status : loc.status,
          urgency: remoteUrgencyNewer ? ri.urgency : loc.urgency,
          attachments: attMap.values.toList(),
          notes: mergedNotes,
          createdByEmail: loc.createdByEmail.isNotEmpty
              ? loc.createdByEmail
              : ri.createdByEmail,
          createdByName: loc.createdByName.isNotEmpty
              ? loc.createdByName
              : ri.createdByName,
          createdAt: loc.createdAt,
          updatedAt: remoteCoreNewer ? ri.updatedAt : loc.updatedAt,
          statusUpdatedAt:
              remoteStatusNewer ? ri.statusUpdatedAt : loc.statusUpdatedAt,
          urgencyUpdatedAt: remoteUrgencyNewer ? riUrgStamp : locUrgStamp,
        );
      }
    }

    // Apply deletion tombstones
    byId.removeWhere((id, issue) {
      final delAt = _deletedIssueIds[id];
      return delAt != null && delAt.compareTo(issue.updatedAt) >= 0;
    });

    final merged = byId.values.toList()
      ..sort((a, b) {
        final cmp = b.createdAt.compareTo(a.createdAt);
        return cmp != 0 ? cmp : b.issueNumber.compareTo(a.issueNumber);
      });

    _issues = merged;
    final remNext = (remote['nextIssueNumber'] as num?)?.toInt() ?? 1001;
    final maxInList =
        _issues.fold<int>(1000, (prev, el) => max(prev, el.issueNumber));
    _nextIssueNumber = max(max(_nextIssueNumber, remNext), maxInList + 1);
  }

  Future<String> _ensureSignedInForMutation([String issueId = '']) async {
    String prevCode = '';
    if (issueId.isNotEmpty) {
      final found = _issues.where((i) => i.id == issueId).toList();
      if (found.isNotEmpty) prevCode = found.first.issueCode;
    }
    if (!_signedIn) {
      final ok = interactiveSignInPrompt != null
          ? await interactiveSignInPrompt!()
          : await signInWithGoogle();
      if (!ok || !_signedIn) {
        throw Exception('Sign in to add or edit issues.');
      }
    }
    if (issueId.isEmpty) return '';
    if (_issues.any((i) => i.id == issueId)) return issueId;
    if (prevCode.isNotEmpty) {
      final mapped = _issues
          .where((i) => i.issueCode.toUpperCase() == prevCode.toUpperCase())
          .toList();
      if (mapped.isNotEmpty) return mapped.first.id;
    }
    return issueId;
  }

  // ===========================================================================
  // Mutations (Create Issue, Update Platform, Update Status, Urgency, Add Note)
  // ===========================================================================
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
    int? urgency,
  }) async {
    await _ensureSignedInForMutation();
    final cleanUrgency = CdkIssue.normalizeUrgency(urgency);
    if (!kIsWeb && (_accessToken.isNotEmpty || _signedIn)) {
      _isSyncing = true;
      notifyListeners();
      try {
        if (_isAccessTokenStale) {
          await _ensureFreshDriveAccessToken(
            forceInvalidate: _accessToken.isNotEmpty,
          );
        }
        // Username & Password device without an attached Google OS account or offline:
        // create and persist ticket locally immediately (will sync to Drive automatically when connected)
        if (_accessToken.isEmpty && apiBaseUrl.isEmpty) {
          final nowIso = DateTime.now().toUtc().toIso8601String();
          final maxNum =
              _issues.fold<int>(1000, (prev, el) => max(prev, el.issueNumber));
          final num = max(_nextIssueNumber, maxNum + 1);
          _nextIssueNumber = num + 1;
          final localAtts = files
              .map(
                (f) => IssueAttachment(
                  id: 'att_${DateTime.now().microsecondsSinceEpoch}_${Random().nextInt(9999)}',
                  name: f.name,
                  mimeType: f.mimeType,
                  size: f.size,
                  driveFileId: '',
                  webViewLink: _spreadsheetUrl,
                  uploadedAt: nowIso,
                ),
              )
              .toList();
          final created = CdkIssue(
            id: 'iss_${DateTime.now().millisecondsSinceEpoch}_${Random().nextInt(99999)}',
            issueCode: 'CDK-$num',
            issueNumber: num,
            platform: platform,
            description: description.trim(),
            evidenceLink: evidenceLink.trim(),
            status: 'Open',
            urgency: cleanUrgency,
            attachments: localAtts,
            notes: const <IssueNote>[],
            createdByEmail: _userEmail.isNotEmpty ? _userEmail : _username,
            createdByName: _userName.isNotEmpty ? _userName : _username,
            createdAt: nowIso,
            updatedAt: nowIso,
            statusUpdatedAt: nowIso,
            urgencyUpdatedAt: cleanUrgency != null ? nowIso : '',
          );
          _issues = <CdkIssue>[created, ..._issues];
          await _saveAndroidLocalStore();
          return created;
        }

        if (_accessToken.isNotEmpty) {
          final created = await _runWithDriveAuthRetry<CdkIssue>((token) async {
            // Pull latest remote state first so issue numbers never collide across devices!
            final folders = await _ensureDriveFolders(token);
            _driveRootFolderId = folders.$1;
            _driveAttFolderId = folders.$2;
            final pulled =
                await _pullDbJsonFromDrive(token, _driveRootFolderId);
            if (pulled.$1.isNotEmpty) _driveDbFileId = pulled.$1;
            if (pulled.$2 != null) _mergeRemoteSnapshotIntoLocal(pulled.$2!);

            final uploadedAtts = <IssueAttachment>[];
            for (final f in files) {
              final att = await _uploadStagedFileToDrive(
                token,
                _driveAttFolderId,
                f,
              );
              uploadedAtts.add(att);
            }

            final nowIso = DateTime.now().toUtc().toIso8601String();
            final maxNum =
                _issues.fold<int>(1000, (prev, el) => max(prev, el.issueNumber));
            final num = max(_nextIssueNumber, maxNum + 1);
            _nextIssueNumber = num + 1;

            return CdkIssue(
              id: 'iss_${DateTime.now().millisecondsSinceEpoch}_${Random().nextInt(99999)}',
              issueCode: 'CDK-$num',
              issueNumber: num,
              platform: platform,
              description: description.trim(),
              evidenceLink: evidenceLink.trim(),
              status: 'Open',
              urgency: cleanUrgency,
              attachments: uploadedAtts,
              notes: const <IssueNote>[],
              createdByEmail: _userEmail.isNotEmpty ? _userEmail : _username,
              createdByName: _userName.isNotEmpty ? _userName : _userEmail,
              createdAt: nowIso,
              updatedAt: nowIso,
              statusUpdatedAt: nowIso,
              urgencyUpdatedAt: cleanUrgency != null ? nowIso : '',
            );
          });

          _issues = <CdkIssue>[created, ..._issues];
          await _saveAndroidLocalStore();
          await syncOnAppOpen(pushAfterMerge: true);
          return created;
        }
      } finally {
        _isSyncing = false;
        notifyListeners();
      }
    }

    // Web / Sync Server path
    final res = await http
        .post(
          Uri.parse('$apiBaseUrl/api/issues'),
          headers: _jsonHeaders(),
          body: jsonEncode({
            'platform': platform,
            'description': description,
            'evidenceLink': evidenceLink,
            'urgency': cleanUrgency,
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
    notifyListeners();
    return CdkIssue.fromJson(Map<String, dynamic>.from(data['issue'] as Map));
  }

  Future<void> updateIssuePlatform(String issueId, String newPlatform) async {
    final realId = await _ensureSignedInForMutation(issueId);
    final idx = _issues.indexWhere((i) => i.id == realId);
    if (idx < 0 || _issues[idx].platform == newPlatform) return;
    final nowIso = DateTime.now().toUtc().toIso8601String();
    _issues[idx] = _issues[idx].copyWith(
      platform: newPlatform,
      updatedAt: nowIso,
    );
    await _saveAndroidLocalStore();
    notifyListeners();

    if (!kIsWeb && (_accessToken.isNotEmpty || _signedIn)) {
      await syncOnAppOpen(pushAfterMerge: true);
      return;
    }

    final res = await http
        .patch(
          Uri.parse(
              '$apiBaseUrl/api/issues/${Uri.encodeComponent(realId)}/platform'),
          headers: _jsonHeaders(),
          body: jsonEncode({'platform': newPlatform}),
        )
        .timeout(const Duration(seconds: 25));
    if (res.statusCode == 200) {
      _applyBackendPayload(jsonDecode(res.body) as Map<String, dynamic>);
      notifyListeners();
    }
  }

  Future<void> updateIssueDescription(
    String issueId,
    String newDescription,
  ) async {
    final clean = newDescription.trim();
    if (clean.isEmpty) {
      throw Exception('Issue description cannot be empty.');
    }
    final realId = await _ensureSignedInForMutation(issueId);
    final idx = _issues.indexWhere((i) => i.id == realId);
    if (idx < 0 || _issues[idx].description == clean) return;
    final nowIso = DateTime.now().toUtc().toIso8601String();
    _issues[idx] = _issues[idx].copyWith(
      description: clean,
      updatedAt: nowIso,
    );
    await _saveAndroidLocalStore();
    notifyListeners();

    if (!kIsWeb && (_accessToken.isNotEmpty || _signedIn)) {
      await syncOnAppOpen(pushAfterMerge: true);
      return;
    }

    final res = await http
        .patch(
          Uri.parse(
              '$apiBaseUrl/api/issues/${Uri.encodeComponent(realId)}/description'),
          headers: _jsonHeaders(),
          body: jsonEncode({'description': clean}),
        )
        .timeout(const Duration(seconds: 25));
    if (res.statusCode == 200) {
      _applyBackendPayload(jsonDecode(res.body) as Map<String, dynamic>);
      notifyListeners();
    } else {
      final data = jsonDecode(res.body) as Map<String, dynamic>;
      throw Exception(data['error'] ?? 'Failed to update issue description.');
    }
  }

  Future<void> updateIssueStatus(String issueId, String newStatus) async {
    final realId = await _ensureSignedInForMutation(issueId);
    final idx = _issues.indexWhere((i) => i.id == realId);
    if (idx < 0) return;
    final nowIso = DateTime.now().toUtc().toIso8601String();
    _issues[idx] = _issues[idx].copyWith(
      status: newStatus,
      updatedAt: nowIso,
      statusUpdatedAt: nowIso,
    );
    await _saveAndroidLocalStore();
    notifyListeners();

    if (!kIsWeb && (_accessToken.isNotEmpty || _signedIn)) {
      await syncOnAppOpen(pushAfterMerge: true);
      return;
    }

    final res = await http
        .patch(
          Uri.parse(
              '$apiBaseUrl/api/issues/${Uri.encodeComponent(realId)}/status'),
          headers: _jsonHeaders(),
          body: jsonEncode({'status': newStatus}),
        )
        .timeout(const Duration(seconds: 25));
    if (res.statusCode == 200) {
      _applyBackendPayload(jsonDecode(res.body) as Map<String, dynamic>);
      notifyListeners();
    }
  }

  Future<void> updateIssueUrgency(String issueId, int? newUrgency) async {
    final cleanUrgency = CdkIssue.normalizeUrgency(newUrgency);
    final realId = await _ensureSignedInForMutation(issueId);
    final idx = _issues.indexWhere((i) => i.id == realId);
    if (idx < 0 || _issues[idx].urgency == cleanUrgency) return;
    final nowIso = DateTime.now().toUtc().toIso8601String();
    _issues[idx] = _issues[idx].copyWith(
      urgency: cleanUrgency,
      updatedAt: nowIso,
      urgencyUpdatedAt: nowIso,
    );
    await _saveAndroidLocalStore();
    notifyListeners();

    if (!kIsWeb && (_accessToken.isNotEmpty || _signedIn)) {
      await syncOnAppOpen(pushAfterMerge: true);
      return;
    }

    final res = await http
        .patch(
          Uri.parse(
              '$apiBaseUrl/api/issues/${Uri.encodeComponent(realId)}/urgency'),
          headers: _jsonHeaders(),
          body: jsonEncode({'urgency': cleanUrgency}),
        )
        .timeout(const Duration(seconds: 25));
    if (res.statusCode == 200) {
      _applyBackendPayload(jsonDecode(res.body) as Map<String, dynamic>);
      notifyListeners();
    }
  }

  Future<void> addNoteToIssue(String issueId, String text) async {
    final clean = text.trim();
    if (clean.isEmpty) return;
    final realId = await _ensureSignedInForMutation(issueId);

    final idx = _issues.indexWhere((i) => i.id == realId);
    if (idx >= 0) {
      final nowIso = DateTime.now().toUtc().toIso8601String();
      final optimistic = IssueNote(
        id: 'note_${DateTime.now().microsecondsSinceEpoch}_${Random().nextInt(9999)}',
        text: clean,
        authorEmail: _userEmail,
        authorName: _userName.isNotEmpty ? _userName : _userEmail,
        createdAt: nowIso,
      );
      _issues[idx] = _issues[idx].copyWith(
        notes: <IssueNote>[..._issues[idx].notes, optimistic],
        updatedAt: nowIso,
      );
      await _saveAndroidLocalStore();
      notifyListeners();
    }

    if (!kIsWeb && (_accessToken.isNotEmpty || _signedIn)) {
      await syncOnAppOpen(pushAfterMerge: true);
      return;
    }

    final res = await http
        .post(
          Uri.parse(
              '$apiBaseUrl/api/issues/${Uri.encodeComponent(realId)}/notes'),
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
      notifyListeners();
    }
  }

  // ===========================================================================
  // Google Gemini OAuth Permission + Multi-Issue Parsing & Batch Creation
  // ===========================================================================

  /// Silently mints/refreshes the Gemini OAuth access token for an already-authorized
  /// Gmail account without showing any consent prompt.
  Future<bool> _restoreOrRefreshGeminiToken({String? invalidateToken}) async {
    if (!_signedIn) return false;
    if (kIsWeb) {
      if (_geminiPermissionGranted && embeddedWebClientId.isNotEmpty) {
        final webRes = await requestWebGeminiTokenBridge(
          embeddedWebClientId,
          _userEmail,
          forceConsent: false,
        );
        final tok = (webRes['geminiAccessToken'] ?? '').toString();
        if (webRes['granted'] == true && tok.isNotEmpty) {
          _geminiAccessToken = tok;
          _geminiTokenMintedAt = DateTime.now();
          _geminiPermissionGranted = true;
          _persistWebAuthSession();
          notifyListeners();
          return true;
        }
      }
      return _geminiAccessToken.isNotEmpty;
    }

    try {
      final res = await _nativeChannel.invokeMapMethod<String, dynamic>(
        'restoreGeminiSession',
        <String, dynamic>{
          'email': _userEmail,
          'invalidateToken': invalidateToken,
        },
      );
      final tok = (res?['geminiAccessToken'] ?? '').toString();
      if (tok.isNotEmpty) {
        _geminiAccessToken = tok;
        _geminiTokenMintedAt = DateTime.now();
        _geminiPermissionGranted = true;
        await _saveAndroidLocalStore();
        notifyListeners();
        return true;
      }
    } catch (_) {}
    return false;
  }

  /// Ensures a fresh Gemini OAuth token is ready, refreshing silently first if
  /// permission was already granted.
  Future<bool> _ensureFreshGeminiAccessToken({bool forceInvalidate = false}) async {
    if (!forceInvalidate && !_isGeminiTokenStale) {
      return true;
    }
    if (_geminiPermissionGranted) {
      final tokToClear =
          (forceInvalidate || _isGeminiTokenStale) && _geminiAccessToken.isNotEmpty
              ? _geminiAccessToken
              : null;
      final ok = await _restoreOrRefreshGeminiToken(invalidateToken: tokToClear);
      if (ok && _geminiAccessToken.isNotEmpty) return true;
    }
    return requestGeminiPermission(
      invalidateToken: forceInvalidate ? _geminiAccessToken : null,
    );
  }

  /// Requests OAuth permission (`generative-language.retriever` + `cloud-platform`)
  /// using the exact Gmail account the user used to log in.
  Future<bool> requestGeminiPermission({String? invalidateToken}) async {
    if (!_signedIn) {
      final ok = interactiveSignInPrompt != null
          ? await interactiveSignInPrompt!()
          : await signInWithGoogle();
      if (!ok || !_signedIn) return false;
    }
    _geminiPromptShownThisSession = true;
    notifyListeners();

    if (kIsWeb) {
      if (embeddedWebClientId.isNotEmpty) {
        final webRes = await requestWebGeminiTokenBridge(
          embeddedWebClientId,
          _userEmail,
          forceConsent: !_geminiPermissionGranted,
        );
        final tok = (webRes['geminiAccessToken'] ?? '').toString();
        if (webRes['granted'] == true && tok.isNotEmpty) {
          _geminiAccessToken = tok;
          _geminiTokenMintedAt = DateTime.now();
          _geminiPermissionGranted = true;
          _persistWebAuthSession();
          notifyListeners();
          return true;
        }
      }
      return false;
    }

    try {
      final res = await _nativeChannel.invokeMapMethod<String, dynamic>(
        'requestGeminiPermission',
        <String, dynamic>{
          'email': _userEmail,
          'invalidateToken': invalidateToken,
        },
      );
      if (res != null && res['granted'] == true) {
        final tok = (res['geminiAccessToken'] ?? '').toString();
        if (tok.isNotEmpty) {
          _geminiAccessToken = tok;
          _geminiTokenMintedAt = DateTime.now();
          _geminiPermissionGranted = true;
          _lastError = null;
          await _saveAndroidLocalStore();
          notifyListeners();
          return true;
        }
      }
      final err = (res?['error'] ?? '').toString();
      if (err.isNotEmpty && res?['canceled'] != true) {
        _lastError = err;
        notifyListeners();
      }
      return false;
    } catch (e) {
      _lastError = e.toString();
      notifyListeners();
      return false;
    }
  }

  List<ParsedTicketDraft> _deterministicSplitIssuesLocal(
    String rawText,
    String defaultPlatform,
  ) {
    final normalized = rawText.replaceAllMapped(
      RegExp(
        r'\s+(?=(?:(?:issue|ticket|item|bug)\s*#?\s*\d+\s*[:.)\-–—]|#\d+\s*[:.)\-–—]|\(\d+\)\s+|\[\d+\]\s+|\d+\s*[.):]\s+))',
        caseSensitive: false,
      ),
      (_) => '\n',
    );
    var segments = normalized
        .split(RegExp(r'\r?\n+'))
        .map(scrubSequentialNumberPrefix)
        .where((s) => s.isNotEmpty)
        .toList();
    if (segments.length == 1) {
      final proseParts = segments.first
          .split(
            RegExp(
              r'(?:;\s+|\.\s+(?=(?:also|additionally|secondly|thirdly|another issue|meanwhile|on the mobile app|on the website)\b))',
              caseSensitive: false,
            ),
          )
          .map(scrubSequentialNumberPrefix)
          .where((s) => s.isNotEmpty)
          .toList();
      if (proseParts.length > 1) segments = proseParts;
    }
    return segments.map((desc) {
      final lower = desc.toLowerCase();
      final plat = RegExp(
        r'\b(mobile app|ios|android|iphone|ipad|phone app|push login)\b',
      ).hasMatch(lower)
          ? 'Mobile App'
          : (RegExp(r'\b(website|browser|chrome|safari|edge|desktop|web portal)\b')
                  .hasMatch(lower)
              ? 'Website'
              : defaultPlatform);
      final urlMatch =
          RegExp(r'https?:\/\/[^\s)]+', caseSensitive: false).firstMatch(desc);
      return ParsedTicketDraft(
        description: desc,
        platform: plat == 'Mobile App' ? 'Mobile App' : 'Website',
        evidenceLink: urlMatch?.group(0) ?? '',
      );
    }).toList();
  }

  /// Parses free-form multi-issue paragraphs or sequentially numbered lists into
  /// separate tickets using Google Gemini with the logged-in Gmail user's OAuth token,
  /// scrubbing all leading sequential issue numbers from every parsed ticket.
  Future<List<ParsedTicketDraft>> parseMultiIssuesWithGemini({
    required String rawText,
    required String defaultPlatform,
  }) async {
    final cleanedInput = rawText.trim();
    if (cleanedInput.isEmpty) {
      throw Exception('Please describe one or more issues to parse.');
    }

    // Ensure a fresh Gemini OAuth token is obtained/refreshed if signed in via Google SSO or granted
    if (_isGeminiTokenStale) {
      bool granted = false;
      if (_authMethod != 'password' || _geminiPermissionGranted) {
        granted = await _ensureFreshGeminiAccessToken();
      }
      if (!granted || _geminiAccessToken.isEmpty) {
        if (apiBaseUrl.isNotEmpty) {
          final res = await http
              .post(
                Uri.parse('$apiBaseUrl/api/issues/parse-multi'),
                headers: _jsonHeaders(),
                body: jsonEncode({
                  'rawText': cleanedInput,
                  'defaultPlatform': defaultPlatform,
                }),
              )
              .timeout(const Duration(seconds: 35));
          final data = jsonDecode(res.body) as Map<String, dynamic>;
          if (res.statusCode >= 300 || data['ok'] == false) {
            throw Exception(data['error'] ?? 'Failed to parse issues.');
          }
          final rawTickets = (data['tickets'] as List?) ?? const [];
          return rawTickets.whereType<Map>().map((item) {
            final plat = (item['platform'] ?? defaultPlatform).toString() ==
                    'Mobile App'
                ? 'Mobile App'
                : 'Website';
            return ParsedTicketDraft(
              description: scrubSequentialNumberPrefix(
                  (item['description'] ?? '').toString()),
              platform: plat,
              evidenceLink: (item['evidenceLink'] ?? '').toString().trim(),
            );
          }).where((d) => d.description.isNotEmpty).toList();
        }
        if (_authMethod == 'password') {
          return _deterministicSplitIssuesLocal(cleanedInput, defaultPlatform);
        }
        throw Exception(
          'Google Gemini permission is required to parse multiple issues with your signed-in Gmail account.',
        );
      }
    }

    return _callGeminiGenerateContent(
      rawText: cleanedInput,
      defaultPlatform: defaultPlatform,
      allowTokenRefreshRetry: true,
    );
  }

  String _cachedWorkingGeminiModel = '';

  static const List<String> _preferredGeminiModels = <String>[
    'gemini-flash-latest',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite',
    'gemini-4-hydrogen',
    'gemini-3-flash-preview',
    'gemini-2.5-flash',
  ];

  bool _isEligibleGeminiTextModel(String id) {
    final lower = id.toLowerCase();
    if (!lower.startsWith('gemini-')) return false;
    const excluded = <String>[
      'embedding',
      'tts',
      'image',
      'imagen',
      'veo',
      'live',
      'audio',
      'aqa',
      'robotics',
      'computer-use',
      ' omni',
      'omni-',
    ];
    for (final ex in excluded) {
      if (lower.contains(ex)) return false;
    }
    return true;
  }

  Future<List<String>> _resolveGeminiCandidateModels(String bearerToken) async {
    final ordered = <String>[];
    void addUnique(String m) {
      final clean = m.trim().replaceFirst(RegExp(r'^models/'), '');
      if (clean.isNotEmpty && !ordered.contains(clean)) {
        ordered.add(clean);
      }
    }

    if (_cachedWorkingGeminiModel.isNotEmpty) {
      addUnique(_cachedWorkingGeminiModel);
    }

    // Query live models enabled on the user's Google Cloud project via v1beta/models
    try {
      final listRes = await http
          .get(
            Uri.parse(
                'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100'),
            headers: {'Authorization': 'Bearer $bearerToken'},
          )
          .timeout(const Duration(seconds: 12));
      if (listRes.statusCode == 200) {
        final data = jsonDecode(listRes.body) as Map<String, dynamic>;
        final rawModels = (data['models'] as List?) ?? const [];
        final available = <String>[];
        for (final item in rawModels) {
          if (item is! Map) continue;
          final methods =
              ((item['supportedGenerationMethods'] as List?) ?? const [])
                  .map((e) => e.toString())
                  .toList();
          if (!methods.contains('generateContent')) continue;
          final id = (item['name'] ?? '')
              .toString()
              .replaceFirst(RegExp(r'^models/'), '');
          if (_isEligibleGeminiTextModel(id)) {
            available.add(id);
          }
        }
        // First add preferred models that are confirmed available in this project
        for (final pref in _preferredGeminiModels) {
          if (available.contains(pref)) addUnique(pref);
        }
        // Next add any other available flash / lite / hydrogen / pro text models
        final remaining = available.where((m) => !ordered.contains(m)).toList()
          ..sort((a, b) {
            int score(String s) {
              if (s.contains('flash-latest')) return 0;
              if (s.contains('3.8-flash')) return 1;
              if (s.contains('3.6-flash')) return 2;
              if (s.contains('3.5-flash')) return 3;
              if (s.contains('flash')) return 4;
              if (s.contains('hydrogen')) return 5;
              return 6;
            }
            return score(a).compareTo(score(b));
          });
        for (final rem in remaining) {
          addUnique(rem);
        }
      }
    } catch (_) {}

    for (final pref in _preferredGeminiModels) {
      addUnique(pref);
    }
    return ordered;
  }

  Map<String, dynamic> _extractGeminiJsonMap(Map<String, dynamic> decoded) {
    final candidates = (decoded['candidates'] as List?) ?? const [];
    if (candidates.isEmpty) {
      throw Exception('Gemini returned no candidates.');
    }
    final parts =
        (candidates.first['content']?['parts'] as List?) ?? const [];
    if (parts.isEmpty) {
      throw Exception('Gemini returned an empty response.');
    }

    // Iterate in reverse so Gemini 3.x/4.x thinking parts ("thought": true) are skipped
    String chosenText = '';
    for (final p in parts.reversed) {
      if (p is! Map) continue;
      if (p['thought'] == true) continue;
      final t = (p['text'] ?? '').toString().trim();
      if (t.isNotEmpty) {
        chosenText = t;
        break;
      }
    }
    if (chosenText.isEmpty) {
      chosenText = (parts.last['text'] ?? '{}').toString().trim();
    }

    // Strip optional markdown code fences if present
    var cleaned = chosenText
        .replaceFirst(RegExp(r'^```(?:json)?\s*', caseSensitive: false), '')
        .replaceFirst(RegExp(r'\s*```$'), '')
        .trim();
    final firstBrace = cleaned.indexOf('{');
    final lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      cleaned = cleaned.substring(firstBrace, lastBrace + 1);
    }
    return Map<String, dynamic>.from(jsonDecode(cleaned) as Map);
  }

  Future<Map<String, dynamic>> _invokeGeminiStructuredJson({
    required String systemPrompt,
    required String userPrompt,
    required Map<String, dynamic> responseSchema,
    required Duration timeout,
    required bool allowTokenRefreshRetry,
  }) async {
    final modelsToTry = await _resolveGeminiCandidateModels(_geminiAccessToken);
    http.Response? lastRes;

    Map<String, dynamic> buildPayload({required bool includeSchema}) {
      return <String, dynamic>{
        'systemInstruction': {
          'parts': [
            {'text': systemPrompt}
          ]
        },
        'contents': [
          {
            'role': 'user',
            'parts': [
              {'text': userPrompt}
            ]
          }
        ],
        'generationConfig': {
          'responseMimeType': 'application/json',
          if (includeSchema) 'responseSchema': responseSchema,
        },
      };
    }

    for (final model in modelsToTry) {
      var res = await http
          .post(
            Uri.parse(
                'https://generativelanguage.googleapis.com/v1beta/models/$model:generateContent'),
            headers: {
              'Authorization': 'Bearer $_geminiAccessToken',
              'Content-Type': 'application/json',
            },
            body: jsonEncode(buildPayload(includeSchema: true)),
          )
          .timeout(timeout);

      lastRes = res;

      if (res.statusCode == 401 && allowTokenRefreshRetry) {
        final refreshed =
            await _ensureFreshGeminiAccessToken(forceInvalidate: true);
        if (refreshed && _geminiAccessToken.isNotEmpty) {
          return _invokeGeminiStructuredJson(
            systemPrompt: systemPrompt,
            userPrompt: userPrompt,
            responseSchema: responseSchema,
            timeout: timeout,
            allowTokenRefreshRetry: false,
          );
        }
      }

      // Some preview/lite models reject complex responseSchema with 400; retry with JSON mimeType only
      if (res.statusCode == 400) {
        final retryRes = await http
            .post(
              Uri.parse(
                  'https://generativelanguage.googleapis.com/v1beta/models/$model:generateContent'),
              headers: {
                'Authorization': 'Bearer $_geminiAccessToken',
                'Content-Type': 'application/json',
              },
              body: jsonEncode(buildPayload(includeSchema: false)),
            )
            .timeout(timeout);
        if (retryRes.statusCode >= 200 && retryRes.statusCode < 300) {
          res = retryRes;
          lastRes = retryRes;
        }
      }

      // Skip retired, restricted, or unavailable models (404 / 400 unsupported model)
      if (res.statusCode == 404 || res.statusCode == 400) {
        if (_cachedWorkingGeminiModel == model) {
          _cachedWorkingGeminiModel = '';
        }
        continue;
      }

      if (res.statusCode >= 200 && res.statusCode < 300) {
        _cachedWorkingGeminiModel = model;
        final decoded = jsonDecode(res.body) as Map<String, dynamic>;
        return _extractGeminiJsonMap(decoded);
      }

      String apiMsg = 'Gemini HTTP ${res.statusCode}';
      try {
        final errBody = jsonDecode(res.body) as Map<String, dynamic>;
        final msg = (errBody['error']?['message'] ?? '').toString();
        if (msg.isNotEmpty) apiMsg = msg;
      } catch (_) {}

      if (res.statusCode == 403 &&
          (apiMsg.contains('Generative Language API') ||
              apiMsg.contains('has not been used') ||
              apiMsg.contains('SERVICE_DISABLED'))) {
        throw Exception(
          'Enable the "Generative Language API" in your Google Cloud Console project (APIs & Services → Library → Generative Language API), then try again.',
        );
      }
      throw Exception(apiMsg);
    }

    String detail = '${lastRes?.statusCode ?? 'no response'}';
    try {
      if (lastRes != null && lastRes.body.isNotEmpty) {
        final errBody = jsonDecode(lastRes.body) as Map<String, dynamic>;
        final msg = (errBody['error']?['message'] ?? '').toString();
        if (msg.isNotEmpty) detail = '$detail — $msg';
      }
    } catch (_) {}
    throw Exception('Unable to reach Google Gemini ($detail).');
  }

  Future<List<ParsedTicketDraft>> _callGeminiGenerateContent({
    required String rawText,
    required String defaultPlatform,
    required bool allowTokenRefreshRetry,
  }) async {
    final systemPrompt = '''
You are an expert CDK dealership software issue triage parser.
Split the user's input into separate, distinct issue tickets and return JSON {"tickets": [{"description": "...", "platform": "Website|Mobile App", "evidenceLink": ""}]}.
Rules:
1. Whether the user provides a paragraph describing multiple issues, bullet points, or sequentially numbered issues (such as "1. ... 2. ...", "1) ... 2) ...", "(1) ... (2) ...", "#1: ... #2: ...", or "Issue 1 - ..."), extract each distinct issue into its own separate ticket.
2. CRITICAL: Completely scrub and remove all sequential numbering, list markers, bullet characters, or issue-index labels (e.g., "1.", "2)", "#3:", "Issue 4 -") from the start of every ticket description. Preserve numbers that are genuinely part of the technical issue itself (such as HTTP 404, 2026 model year, or "30 seconds").
3. Keep each ticket description clear, complete, and self-contained.
4. Set "platform" to "Mobile App" if that specific issue explicitly mentions the mobile app/phone/iOS/Android app, "Website" if it explicitly mentions the website/browser/portal, or "$defaultPlatform" when not explicitly stated.
5. Extract any URL specifically tied to an issue into "evidenceLink", or "" if none.
''';

    final responseSchema = <String, dynamic>{
      'type': 'OBJECT',
      'properties': {
        'tickets': {
          'type': 'ARRAY',
          'items': {
            'type': 'OBJECT',
            'properties': {
              'description': {'type': 'STRING'},
              'platform': {
                'type': 'STRING',
                'enum': ['Website', 'Mobile App']
              },
              'evidenceLink': {'type': 'STRING'},
            },
            'required': ['description', 'platform'],
          },
        },
      },
      'required': ['tickets'],
    };

    final parsedObj = await _invokeGeminiStructuredJson(
      systemPrompt: systemPrompt,
      userPrompt: rawText,
      responseSchema: responseSchema,
      timeout: const Duration(seconds: 40),
      allowTokenRefreshRetry: allowTokenRefreshRetry,
    );

    final rawTickets = (parsedObj['tickets'] as List?) ?? const [];
    final drafts = <ParsedTicketDraft>[];
    for (final item in rawTickets) {
      if (item is! Map) continue;
      final scrubbedDesc =
          scrubSequentialNumberPrefix((item['description'] ?? '').toString());
      if (scrubbedDesc.isEmpty) continue;
      final platRaw = (item['platform'] ?? defaultPlatform).toString();
      final plat = platRaw == 'Mobile App'
          ? 'Mobile App'
          : (platRaw == 'Website' ? 'Website' : defaultPlatform);
      final link = (item['evidenceLink'] ?? '').toString().trim();
      drafts.add(
        ParsedTicketDraft(
          description: scrubbedDesc,
          platform: plat,
          evidenceLink: link,
        ),
      );
    }

    if (drafts.isEmpty) {
      throw Exception('No valid issues could be extracted from the text.');
    }
    return drafts;
  }

  /// Creates multiple separate tickets atomically in Google Drive & Google Sheets.
  Future<List<CdkIssue>> submitBatchIssues({
    required List<ParsedTicketDraft> drafts,
    String sharedEvidenceLink = '',
    List<StagedUploadFile> sharedFiles = const <StagedUploadFile>[],
    int? sharedUrgency,
  }) async {
    if (drafts.isEmpty) return const <CdkIssue>[];
    await _ensureSignedInForMutation();

    if (!kIsWeb && (_accessToken.isNotEmpty || _signedIn)) {
      if (_isAccessTokenStale) {
        await _ensureFreshDriveAccessToken(
          forceInvalidate: _accessToken.isNotEmpty,
        );
      }
    }

    if (!kIsWeb && _accessToken.isNotEmpty) {
      _isSyncing = true;
      notifyListeners();
      try {
        final createdList =
            await _runWithDriveAuthRetry<List<CdkIssue>>((token) async {
          final folders = await _ensureDriveFolders(token);
          _driveRootFolderId = folders.$1;
          _driveAttFolderId = folders.$2;
          final pulled =
              await _pullDbJsonFromDrive(token, _driveRootFolderId);
          if (pulled.$1.isNotEmpty) _driveDbFileId = pulled.$1;
          if (pulled.$2 != null) _mergeRemoteSnapshotIntoLocal(pulled.$2!);

          final uploadedAtts = <IssueAttachment>[];
          for (final f in sharedFiles) {
            final att = await _uploadStagedFileToDrive(
              token,
              _driveAttFolderId,
              f,
            );
            uploadedAtts.add(att);
          }

          var nextNum = max(
            _nextIssueNumber,
            _issues.fold<int>(1000, (prev, el) => max(prev, el.issueNumber)) +
                1,
          );

          final builtList = <CdkIssue>[];
          final baseMs = DateTime.now().millisecondsSinceEpoch;
          for (var i = 0; i < drafts.length; i++) {
            final d = drafts[i];
            final cleanDesc = scrubSequentialNumberPrefix(d.description);
            if (cleanDesc.isEmpty) continue;
            final stamp = DateTime.fromMillisecondsSinceEpoch(baseMs + i)
                .toUtc()
                .toIso8601String();
            final num = nextNum++;
            final link = d.evidenceLink.trim().isNotEmpty
                ? d.evidenceLink.trim()
                : sharedEvidenceLink.trim();
            final cleanUrg =
                CdkIssue.normalizeUrgency(d.urgency ?? sharedUrgency);

            builtList.add(
              CdkIssue(
                id: 'iss_${baseMs}_${i}_${Random().nextInt(99999)}',
                issueCode: 'CDK-$num',
                issueNumber: num,
                platform: d.platform,
                description: cleanDesc,
                evidenceLink: link,
                status: 'Open',
                urgency: cleanUrg,
                attachments: uploadedAtts,
                notes: const <IssueNote>[],
                createdByEmail: _userEmail,
                createdByName: _userName.isNotEmpty ? _userName : _userEmail,
                createdAt: stamp,
                updatedAt: stamp,
                statusUpdatedAt: stamp,
                urgencyUpdatedAt: cleanUrg != null ? stamp : '',
              ),
            );
          }

          _nextIssueNumber = nextNum;
          return builtList;
        });

        if (createdList.isNotEmpty) {
          _lastUsedPlatform = createdList.last.platform;
          _issues = <CdkIssue>[...createdList.reversed, ..._issues];
        }
        await _saveAndroidLocalStore();
        await syncOnAppOpen(pushAfterMerge: true);
        return createdList;
      } finally {
        _isSyncing = false;
        notifyListeners();
      }
    }

    // Fallback sequential creation via backend server
    final out = <CdkIssue>[];
    for (var i = 0; i < drafts.length; i++) {
      final d = drafts[i];
      final iss = await submitNewIssue(
        platform: d.platform,
        description: scrubSequentialNumberPrefix(d.description),
        evidenceLink: d.evidenceLink.isNotEmpty
            ? d.evidenceLink
            : sharedEvidenceLink,
        urgency: d.urgency ?? sharedUrgency,
        files: i == 0 ? sharedFiles : const <StagedUploadFile>[],
      );
      out.add(iss);
    }
    return out;
  }

  // ===========================================================================
  // Page 3: Google Gemini Causal Analysis, Coding Changes & CRM UI Methodology
  // ===========================================================================

  /// Summarizes logged CDK issues, identifies causal links across Website & Mobile App,
  /// hypothesizes the fastest high-impact coding fixes, and recommends core CRM UI
  /// methodologies tailored to Preston Automotive Group's multi-location dealerships.
  Future<CdkGeminiInsightsReport> generateGeminiIssueInsights({
    String platformScope = 'All Platforms',
    bool includeResolved = true,
  }) async {
    final scopedIssues = _issues.where((issue) {
      if (!includeResolved && issue.status == 'Resolved') return false;
      if (platformScope == 'Website' && issue.platform != 'Website') {
        return false;
      }
      if (platformScope == 'Mobile App' && issue.platform != 'Mobile App') {
        return false;
      }
      return true;
    }).toList();

    if (scopedIssues.isEmpty) {
      throw Exception(
        'No matching CDK issues found for $platformScope${includeResolved ? '' : ' (excluding Resolved)'}. Log at least one issue first or broaden your filter.',
      );
    }

    if (_isGeminiTokenStale) {
      final granted = await _ensureFreshGeminiAccessToken();
      if (!granted || _geminiAccessToken.isEmpty) {
        if (kIsWeb && apiBaseUrl.isNotEmpty) {
          final res = await http
              .post(
                Uri.parse('$apiBaseUrl/api/issues/insights'),
                headers: _jsonHeaders(),
                body: jsonEncode({
                  'platformScope': platformScope,
                  'includeResolved': includeResolved,
                }),
              )
              .timeout(const Duration(seconds: 50));
          final data = jsonDecode(res.body) as Map<String, dynamic>;
          if (res.statusCode >= 300 || data['ok'] == false) {
            throw Exception(
                data['error'] ?? 'Failed to generate Gemini insights.');
          }
          final report = CdkGeminiInsightsReport.fromJson(
            Map<String, dynamic>.from(data['report'] as Map),
          );
          _latestInsightsReport = report;
          notifyListeners();
          return report;
        }
        throw Exception(
          'Google Gemini permission is required to analyze CDK issues using your signed-in Gmail account.',
        );
      }
    }

    final report = await _callGeminiInsightsApi(
      scopedIssues: scopedIssues,
      platformScope: platformScope,
      allowTokenRefreshRetry: true,
    );

    _latestInsightsReport = report;
    await _saveAndroidLocalStore();
    notifyListeners();
    // Push updated insights snapshot to Google Drive so all devices stay in sync
    unawaited(syncOnAppOpen(pushAfterMerge: true));
    return report;
  }

  Future<CdkGeminiInsightsReport> _callGeminiInsightsApi({
    required List<CdkIssue> scopedIssues,
    required String platformScope,
    required bool allowTokenRefreshRetry,
  }) async {
    final systemPrompt = '''
You are a Principal Automotive CRM Systems Architect, Staff Full-Stack Debugger, and Enterprise UX Director advising CDK engineering leadership.

CRITICAL DOMAIN CONTEXT:
- CDK is an enterprise automotive CRM (Customer Relationship Management) application actively used across MULTIPLE dealership locations (rooftops) in the Preston Automotive Group of Dealerships.
- Dealership staff across Preston Automotive Group rooftops (Sales Consultants on the lot using the Mobile App, BDC Agents handling high-volume multi-store internet leads/calls on the Website, Sales Managers desking deals and switching store contexts, and Finance/Service coordinators) rely on seamless real-time sync between CDK's Website and CDK's Mobile App.
- Multi-location dealership CRM pain points frequently involve multi-rooftop store/tenant context switching, shared customer/lead record locking, cross-rooftop lead routing, mobile auth/token session drops on dealership Wi-Fi-to-cellular transitions, unindexed CRM activity/lead queries, and fragmented UI workflows between Website and Mobile App.

YOUR TASK:
Analyze the reported CDK CRM issues below and produce a deeply insightful, actionable engineering & UX report with 4 sections:
1. executiveSummary & prestonOperationalImpact:
   - Summarize the reported CDK issues and explain how they impact day-to-day CRM operations, lead response speed, showroom productivity, and cross-rooftop coordination across Preston Automotive Group dealerships.
2. causalLinks:
   - Group related issues (citing exact Issue IDs like "CDK-1001") and uncover shared underlying root causes or causal chains linking Website and Mobile App symptoms (e.g., race conditions, token/session refresh failures, N+1 multi-rooftop queries, missing idempotency, state desynchronization).
3. quickestCodingChanges:
   - Hypothesize and rank (priorityRank 1, 2, 3...) the specific coding & architectural changes that will MOST QUICKLY resolve the largest number of reported CDK app issues. Focus on high-leverage quick wins and concrete code-level changes (API endpoints, caching, database indexing, state stores, background sync queues, auth token interceptors).
4. coreUiMethodology:
   - Recommend core application UI/UX methodologies that CDK developers should implement to create a far more functional, resilient multi-location CRM app for Preston Automotive Group (e.g., persistent multi-rooftop context switcher & clear store badges, optimistic UI with offline-first mobile outbox for lot walkarounds, unified progressive disclosure for dense customer/lead timelines, non-blocking inline error recovery, keyboard-driven BDC triage, design/state parity across Website & Mobile App).
''';

    final serializedIssues = scopedIssues.map((iss) {
      final notesSnippet = iss.notes.isEmpty
          ? 'None'
          : iss.notes.map((n) => '${n.authorName}: ${n.text}').join(' | ');
      final urgLabel = iss.urgency != null
          ? '${iss.urgency}/5 (${CdkIssue.urgencyLabels[iss.urgency]})'
          : 'Unranked';
      return '- ${iss.issueCode} | Platform: CDK ${iss.platform} | Status: ${iss.status} | Urgency: $urgLabel | Reported: ${iss.createdAt}\n'
          '  Description: ${iss.description}\n'
          '  Notes: $notesSnippet'
          '${iss.evidenceLink.isNotEmpty ? '\n  Evidence: ${iss.evidenceLink}' : ''}';
    }).join('\n\n');

    final userPrompt = '''
Analyze these ${scopedIssues.length} CDK CRM issues (Scope: $platformScope) reported across Preston Automotive Group dealerships:

$serializedIssues
''';

    final responseSchema = <String, dynamic>{
      'type': 'OBJECT',
      'properties': {
        'executiveSummary': {'type': 'STRING'},
        'prestonOperationalImpact': {'type': 'STRING'},
        'causalLinks': {
          'type': 'ARRAY',
          'items': {
            'type': 'OBJECT',
            'properties': {
              'clusterTitle': {'type': 'STRING'},
              'relatedIssueCodes': {
                'type': 'ARRAY',
                'items': {'type': 'STRING'}
              },
              'affectedPlatforms': {'type': 'STRING'},
              'rootCauseAnalysis': {'type': 'STRING'},
              'multiLocationImpact': {'type': 'STRING'},
            },
            'required': [
              'clusterTitle',
              'relatedIssueCodes',
              'affectedPlatforms',
              'rootCauseAnalysis',
              'multiLocationImpact',
            ],
          },
        },
        'quickestCodingChanges': {
          'type': 'ARRAY',
          'items': {
            'type': 'OBJECT',
            'properties': {
              'priorityRank': {'type': 'INTEGER'},
              'changeTitle': {'type': 'STRING'},
              'speedCategory': {'type': 'STRING'},
              'resolvesIssueCodes': {
                'type': 'ARRAY',
                'items': {'type': 'STRING'}
              },
              'technicalHypothesis': {'type': 'STRING'},
              'recommendedCodeChange': {'type': 'STRING'},
            },
            'required': [
              'priorityRank',
              'changeTitle',
              'speedCategory',
              'resolvesIssueCodes',
              'technicalHypothesis',
              'recommendedCodeChange',
            ],
          },
        },
        'coreUiMethodology': {
          'type': 'ARRAY',
          'items': {
            'type': 'OBJECT',
            'properties': {
              'principleTitle': {'type': 'STRING'},
              'targetWorkflow': {'type': 'STRING'},
              'currentPainPoint': {'type': 'STRING'},
              'recommendedMethodology': {'type': 'STRING'},
            },
            'required': [
              'principleTitle',
              'targetWorkflow',
              'currentPainPoint',
              'recommendedMethodology',
            ],
          },
        },
      },
      'required': [
        'executiveSummary',
        'prestonOperationalImpact',
        'causalLinks',
        'quickestCodingChanges',
        'coreUiMethodology',
      ],
    };

    final parsedObj = await _invokeGeminiStructuredJson(
      systemPrompt:
          '$systemPrompt\nReturn valid JSON with keys: executiveSummary, prestonOperationalImpact, causalLinks, quickestCodingChanges, coreUiMethodology.',
      userPrompt: userPrompt,
      responseSchema: responseSchema,
      timeout: const Duration(seconds: 60),
      allowTokenRefreshRetry: allowTokenRefreshRetry,
    );

    parsedObj['generatedAt'] = DateTime.now().toUtc().toIso8601String();
    parsedObj['analyzedIssueCount'] = scopedIssues.length;
    parsedObj['platformScope'] = platformScope;
    return CdkGeminiInsightsReport.fromJson(parsedObj);
  }
}
