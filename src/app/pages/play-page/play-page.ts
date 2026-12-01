import { Dialog } from '@angular/cdk/dialog';
import { Component, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GameActions } from '../../components/game/game-actions/game-actions';
import { GameBoard } from '../../components/game/game-board/game-board';
import { GameStatus } from '../../components/game/game-status/game-status';
import { ConfirmDialog } from '../../components/dialogs/confirm-dialog/confirm-dialog';
import { DIALOGS_CONFIG, LOCKED_DIALOG } from '../../const/dialogConfig';
import { HeaderSlotDirective } from '../../directives/header-slot';
import {
  Command,
  LocalSession,
  STARTER_CORP,
  STARTER_RUNNER,
  Side,
  SYSTEM_GATEWAY_CATALOG,
} from '../../engine';
import { TranslatePipe } from '../../i18n/translate-pipe';
import { DialogResult } from '../../models/DialogResult';
import { UiIconButton } from '../../ui';

/**
 * A game against the bot with the starter decks of System Gateway (the lobby, with the player's own
 * decks, comes later). The page owns a `LocalSession`; the board shows what the viewer sees and
 * makes the engine's legal commands clickable, and the header carries the status of the match and
 * the commands that are not about a card (see `app-game-actions`).
 */
@Component({
  selector: 'app-play-page',
  imports: [GameBoard, GameStatus, GameActions, HeaderSlotDirective, UiIconButton, TranslatePipe],
  templateUrl: './play-page.html',
  styleUrl: './play-page.scss',
})
export class PlayPage {
  private dialog = inject(Dialog);

  /** The side the person plays; the bot plays the other one. */
  public side = signal<Side>('runner');
  private session = signal(this.newSession('runner'));
  /** Bumped after every command: the session is not a signal, so this is what the views depend on. */
  private tick = signal(0);

  public view = computed(() => {
    this.tick();
    return this.session().view(this.side());
  });

  /** The viewer's legal commands, only when the decision is theirs. */
  public legal = computed<Command[]>(() => {
    this.tick();
    const session = this.session();
    return session.state.pending?.player === this.side() ? session.legal() : [];
  });

  private newSession(side: Side): LocalSession {
    return new LocalSession({
      catalog: SYSTEM_GATEWAY_CATALOG,
      corp: STARTER_CORP,
      runner: STARTER_RUNNER,
      bots: [side === 'corp' ? 'runner' : 'corp'],
    });
  }

  public submit(command: Command): void {
    const result = this.session().submit(command);
    if (!result.ok) console.error('[game]', result.error);
    this.tick.update((n) => n + 1);
  }

  /** A new game on the chosen side; asks first if the current one is still going. `false`: not started. */
  public async restart(side: Side = this.side()): Promise<boolean> {
    if (this.session().state.status !== 'ended') {
      const ref = this.dialog.open<DialogResult>(ConfirmDialog, {
        ...DIALOGS_CONFIG,
        ...LOCKED_DIALOG,
        data: {
          title: 'game.newGameTitle',
          message: 'game.newGameMessage',
          confirmLabel: 'game.newGameConfirm',
        },
      });
      const result = await firstValueFrom(ref.closed);
      if (result?.status !== 'confirmed') return false;
    }
    this.side.set(side);
    this.session.set(this.newSession(side));
    this.tick.update((n) => n + 1);
    return true;
  }

  /** The select of the side: if the new game is not started, it goes back to the side being played. */
  public async changeSide(select: HTMLSelectElement): Promise<void> {
    if (!(await this.restart(select.value as Side))) select.value = this.side();
  }
}
