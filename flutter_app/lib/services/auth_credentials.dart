import 'dart:convert';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';

class AuthenticatedLocalAccount {
  const AuthenticatedLocalAccount({
    required this.username,
    required this.displayName,
    required this.email,
    required this.role,
  });

  final String username;
  final String displayName;
  final String email;
  final String role;

  bool get isAdmin => role.toLowerCase() == 'admin';
}

class _ConfiguredCredentialRecord {
  const _ConfiguredCredentialRecord({
    required this.username,
    required this.displayName,
    required this.email,
    required this.role,
    required this.saltHex,
    required this.iterations,
    required this.derivedKeyHex,
  });

  final String username;
  final String displayName;
  final String email;
  final String role;
  final String saltHex;
  final int iterations;
  final String derivedKeyHex;
}

/// Configured application credentials stored as salted PBKDF2-HMAC-SHA256
/// derived keys so plaintext passwords never appear in repository source code.
const List<_ConfiguredCredentialRecord> _configuredAccounts =
    <_ConfiguredCredentialRecord>[
  _ConfiguredCredentialRecord(
    username: 'ObiOnyeador',
    displayName: 'Obi Onyeador',
    email: 'sending2obi@gmail.com',
    role: 'Admin',
    saltHex: '9f4b2e7c1d8a5063e4f9128ab73c65d1',
    iterations: 60000,
    derivedKeyHex:
        'fa00cc48ee6cfd6b137f7df72201a2492b3283bded37105750da405a69e11edb',
  ),
];

Uint8List _decodeHex(String hex) {
  final clean = hex.trim();
  final out = Uint8List(clean.length ~/ 2);
  for (var i = 0; i < out.length; i++) {
    out[i] = int.parse(clean.substring(i * 2, i * 2 + 2), radix: 16);
  }
  return out;
}

bool _constantTimeBytesEqual(Uint8List a, Uint8List b) {
  if (a.length != b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff == 0;
}

/// Derives a 32-byte key using PBKDF2-HMAC-SHA256 via `package:crypto`.
Uint8List derivePbkdf2Sha256({
  required String password,
  required Uint8List salt,
  required int iterations,
}) {
  final hmac = Hmac(sha256, utf8.encode(password));
  final saltPlusBlock = Uint8List(salt.length + 4);
  saltPlusBlock.setRange(0, salt.length, salt);
  saltPlusBlock[salt.length] = 0;
  saltPlusBlock[salt.length + 1] = 0;
  saltPlusBlock[salt.length + 2] = 0;
  saltPlusBlock[salt.length + 3] = 1;

  var u = Uint8List.fromList(hmac.convert(saltPlusBlock).bytes);
  final out = Uint8List.fromList(u);
  for (var iter = 1; iter < iterations; iter++) {
    u = Uint8List.fromList(hmac.convert(u).bytes);
    for (var j = 0; j < out.length; j++) {
      out[j] ^= u[j];
    }
  }
  return out;
}

/// Verifies a username and password against configured local/admin credentials.
/// Username matching trims whitespace and is case-insensitive (`ObiOnyeador`),
/// while password verification is exact and constant-time.
AuthenticatedLocalAccount? verifyLocalAccountCredentials({
  required String username,
  required String password,
}) {
  final cleanUser = username.trim();
  if (cleanUser.isEmpty || password.isEmpty) return null;

  for (final record in _configuredAccounts) {
    if (record.username.toLowerCase() == cleanUser.toLowerCase()) {
      final saltBytes = _decodeHex(record.saltHex);
      final expectedBytes = _decodeHex(record.derivedKeyHex);
      final actualBytes = derivePbkdf2Sha256(
        password: password,
        salt: saltBytes,
        iterations: record.iterations,
      );
      if (_constantTimeBytesEqual(actualBytes, expectedBytes)) {
        return AuthenticatedLocalAccount(
          username: record.username,
          displayName: record.displayName,
          email: record.email,
          role: record.role,
        );
      }
      return null;
    }
  }
  return null;
}
