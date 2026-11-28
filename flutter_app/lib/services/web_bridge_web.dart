import 'dart:convert';
import 'dart:js_interop';

@JS('cdkPickWebFiles')
external JSPromise<JSString> _cdkPickWebFiles();

@JS('cdkRegisterVisibilityResume')
external void _cdkRegisterVisibilityResume(JSFunction cb);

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
