import 'dart:async';
import 'dart:ui';
import 'package:dio/dio.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_background_service/flutter_background_service.dart';
import 'package:geolocator/geolocator.dart';
import 'package:hive_flutter/hive_flutter.dart';
import '../core/constants/app_constants.dart';
import '../models/gps_point.dart';
import 'gps_queue.dart';
import 'storage_service.dart';
import 'tracking_uploader.dart';

/// Foreground service that samples and reports high-accuracy GPS during a trip,
/// including while the driver locks the phone or switches apps.
class BackgroundTrackingService {
  static final _service = FlutterBackgroundService();

  /// One-time configuration. Call from `main()` before `runApp`.
  static Future<void> init() async {
    await _service.configure(
      androidConfiguration: AndroidConfiguration(
        onStart: _onStart,
        autoStart: false,
        isForegroundMode: true,
        notificationChannelId: 'shulecloud_tracking',
        initialNotificationTitle: 'ShuleCloud Driver',
        initialNotificationContent: 'Live trip tracking active',
        foregroundServiceNotificationId: 8801,
      ),
      iosConfiguration: IosConfiguration(
        autoStart: false,
        onForeground: _onStart,
      ),
    );
  }

  /// Starts the OS foreground service before sending trip ids. The ready
  /// handshake prevents a fast trip start from racing the isolate's listeners.
  static Future<void> startTracking({
    required String driverId,
    required String busId,
    required String tripId,
  }) async {
    try {
      if (!await _service.isRunning()) {
        final ready = Completer<void>();
        final readySubscription = _service.on('ready').listen((_) {
          if (!ready.isCompleted) ready.complete();
        });
        try {
          await _service.startService();
          await ready.future.timeout(const Duration(seconds: 10));
        } on TimeoutException {
          debugPrint(
              'GPS service startup acknowledgement timed out; sending trip configuration anyway.');
        } finally {
          await readySubscription.cancel();
        }
      }
      _service.invoke(
          'config', {'driverId': driverId, 'busId': busId, 'tripId': tripId});
    } catch (e) {
      debugPrint('startTracking failed (foreground service): $e');
    }
  }

  static Future<void> stopTracking() async => _service.invoke('stop');

  static Future<bool> isRunning() => _service.isRunning();
}

/// Entry point that runs inside the background isolate.
@pragma('vm:entry-point')
Future<void> _onStart(ServiceInstance service) async {
  DartPluginRegistrant.ensureInitialized();
  await Hive.initFlutter();
  if (!Hive.isAdapterRegistered(1)) Hive.registerAdapter(GpsPointAdapter());
  await Hive.openBox<GpsPoint>(StorageKeys.gpsQueueBox);

  final storage = StorageService();
  final dio = Dio(BaseOptions(
    baseUrl: ApiConfig.baseUrl,
    connectTimeout: const Duration(seconds: 6),
    sendTimeout: const Duration(seconds: 6),
    receiveTimeout: const Duration(seconds: 6),
  ));
  final token = await storage.accessToken;
  if (token != null) dio.options.headers['Authorization'] = 'Bearer $token';
  // The background isolate needs the tenant header too, else uploads 401.
  final school = await storage.schoolCode;
  if (school != null && school.isNotEmpty) {
    dio.options.headers['x-tenant-subdomain'] = school;
  }
  final uploader = TrackingUploader(dio, GpsQueue());

  String driverId = '', busId = '', tripId = '';
  StreamSubscription<Position>? sub;
  Timer? restartTimer;
  var stopped = false;
  var lastNotificationAt = DateTime.fromMillisecondsSinceEpoch(0);

  void startLocationStream() {
    if (stopped) return;
    restartTimer?.cancel();
    sub?.cancel();
    sub = Geolocator.getPositionStream(
      locationSettings: AndroidSettings(
        accuracy: LocationAccuracy.bestForNavigation,
        distanceFilter: TrackingConfig.distanceFilterMeters,
        intervalDuration: TrackingConfig.interval,
      ),
    ).listen((pos) {
      // Ignore invalid or very weak fixes to prevent jumps caused by poor GPS.
      if (tripId.isEmpty ||
          !pos.latitude.isFinite ||
          !pos.longitude.isFinite ||
          pos.latitude < -90 ||
          pos.latitude > 90 ||
          pos.longitude < -180 ||
          pos.longitude > 180 ||
          !pos.accuracy.isFinite ||
          pos.accuracy <= 0 ||
          pos.accuracy > 100) {
        return;
      }
      final point = GpsPoint(
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed: pos.speed.isFinite ? pos.speed : 0,
        heading: pos.heading.isFinite ? pos.heading : 0,
        accuracy: pos.accuracy,
        altitude: pos.altitude.isFinite ? pos.altitude : 0,
        timestamp: pos.timestamp.millisecondsSinceEpoch,
        battery: 0,
        driverId: driverId,
        busId: busId,
        tripId: tripId,
      );

      // TrackingUploader sends one request at a time and queues samples if the
      // network cannot keep up with the GPS stream.
      unawaited(uploader.submit(point).catchError((Object error) {
        debugPrint('GPS upload error: $error');
      }));

      final now = DateTime.now();
      if (service is AndroidServiceInstance &&
          now.difference(lastNotificationAt).inSeconds >= 15) {
        lastNotificationAt = now;
        service.setForegroundNotificationInfo(
          title: 'ShuleCloud Driver - Trip Active',
          content:
              'Live location sharing - ${now.toString().substring(11, 19)}',
        );
      }
    }, onError: (Object error, StackTrace stack) {
      debugPrint('GPS stream paused; retrying in 5 seconds: $error');
      sub?.cancel();
      restartTimer = Timer(const Duration(seconds: 5), startLocationStream);
    });
  }

  service.on('config').listen((data) {
    driverId = data?['driverId'] ?? '';
    busId = data?['busId'] ?? '';
    tripId = data?['tripId'] ?? '';
    if (sub == null && tripId.isNotEmpty) startLocationStream();
  });

  service.on('stop').listen((_) async {
    stopped = true;
    restartTimer?.cancel();
    await sub?.cancel();
    await service.stopSelf();
  });

  // startTracking waits for this before sending the config event.
  service.invoke('ready');
}
