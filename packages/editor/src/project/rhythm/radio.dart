/// Bumps on each beat that is heard, and more so when a bar begins.
class Radio extends Node2D {
  @override
  void onReady() {
    own(
      Events.on('song', (event) {
        final song = event as Song;
        own(song.onBeat((beat) => bump(0.05)));
        own(song.onBar((bar) => bump(0.1)));
      }),
    );
  }

  /// Makes it larger for a moment, by about this much.
  void bump(double amount) {
    for (final name in ['Left', 'Right']) {
      final cone = find<Node2D>(name)!;
      cone.scale.set(1 + 2 * amount, 1 + 2 * amount);
      tween(cone.scale, {'x': 1, 'y': 1}, duration: 0.25);
    }
    scale.set(1 + amount / 2, 1 - amount / 2);
    tween(scale, {'x': 1, 'y': 1}, duration: 0.2);
  }
}
