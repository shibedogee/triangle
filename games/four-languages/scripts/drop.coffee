#** One drop of the fountain.
export default class Drop extends Node2D
  @exposed: ['size']
  #** Its radius in meters.
  size: 0.5

  onReady: -> @drawing.circle 0, 0, @size, fill: 0x9be564
