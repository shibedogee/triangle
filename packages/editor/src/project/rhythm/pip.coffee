#** Pip nods on each beat, sings with every hit, and leans to the side of the note.
export default class Pip extends Node2D
  onReady: ->
    @own Events.on 'song', (song) =>
      @own song.onBeat => @nod()
    @own Events.on 'hit', (lane) => @sing lane
    @own Events.on 'miss', => @look 'Oops', 0.5
    @look 'Quiet'

  nod: ->
    @scale.set 1.05, 0.93
    @tween @scale, { x: 1, y: 1 }, { duration: 0.25 }

  sing: (lane) ->
    @look 'Sings', 0.3
    @rotation = [-0.16, -0.05, 0.05, 0.16][lane]
    @tween this, { rotation: 0 }, { duration: 0.35 }

  #** Shows one of the three faces, and the quiet one again after some seconds.
  look: (name, seconds) ->
    @find(each).visible = each is name for each in ['Quiet', 'Sings', 'Oops']
    @back?.stop()
    @back = if seconds then @after seconds, => @look 'Quiet'
