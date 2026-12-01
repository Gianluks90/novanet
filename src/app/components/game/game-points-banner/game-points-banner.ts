import { Component, input } from '@angular/core';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { UiBadge } from '../../../ui';

/**
 * The notice of agenda points gained, over the board: who gained them (the You / Opponent label) and the
 * count before and after ("2 > 4"). It fades in, holds and fades out in a second and a half (the page
 * removes it then) and never takes the pointer.
 */
@Component({
  selector: 'app-game-points-banner',
  imports: [TranslatePipe, UiBadge],
  templateUrl: './game-points-banner.html',
  styleUrl: './game-points-banner.scss',
})
export class GamePointsBanner {
  /** The viewer is the one who gained the points. */
  public mine = input.required<boolean>();
  public from = input.required<number>();
  public to = input.required<number>();
  /** The agenda was stolen by the Runner (else scored by the Corp). */
  public stolen = input(false);
}
