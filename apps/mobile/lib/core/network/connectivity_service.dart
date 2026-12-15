import 'dart:async';
import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

class ConnectivityNotifier extends StateNotifier<bool> {
  ConnectivityNotifier({bool initialOnline = true, bool listenPlatform = true})
      : super(initialOnline) {
    if (listenPlatform) {
      _init();
    }
  }

  StreamSubscription<List<ConnectivityResult>>? _sub;

  Future<void> _init() async {
    try {
      final results = await Connectivity().checkConnectivity();
      state = results.any((r) => r != ConnectivityResult.none);
      _sub = Connectivity().onConnectivityChanged.listen((results) {
        state = results.any((r) => r != ConnectivityResult.none);
      });
    } catch (_) {
      state = true;
    }
  }

  void setOnlineForTest(bool isOnline) {
    state = isOnline;
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }
}

final connectivityProvider = StateNotifierProvider<ConnectivityNotifier, bool>(
  (ref) => ConnectivityNotifier(),
);
