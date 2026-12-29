#** Loads a sound that no scene uses. The game goes on in the meantime.
export default class Boss extends Node2D
  #** Whether the music is loaded.
  isReady: false

  onReady: ->
    await Assets.load 'music/boss.ogg'
    return unless @alive
    @own Audio.play 'music/boss.ogg', loop: true
    @isReady = true

  onUpdate: (dt) -> @rotation += dt if @isReady
