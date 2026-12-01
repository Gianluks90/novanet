import { Dialog } from '@angular/cdk/dialog';
import { TranslationKey } from '../../i18n/en';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GameActions } from '../../components/game/game-actions/game-actions';
import { GameBoard, GameStage } from '../../components/game/game-board/game-board';
import { GameStatus } from '../../components/game/game-status/game-status';
import { ConfirmDialog } from '../../components/dialogs/confirm-dialog/confirm-dialog';
import { DIALOGS_CONFIG, LOCKED_DIALOG } from '../../const/dialogConfig';
import { GamePlayer } from '../../components/game/game-player';
import { HeaderSlotDirective } from '../../directives/header-slot';
import { FirebaseService } from '../../services/firebase-service';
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

/** How long a bot "thinks" before a decision (ms), and how long what it decided stays in its bar. */
const THINK_MULLIGAN_MS = 1300;
const THINK_MS = 600;
const NOTICE_MS = 2600;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
  private firebase = inject(FirebaseService);

  /** The side the person plays; the bot plays the other one. */
  public side = signal<Side>('runner');
  private session = signal(this.newSession('runner'));
  /** Where the start of the game is: presentation, play areas coming in, decks dropping, the deal, then play. */
  public stage = signal<GameStage>('presenting');
  /** Only in `play` does the game ask anything. */
  private ready = computed(() => this.stage() === 'play');
  private board = viewChild(GameBoard);
  /** An animation is playing that the game waits for (a mulligan): no commands meanwhile. */
  private busy = signal(false);
  /** The side whose bot is deciding right now, and what it has just decided (shown for a moment). */
  public thinking = signal<Side | null>(null);
  public notice = signal<{ side: Side; key: TranslationKey; args: string[] } | null>(null);
  public thinkingName = computed(() => {
    const side = this.thinking();
    return side ? (this.players()[side].name ?? '') : null;
  });
  /** Changes with every new game: what was waiting for the last one stops. */
  private generation = 0;
  /** The generation whose bots are being run (a new game's bots may start while an old loop is still waking up). */
  private botsRunningFor = -1;
  /** Bumped after every command: the session is not a signal, so this is what the views depend on. */
  private tick = signal(0);

  public view = computed(() => {
    this.tick();
    return this.session().view(this.side());
  });

  /** Who plays each side: the person at their profile, the bot at the other. */
  public players = computed<Record<Side, GamePlayer>>(() => {
    const user = this.firebase.$user();
    const me: GamePlayer = {
      kind: 'human',
      name: user?.nickname || user?.displayName || user?.email || null,
      avatarUrl: user?.customPhotoURL || user?.photoURL || null,
    };
    const bot: GamePlayer = { kind: 'bot', name: 'Bot AI', avatarUrl: null };
    return this.side() === 'corp' ? { corp: me, runner: bot } : { corp: bot, runner: me };
  });

  /** The viewer's legal commands, only when the decision is theirs. */
  public legal = computed<Command[]>(() => {
    this.tick();
    if (!this.ready() || this.busy()) return [];
    const session = this.session();
    return session.state.pending?.player === this.side() ? session.legal() : [];
  });

  private newSession(side: Side): LocalSession {
    return new LocalSession({
      catalog: SYSTEM_GATEWAY_CATALOG,
      corp: STARTER_CORP,
      runner: STARTER_RUNNER,
      bots: [side === 'corp' ? 'runner' : 'corp'],
      // the bot answers when this page asks it, so each decision has its time on screen
      pacedBots: true,
    });
  }

  public async submit(command: Command): Promise<void> {
    // a mulligan is a small show: the hand gathers and rises, the deck is shuffled, a new hand is dealt
    const board = this.board();
    if (command.type === 'mulligan' && !command.keep && board) {
      this.busy.set(true);
      await board.playMulliganOut(command.player);
      this.apply(command);
      await board.playShuffle(command.player);
      this.busy.set(false);
    } else {
      this.apply(command);
    }
    await this.runBots();
  }

  /** The decks are dealt: from here the game asks, the bots first if the decision is theirs. */
  public async onDealt(): Promise<void> {
    this.stage.set('play');
    await this.runBots();
  }

  /**
   * While the pending decision is a bot's: it "thinks" for a moment (its bar says so), then gives its
   * command, which is shown like anyone's (a mulligan with the hand rising, the shuffle and the new
   * cards), with a note of what it decided. Stops if a new game was started meanwhile.
   */
  private async runBots(): Promise<void> {
    const generation = this.generation;
    if (this.botsRunningFor === generation) return;
    const session = this.session();
    this.botsRunningFor = generation;
    try {
      for (let guard = 0; guard < 2000; guard++) {
        const command = session.nextBotCommand();
        if (!command || generation !== this.generation) return;
        const side = command.player;
        this.thinking.set(side);
        await sleep(command.type === 'mulligan' ? THINK_MULLIGAN_MS : THINK_MS);
        if (generation !== this.generation) return;
        this.thinking.set(null);

        if (command.type === 'mulligan') {
          const board = this.board();
          if (!command.keep && board) await board.playMulliganOut(side);
          this.apply(command);
          this.announce(side, command.keep ? 'game.notice.keep' : 'game.notice.mulligan');
          if (!command.keep && board) await board.playShuffle(side);
        } else {
          this.apply(command);
        }
      }
    } finally {
      if (this.botsRunningFor === generation) this.botsRunningFor = -1;
      if (generation === this.generation) this.thinking.set(null);
    }
  }

  /** What a bot has decided, in its bar, for a moment. */
  private announce(side: Side, key: TranslationKey): void {
    const generation = this.generation;
    this.notice.set({ side, key, args: [this.players()[side].name ?? ''] });
    setTimeout(() => {
      if (generation === this.generation) this.notice.set(null);
    }, NOTICE_MS);
  }

  private apply(command: Command): void {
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
    this.generation++;
    this.thinking.set(null);
    this.notice.set(null);
    this.busy.set(false);
    this.stage.set('presenting');
    this.tick.update((n) => n + 1);
    return true;
  }

  /** The select of the side: if the new game is not started, it goes back to the side being played. */
  public async changeSide(select: HTMLSelectElement): Promise<void> {
    if (!(await this.restart(select.value as Side))) select.value = this.side();
  }
}
