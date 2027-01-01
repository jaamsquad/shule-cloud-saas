import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../providers/auth_provider.dart';
import '../../providers/providers.dart';
import '../../widgets/app_widgets.dart';

/// Map-first driver shell with an animated, persistent bottom navigation bar.
/// Secondary tools live in a bottom sheet instead of a side drawer.
class AppShell extends ConsumerWidget {
  final Widget child;
  const AppShell({super.key, required this.child});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final online = ref.watch(onlineStatusProvider).valueOrNull ?? true;
    final path = GoRouterState.of(context).uri.path;
    final selected = _selectedTab(path);
    final keyboardOpen = MediaQuery.viewInsetsOf(context).bottom > 0;

    return Scaffold(
      backgroundColor: AppColors.pageBg,
      body: Column(
        children: [
          if (!online) const OfflineBanner(),
          Expanded(
            child: SafeArea(
              top: true,
              bottom: false,
              child: child,
            ),
          ),
        ],
      ),
      bottomNavigationBar: keyboardOpen
          ? null
          : DriverBottomBar(
              selectedIndex: selected,
              onSelect: (index) {
                if (index == 4) {
                  _openMore(context, ref);
                  return;
                }
                context.go(_driverTabs[index].path);
              },
            ),
    );
  }

  int _selectedTab(String path) {
    if (path == '/' || path == '/map') return 0;
    if (path == '/route') return 1;
    if (path == '/students' || path.startsWith('/student/')) return 2;
    if (path == '/alerts') return 3;
    return 4;
  }

  Future<void> _openMore(BuildContext context, WidgetRef ref) async {
    final driver = ref.read(authControllerProvider).driver;
    final destination = await showModalBottomSheet<String>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _MoreSheet(driverName: driver?.name ?? 'Driver'),
    );
    if (!context.mounted || destination == null) return;
    if (destination == 'logout') {
      await confirmLogout(context, ref);
    } else {
      context.go(destination);
    }
  }
}

class _DriverTab {
  final String path;
  final String label;
  final IconData icon;
  const _DriverTab(this.path, this.label, this.icon);
}

const _driverTabs = <_DriverTab>[
  _DriverTab('/', 'Drive', Icons.navigation_rounded),
  _DriverTab('/route', 'Route', Icons.route_rounded),
  _DriverTab('/students', 'Students', Icons.people_alt_rounded),
  _DriverTab('/alerts', 'Activity', Icons.notifications_rounded),
  _DriverTab('', 'More', Icons.grid_view_rounded),
];

class DriverBottomBar extends StatelessWidget {
  final int selectedIndex;
  final ValueChanged<int> onSelect;
  const DriverBottomBar(
      {super.key, required this.selectedIndex, required this.onSelect});

  @override
  Widget build(BuildContext context) => Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          border: Border(top: BorderSide(color: Color(0xFFE8E9EB))),
          boxShadow: [
            BoxShadow(
                color: Color(0x0D111827), blurRadius: 16, offset: Offset(0, -5))
          ],
        ),
        child: SafeArea(
          top: false,
          child: SizedBox(
            height: 68,
            child: Row(
              children: [
                for (final (index, tab) in _driverTabs.indexed)
                  Expanded(
                    child: Semantics(
                      button: true,
                      selected: selectedIndex == index,
                      label: tab.label,
                      child: InkWell(
                        onTap: () => onSelect(index),
                        splashColor: AppColors.accent.withValues(alpha: 0.06),
                        highlightColor: Colors.transparent,
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            AnimatedScale(
                              scale: selectedIndex == index ? 1 : 0.94,
                              duration: const Duration(milliseconds: 180),
                              curve: Curves.easeOutBack,
                              child: AnimatedContainer(
                                duration: const Duration(milliseconds: 180),
                                curve: Curves.easeOutCubic,
                                width: selectedIndex == index ? 42 : 38,
                                height: selectedIndex == index ? 32 : 30,
                                decoration: BoxDecoration(
                                  color: selectedIndex == index
                                      ? AppColors.accent
                                      : Colors.transparent,
                                  borderRadius: BorderRadius.circular(13),
                                ),
                                child: Icon(
                                  tab.icon,
                                  size: 19,
                                  color: selectedIndex == index
                                      ? Colors.white
                                      : AppColors.slate500,
                                ),
                              ),
                            ),
                            const SizedBox(height: 3),
                            AnimatedDefaultTextStyle(
                              duration: const Duration(milliseconds: 160),
                              style: TextStyle(
                                fontSize: 10.5,
                                height: 1.1,
                                fontWeight: selectedIndex == index
                                    ? FontWeight.w800
                                    : FontWeight.w600,
                                color: selectedIndex == index
                                    ? AppColors.accent
                                    : AppColors.slate500,
                              ),
                              child: Text(tab.label),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      );
}

class _MoreSheet extends StatelessWidget {
  final String driverName;
  const _MoreSheet({required this.driverName});

  static const _actions = <_MoreActionData>[
    _MoreActionData('/overview', 'Overview', 'Trip status and quick actions',
        Icons.dashboard_outlined),
    _MoreActionData('/map', 'Live map', 'Your location and route stops',
        Icons.map_outlined),
    _MoreActionData('/scan?mode=lookup', 'Scan student card',
        'Look up or board a student', Icons.qr_code_scanner_rounded),
    _MoreActionData('/inspection', 'Vehicle inspection',
        'Complete the pre-trip check', Icons.fact_check_outlined),
    _MoreActionData('/incident', 'Report an incident',
        'Send a safety report to school', Icons.report_gmailerrorred_rounded),
    _MoreActionData('/settings', 'Account and settings',
        'Preferences and sign out', Icons.manage_accounts_outlined),
  ];

  @override
  Widget build(BuildContext context) => Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 18),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 38,
                height: 4,
                decoration: BoxDecoration(
                    color: AppColors.slate200,
                    borderRadius: BorderRadius.circular(99)),
              ),
            ),
            const SizedBox(height: 20),
            Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                      color: AppColors.slate100,
                      borderRadius: BorderRadius.circular(15)),
                  child: const Icon(Icons.person_outline_rounded,
                      color: AppColors.accent),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(driverName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w800,
                                color: AppColors.slate800)),
                        const Text('ShuleCloud Driver',
                            style: TextStyle(
                                fontSize: 12, color: AppColors.slate500)),
                      ]),
                ),
                IconButton(
                  tooltip: 'Close',
                  onPressed: () => Navigator.pop(context),
                  icon: const Icon(Icons.close_rounded,
                      color: AppColors.slate500),
                ),
              ],
            ),
            const SizedBox(height: 18),
            for (final action in _actions)
              _MoreAction(
                data: action,
                onTap: () => Navigator.pop(context, action.path),
              ),
            const SizedBox(height: 6),
            const Divider(height: 1),
            ListTile(
              contentPadding: const EdgeInsets.symmetric(horizontal: 4),
              leading: const Icon(Icons.logout_rounded, color: AppColors.error),
              title: const Text('Log out',
                  style: TextStyle(
                      fontWeight: FontWeight.w700, color: AppColors.error)),
              onTap: () => Navigator.pop(context, 'logout'),
            ),
          ],
        ),
      );
}

class _MoreActionData {
  final String path;
  final String title;
  final String subtitle;
  final IconData icon;
  const _MoreActionData(this.path, this.title, this.subtitle, this.icon);
}

class _MoreAction extends StatelessWidget {
  final _MoreActionData data;
  final VoidCallback onTap;
  const _MoreAction({required this.data, required this.onTap});

  @override
  Widget build(BuildContext context) => ListTile(
        contentPadding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
        leading: Container(
          width: 42,
          height: 42,
          decoration: BoxDecoration(
              color: AppColors.slate100,
              borderRadius: BorderRadius.circular(14)),
          child: Icon(data.icon, size: 20, color: AppColors.accent),
        ),
        title: Text(data.title,
            style: const TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w700,
                color: AppColors.slate800)),
        subtitle: Text(data.subtitle,
            style: const TextStyle(fontSize: 11.5, color: AppColors.slate500)),
        trailing:
            const Icon(Icons.chevron_right_rounded, color: AppColors.slate400),
        onTap: onTap,
      );
}

Future<void> confirmLogout(BuildContext context, WidgetRef ref) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('Log out?'),
      content: const Text(
          'You will need your School ID and password to sign in again.',
          style: TextStyle(color: AppColors.slate600)),
      actions: [
        TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel')),
        TextButton(
          onPressed: () => Navigator.pop(ctx, true),
          style: TextButton.styleFrom(foregroundColor: AppColors.error),
          child: const Text('Log out'),
        ),
      ],
    ),
  );
  if (ok != true) return;
  await ref.read(authControllerProvider.notifier).logout();
  if (context.mounted) context.go('/login');
}
