enum RequestCategory {
  coreApi,
  providerCall,
  fileTransfer,
  imageFetch,
}

class RequestMetricEntry {
  RequestMetricEntry({
    required this.screen,
    required this.method,
    required this.path,
    required this.category,
    required this.statusCode,
    required this.durationMs,
    required this.fromCache,
    required this.deduplicated,
    required this.timestamp,
  });

  final String screen;
  final String method;
  final String path;
  final RequestCategory category;
  final int statusCode;
  final int durationMs;
  final bool fromCache;
  final bool deduplicated;
  final DateTime timestamp;
}

class RequestMetricsTracker {
  final List<RequestMetricEntry> _entries = [];

  List<RequestMetricEntry> get entries => List.unmodifiable(_entries);

  void record({
    required String screen,
    required String method,
    required String path,
    RequestCategory category = RequestCategory.coreApi,
    required int statusCode,
    required int durationMs,
    bool fromCache = false,
    bool deduplicated = false,
  }) {
    _entries.add(
      RequestMetricEntry(
        screen: screen,
        method: method,
        path: path,
        category: category,
        statusCode: statusCode,
        durationMs: durationMs,
        fromCache: fromCache,
        deduplicated: deduplicated,
        timestamp: DateTime.now(),
      ),
    );
  }

  void clear() => _entries.clear();

  Map<String, Map<String, int>> summarizeByScreen() {
    final summary = <String, Map<String, int>>{};
    for (final e in _entries) {
      final bucket = summary.putIfAbsent(
        e.screen,
        () => {
          'core_api': 0,
          'provider_calls': 0,
          'file_transfers': 0,
          'images': 0,
          'cache_hits': 0,
          'deduplicated': 0,
          'total_ms': 0,
        },
      );
      if (e.fromCache) bucket['cache_hits'] = bucket['cache_hits']! + 1;
      if (e.deduplicated) bucket['deduplicated'] = bucket['deduplicated']! + 1;
      switch (e.category) {
        case RequestCategory.coreApi:
          bucket['core_api'] = bucket['core_api']! + 1;
        case RequestCategory.providerCall:
          bucket['provider_calls'] = bucket['provider_calls']! + 1;
        case RequestCategory.fileTransfer:
          bucket['file_transfers'] = bucket['file_transfers']! + 1;
        case RequestCategory.imageFetch:
          bucket['images'] = bucket['images']! + 1;
      }
      bucket['total_ms'] = bucket['total_ms']! + e.durationMs;
    }
    return summary;
  }
}
