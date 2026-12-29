#** Plays music as long as the scene runs.
export default class Music extends Node2D
  @exposed: ['clip', 'volume']
  #** The music, as a path in the project.
  clip: 'sounds/night.mp3'
  #** 0 is silent, and 1 is as loud as the file.
  volume: 0.6

  onReady: ->
    Audio.playMusic @clip, volume: @volume
