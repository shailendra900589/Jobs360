import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Abstraction for secure storage of refresh credentials (uses platform Keychain/Keystore in prod,
/// and allows deterministic in-memory fake in unit/widget/integration tests).
abstract class SecureTokenStore {
  Future<String?> readRefreshToken();
  Future<void> writeRefreshToken(String token);
  Future<void> clearAll();
}

class DeviceSecureTokenStore implements SecureTokenStore {
  DeviceSecureTokenStore({FlutterSecureStorage? storage})
      : _storage = storage ??
            const FlutterSecureStorage(
              aOptions: AndroidOptions(encryptedSharedPreferences: true),
              iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device),
            );

  static const _refreshKey = 'kaamsetu_refresh_token_v3';
  final FlutterSecureStorage _storage;

  @override
  Future<String?> readRefreshToken() async {
    try {
      return await _storage.read(key: _refreshKey);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> writeRefreshToken(String token) async {
    await _storage.write(key: _refreshKey, value: token);
  }

  @override
  Future<void> clearAll() async {
    try {
      await _storage.delete(key: _refreshKey);
    } catch (_) {}
  }
}

class InMemorySecureTokenStore implements SecureTokenStore {
  String? _refreshToken;

  @override
  Future<String?> readRefreshToken() async => _refreshToken;

  @override
  Future<void> writeRefreshToken(String token) async {
    _refreshToken = token;
  }

  @override
  Future<void> clearAll() async {
    _refreshToken = null;
  }
}
