#** Goes from one region of a sound to another, and hears when it comes to one.
export default class Music extends Node2D
  onReady: ->
    @music = @own Audio.play 'theme.ogg', region: 'calm', loop: true
    @own Events.on 'drums', ({ entered }) => @find('Lights').visible = entered

  #** From the next bar on.
  fight: -> @music.goTo 'fight', when: 'bar'

  win: -> @music.goTo 'fanfare', when: 'end', loop: false
