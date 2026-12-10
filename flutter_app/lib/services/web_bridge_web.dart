import 'dart:convert';
import 'dart:js_interop';

@JS('cdkPickWebFiles')
external JSPromise<JSString> _cdkPickWebFiles();

@JS('cdkRegisterVisibilityResume')
external void _cdkRegisterVisibilityResume(JSFunction cb);

@JS('cdkRequestWebGeminiToken')
external JSPromise<JSString> _cdkRequestWebGeminiToken(
  JSString clientId,
  JSString emailHint,
  JSBoolean forceConsent,
);

@JS('cdkReadWebAuthSession')
external JSString _cdkReadWebAuthSession();

@JS('cdkWriteWebAuthSession')
external void _cdkWriteWebAuthSession(JSString jsonStr);

@JS('window.location.origin')
external JSString _windowOrigin;

Future<List<Map<String, dynamic>>> pickBrowserFilesBridge() async {
  try {
    final jsStr = await _cdkPickWebFiles().toDart;
    final raw = jsStr.toDart;
    if (raw.trim().isEmpty) return const <Map<String, dynamic>>[];
    final decoded = jsonDecode(raw);
    if (decoded is List) {
      return decoded
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
    }
  } catch (_) {}
  return const <Map<String, dynamic>>[];
}

void registerBrowserResumeBridge(void Function() onResume) {
  try {
    _cdkRegisterVisibilityResume(onResume.toJS);
  } catch (_) {}
}

String browserOriginBridge() {
  try {
    return _windowOrigin.toDart;
  } catch (_) {
    return '';
  }
}

Future<Map<String, dynamic>> requestWebGeminiTokenBridge(
  String clientId,
  String emailHint, {
  bool forceConsent = false,
}) async {
  try {
    final jsStr = await _cdkRequestWebGeminiToken(
      clientId.toJS,
      emailHint.toJS,
      forceConsent.toJS,
    ).toDart;
    final raw = jsStr.toDart;
    if (raw.trim().isNotEmpty) {
      return Map<String, dynamic>.from(jsonDecode(raw) as Map);
    }
  } catch (e) {
    return <String, dynamic>{'granted': false, 'error': e.toString()};
  }
  return const <String, dynamic>{'granted': false};
}

Map<String, dynamic>? readWebAuthSessionBridge() {
  try {
    final raw = _cdkReadWebAuthSession().toDart.trim();
    if (raw.isEmpty) return null;
    final decoded = jsonDecode(raw);
    if (decoded is Map) {
      return Map<String, dynamic>.from(decoded);
    }
  } catch (_) {}
  return null;
}

void writeWebAuthSessionBridge(Map<String, dynamic>? session) {
  try {
    _cdkWriteWebAuthSession(
      (session == null ? '' : jsonEncode(session)).toJS,
    );
  } catch (_) {}
}
