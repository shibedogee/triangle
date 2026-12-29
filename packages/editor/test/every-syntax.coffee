import Base, { Node2D, Random as Chance } from 'incline'
import * as Helpers from './helpers'
export { Chance }
export { default as Other } from './other'
export limit = 5

### A comment
  over several lines ###
###* @param {number} amount ###
double = (amount) -> amount * 2
halve = (amount = 1, { by: part = 2, rest... }, others...) => amount / part

# Values
values = [1, 0x1F, 0b101, 0o17, 1_000, 1.5e-3, .5, Infinity, NaN, null, undefined]
large = 10n
answers = [true, false, yes, no, on, off]
texts = ['it\'s', "a #{values[0] + { a: "deep #{1}" }.a} b", '''one
  two''', """three #{double 4}
  four"""]
patterns = [/a[/]b/gi, ///
  \d+ # digits
  #{values.length}
///y]
plain = `Math.max(1, 2)`
settings =
  name: 'x'
  'quoted key': 1
  "made #{limit}": 2
  [limit]: 3
  if: 4
  nested: { a: 1, double, values... }
  act: (x) -> x

# Operators
a = b = 1
a += 2; a -= 1; a *= 3; a /= 2; a %= 5; a **= 2; a //= 2; a %%= 3
a or= 1; a and= 2; a ?= 3; a ||= 4; a &&= 5
a <<= 1; a >>= 1; a >>>= 0; a &= 7; a |= 8; a ^= 1
a++; --b
c = a + b - a * b / 2 % 3 ** 2 // 2 %% 3
c = a is b or a isnt 2 and not (a < b) or a <= b or a > b or a >= b
c = a == b || a != b && !a
c = ~a & b | a ^ 1 << 2 >> 1 >>> 1
c = 0 < a < 10
c = a in values or a not in values
c = 'name' of settings or 'name' not of settings
c = settings instanceof Object
c = settings not instanceof Array
c = typeof a
c = a ? b
c = a?
delete settings.name
part = values[1..2].concat values[...2], values[1..], values[..]
values[0..1] = [3, 4]
settings.nested?.a?.toFixed?(2)
settings?['name']?.length

# Taking apart
[first, second..., last] = values
[head, ..., tail] = values
{ name, nested: { a: inner }, other = 3 } = settings

# Decisions
if a then b else c
if a is 1
  b
else if a is 2
  c
else unless b
  a
unless a then b
b = 2 if a
b = 3 unless a
sign = if a > 0 then 1 else -1
word = switch
  when a < 1 then 'small'
  when a < 5, a is 7
    'middle'
  else 'large'
switch a
  when 1 then b = 1
  when 2, 3
    b = 2

# Loops
for each, index in values when each > 1
  continue if index is 2
  break
for number in [1..10] by 2 then double number
for own key, value of settings
  key + value
for letter from new Set 'abc' then letter
squares = (n * n for n in values when n)
squares = for n in [3..1]
  n * n
while a < 3 then a++
a-- until a < 0
loop
  break if b
do -> a
do (a) => a

# Mistakes
try
  double 2
catch error
  throw new Error "no: #{error.message}"
finally
  a = 0
result = try double 1 catch then 0

# Functions
count = ->
  yield 1
  yield from [2, 3]
  return
wait = (time) -> await new Promise (done) -> setTimeout done, time
nothing = ->
double(1).toFixed 2
halve 1, by: 2, -> double 3
halve 1,
  by: 2
  more: 3
values
  .map (each) -> each + 1
  .filter (each) => each > 1

class Plain
Plain::shout = -> 'a' + '!'
class Point
  constructor: (@x = 0, @y = 0) ->
  length: -> Math.sqrt @x ** 2 + @y ** 2

export default class Everything extends Node2D
  @exposed: ['speed', 'names']
  @made = 0
  @make: (x) -> new this x
  secret = 1
  speed: 5
  names: []
  "text key": 1

  constructor: (args...) ->
    super args...
    @started = no

  onReady: ->
    super()
    { x, y } = @position
    @every 2, => @step x, y
    @body.onContact (other) => @destroy() if other.name is 'Door'
    return

  onUpdate: (dt) ->
    @position.x += @speed * dt * secret
    this.rotation = @constructor.made

  step: (x, y) -> [x, y] = [y, x]
  later: => await @wait 1

debugger
return
