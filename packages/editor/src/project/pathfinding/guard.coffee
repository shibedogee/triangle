import { Navigation, Node2D } from 'incline'

# Wanders about, and runs after the hero when nothing is between them.
export default class Guard extends Node2D
  @exposed: ['sight']
  # How far he sees, in meters.
  sight: 14

  onReady: ->
    @hero = @scene.find 'Hero'
    @cells = Navigation.createGrid area: { x: -20, y: -11.25, width: 40, height: 22.5 }, cellSize: 0.5
    @sees = false
    @every 0.2, => @look()

  look: ->
    { x, y } = @hero.position
    isNear = Math.hypot(x - @position.x, y - @position.y) < @sight
    # Looks along the straight line of cells between them. This is Bresenham's line.
    sees = isNear and @cells.canSee @position.x, @position.y, x, y
    if sees and not @sees
      @agent.chase @hero
    else if @sees and not sees
      # To where the hero was last seen.
      @agent.goTo x, y
    else if not sees and not @agent.moving
      place = @scene.find('Ground').navmesh.randomPlace()
      @agent.goTo place.x, place.y
    @sees = sees
    @find('Sign').text.text = if not sees then '?' else if @agent.moving then '!' else 'Got you!'
