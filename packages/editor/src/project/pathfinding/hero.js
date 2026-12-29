import { Input, Node2D } from 'incline';

/** Walks to where you click, around the walls. */
export default class Hero extends Node2D {
  onUpdate() {
    if (Input.pressed('go')) {
      const { x, y } = Input.pointer.world;
      // A click on a wall leads to the place beside it.
      const place = this.scene.find('Ground').navmesh.nearest(x, y);
      this.scene.find('Flag').position.set(place.x, place.y);
      this.agent.goTo(place.x, place.y);
    }
    const [next] = this.agent.path;
    if (next) this.rotation = Math.atan2(next.y - this.position.y, next.x - this.position.x);
  }
}
