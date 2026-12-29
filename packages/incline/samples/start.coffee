import { Button, Scenes } from 'incline'

export default class Start extends Button
  text: 'Start'

  onClick: ->
    @scene.find('Coins').text = '0'
    Scenes.load 'scenes/level_01.scene', transition: 'fade'
