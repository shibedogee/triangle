/// Loads a sound that no scene uses. The game goes on in the meantime.
class Boss extends Node2D {
  bool isReady = false;

  @override
  Future<void> onReady() async {
    await Assets.load(['music/boss.ogg']);
    if (!alive) return;
    own(Audio.play('music/boss.ogg', loop: true));
    isReady = true;
  }

  @override
  void onUpdate(double dt) {
    if (isReady) rotation += dt;
  }
}
