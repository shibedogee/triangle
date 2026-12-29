import { Turning } from './turning.ts'

#** Makes drops around itself, one after the other.
export default class Fountain extends Turning
  @exposed:
    drop: { type: 'prefab' }
    limit: { min: 1, max: 20 }
    interval: { unit: 's' }
  #** What it makes.
  drop: 'prefabs/drop.prefab'
  #** How many drops there can be.
  limit: 5
  #** The time from one drop to the next.
  interval: 0.1

  onReady: ->
    @turns = 0
    # Lists and objects are made here. In the class body, all fountains would share them.
    @drops = []
    @every @interval, =>
      return if @drops.length >= @limit
      angle = @drops.length / @limit * 2 * Math.PI
      @drops.push @scene.spawn @drop,
        parent: this
        position: [3 * Math.cos(angle), 3 * Math.sin(angle)]
        props: size: Random.range(0.5, 0.8)
