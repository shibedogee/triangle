import { Audio, expose, Node2D } from 'incline';

/** Plays music as long as the scene runs. */
export default class Music extends Node2D {
  @expose clip = 'sounds/night.mp3';
  @expose volume = 0.6;

  override onReady() {
    Audio.playMusic(this.clip, { volume: this.volume });
  }
}
