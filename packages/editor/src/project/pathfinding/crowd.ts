import { expose, Node2D, Random, type RouteMap } from 'incline';

/** Chicks that all run after the hero. */
export default class Crowd extends Node2D {
  @expose({ type: 'prefab' }) chick = 'prefabs/chick.prefab';
  @expose({ min: 0, max: 500, step: 1 }) count = 40;
  private routes!: RouteMap;

  override onReady() {
    const { navmesh } = this.scene.find('Ground')!;
    const hero = this.scene.find('Hero')!;
    // The ways from everywhere to the hero, worked out once for all of them. This is Dijkstra's algorithm.
    this.routes = navmesh.routesTo(hero.position.x, hero.position.y);
    this.every(0.25, () => {
      if (hero.agent.moving) this.routes.goals = [hero.position];
    });
    for (let i = 0; i < this.count; i++) {
      const { x, y } = navmesh.randomPlace()!;
      const { agent } = this.scene.spawn(this.chick, { position: [x, y] });
      // Not all of them fit right beside the hero.
      agent.arriveDistance = Random.range(1, 3);
      agent.follow(this.routes);
    }
  }
}
