import { Node2D, Random } from 'incline'

export default class Spawner extends Node2D
  @exposed: ['interval', 'limit']
  interval: 2
  limit: 5

  onReady: ->
    @every @interval, =>
      return if @scene.findAll(tag: 'slime').length >= @limit
      @scene.spawn 'prefabs/Slime.prefab', position: [Random.range(-5, 5), 0], parent: this
