Future<List<Map<String, dynamic>>> pickBrowserFilesBridge() async =>
    const <Map<String, dynamic>>[];

void registerBrowserResumeBridge(void Function() onResume) {}

String browserOriginBridge() => '';

Future<Map<String, dynamic>> requestWebGeminiTokenBridge(
  String clientId,
  String emailHint, {
  bool forceConsent = false,
}) async =>
    const <String, dynamic>{'granted': false};

Map<String, dynamic>? readWebAuthSessionBridge() => null;

void writeWebAuthSessionBridge(Map<String, dynamic>? session) {}
