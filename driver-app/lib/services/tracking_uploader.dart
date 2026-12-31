import 'dart:async';
import 'package:dio/dio.dart';
import '../core/constants/app_constants.dart';
import '../models/gps_point.dart';
import 'gps_queue.dart';

/// Uploads GPS points to the tracker endpoint. On failure the point is queued
/// locally; a background flush drains the queue in batches once online.
class TrackingUploader {
  final Dio _dio;
  final GpsQueue _queue;
  Future<void>? _flushTask;
  bool _sending = false;
  final List<GpsPoint> _deferred = <GpsPoint>[];
  TrackingUploader(this._dio, this._queue);

  /// Try to send [point] immediately; queue it if the request fails.
  Future<void> submit(GpsPoint point) async {
    if (_sending) {
      // The point currently being sent is older; defer this fix in memory so a
      // timeout cannot cause the older failed point to be appended after it.
      _deferred.add(point);
      return;
    }
    if (_queue.length > 0) {
      await _queue.add(point);
      unawaited(flush());
      return;
    }
    _sending = true;
    try {
      await _dio.post(ApiConfig.trackerLocation, data: point.toJson());
    } catch (_) {
      await _queue.add(point);
    } finally {
      _sending = false;
    }
    // Drain older offline fixes after the current live point is safe.
    if (_queue.length > 0 || _deferred.isNotEmpty) unawaited(flush());
  }

  /// Flush queued points in batches. Stops on the first failure (keeps order).
  Future<void> flush() async {
    if (_flushTask != null) return _flushTask!;
    if (_sending) return;
    final task = _flushPending();
    _flushTask = task;
    try {
      await task;
    } finally {
      _flushTask = null;
    }
  }

  Future<void> _flushPending() async {
    _sending = true;
    try {
      while (_queue.length > 0 || _deferred.isNotEmpty) {
        // Defer additions while a request is in flight, then persist them after
        // all older queue entries. This preserves timestamp order offline.
        while (_deferred.isNotEmpty) {
          await _queue.add(_deferred.removeAt(0));
        }
        final batch = _queue.peek(TrackingConfig.batchFlushSize);
        if (batch.isEmpty) break;
        try {
          await _dio.post(ApiConfig.trackerBatch, data: {
            'points': batch.map((p) => p.toJson()).toList(),
          });
          await _queue.removeFirst(batch.length);
        } catch (_) {
          break; // stay offline; retry on the next live fix or connectivity event
        }
      }
    } finally {
      while (_deferred.isNotEmpty) {
        await _queue.add(_deferred.removeAt(0));
      }
      _sending = false;
    }
  }
}
