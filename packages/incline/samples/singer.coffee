# The same as singer.ts.
export default class Singer extends Node2D
  onReady: ->
    @song = @own Audio.playSynced ['band.ogg', { clip: 'voice.ogg', name: 'voice' }], delay: 2, tempo: { bpm: 120 }
    @own @song.onBeat (beat) => @nod beat
    @song.playAt @song.beatToTime(16), 'cheer.wav'

  onUpdate: ->
    @find('Note').position.y = (@song.beatToTime(8) - @song.time) * 10
    for press in Input.events 'left', 'right' when press.down
      late = @song.timeOf(press) - @song.beatToTime 8
      @song.track('voice').muted = Math.abs(late) > 0.1
      Debug.log "#{Math.round late * 1000} ms"
    return

  nod: (beat) ->
    @rotation = if beat % 2 is 0 then 0.1 else -0.1
    @tween this, { rotation: 0 }, { duration: 0.2 }
