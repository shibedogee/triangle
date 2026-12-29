#** Hops about in the vault. The camera called VaultCamera follows it, and draws on the texture "Vault".
export default class Slime extends Node2D
  @exposed: ['far']
  #** How far a hop goes at most, in meters.
  far: 2.5

  onReady: ->
    @every 1.5, => @hop()

  hop: ->
    # The vault without its walls.
    x = Calc.clamp @position.x + Random.range(-@far, @far), 4.5, 17.5
    y = Calc.clamp @position.y + Random.range(-@far, @far), -8.5, -0.5
    @animator.play 'hop'
    @tween @position, { x, y }, duration: 0.5, ease: 'sineInOut'
