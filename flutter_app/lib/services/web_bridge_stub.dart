Future<List<Map<String, dynamic>>> pickBrowserFilesBridge() async =>
    const <Map<String, dynamic>>[];

void registerBrowserResumeBridge(void Function() onResume) {}

String browserOriginBridge() => '';

Future<Map<String, dynamic>> requestWebGeminiTokenBridge(
  String clientId,
  String emailHint,
) async =>
    const <String, dynamic>{'granted': false};
