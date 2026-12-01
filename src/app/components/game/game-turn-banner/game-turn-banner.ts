import { Component, input } from '@angular/core';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { UiBadge } from '../../../ui';

/**
 * The notice of a new turn, over the board: "Turn N" and under it whose it is (the label "You" / "Opponent", like the other labels of the game).
 * It fades in, holds and fades out in a second (the page removes it then) and never takes the pointer.
 */
@Component({
  selector: 'app-game-turn-banner',
  imports: [TranslatePipe, UiBadge],
  templateUrl: './game-turn-banner.html',
  styleUrl: './game-turn-banner.scss',
})
export class GameTurnBanner {
  public turn = input.required<number>();
  /** It is the viewer's turn. */
  public mine = input.required<boolean>();
}
