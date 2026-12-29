import 'turning.ts';

/// The ways that moons can take.
enum Way { rings, petals }

/// Moons around a planet.
class Moons extends Turning {
  /// How many there are.
  @Expose(min: 1, max: 12)
  int count = 5;

  /// The way that they take around the planet.
  @expose
  Way way = Way.petals;

  double _time = 0;

  @override
  void onReady() => turns = 0.08;

  @override
  void onUpdate(double dt) {
    super.onUpdate(dt);
    _time += dt;
    drawing
      ..clear()
      ..circle(0, 0, 0.9, fill: 0xb79cff);
    for (var moon = 0; moon < count; moon++) {
      final angle = moon / count * 2 * pi;
      final distance = switch (way) {
        .rings => moon.isEven ? 1.8 : 2.7,
        .petals => 2.2 + 0.6 * sin(_time * 2 + angle * 2),
      };
      drawing.circle(
        cos(angle) * distance,
        sin(angle) * distance,
        0.3,
        fill: 0xffb224,
      );
    }
  }
}
