import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { Component, computed, inject, input, output } from '@angular/core';
import { Command } from '../../../engine/types';
import { PlayerView } from '../../../engine/view';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { UIButton } from '../../../ui';
import { GameCommands, Label } from '../game-commands';

/** A button of the dock: the command, how it is called and its icon. */
interface DockButton {
  command: Command;
  label: Label;
  icon: string;
  primary: boolean;
}

/** Material Symbols name per command type, for the commands that have a button. */
const ICONS: Partial<Record<Command['type'], string>> = {
  mulligan: 'autorenew',
  gainCredit: 'paid',
  drawCard: 'style',
  endTurn: 'skip_next',
  purge: 'cleaning_services',
  removeTag: 'label_off',
  continue: 'arrow_forward',
  jackOut: 'logout',
  pass: 'block',
  access: 'visibility',
  trash: 'delete',
  decline: 'close',
  choose: 'check',
};

/** A choice with more answers than this goes into a menu instead of a row of buttons. */
const MAX_INLINE_CHOICES = 3;

/**
 * The commands that are not about a card on the board nor a run: the basic actions, ending the turn,
 * going on or jacking out, passing, the answers to a choice, the mulligan. With the prompt that says
 * what is being asked. It is a plain row (it lives in the middle of the app header during a game) and
 * only turns the engine's legal commands into buttons.
 */
@Component({
  selector: 'app-game-actions',
  imports: [UIButton, TranslatePipe, CdkMenuTrigger, CdkMenu, CdkMenuItem],
  templateUrl: './game-actions.html',
  styleUrl: './game-actions.scss',
})
export class GameActions {
  private commands = inject(GameCommands);

  public view = input.required<PlayerView>();
  /** The legal commands of the viewer (empty when it is not their decision). */
  public legal = input<Command[]>([]);
  public command = output<Command>();
  /** The name of whoever is deciding, when it is the bot taking its time: shown in place of "waiting". */
  public thinking = input<string | null>(null);

  public prompt = computed<Label | null>(() => {
    const name = this.thinking();
    return name ? { key: 'game.prompt.thinking', args: [name] } : this.commands.prompt(this.view());
  });
  /** It is the viewer's turn to decide (else the prompt only says to wait). */
  public mine = computed(() => this.legal().length > 0);

  private buttons = computed<DockButton[]>(() => {
    const view = this.view();
    const clicksLeft = view.players[view.viewer].clicks;
    return this.legal()
      .filter((c) => this.commands.isGlobal(view, c))
      .map((command) => ({
        command,
        label: this.commands.label(view, command),
        icon: ICONS[command.type] ?? 'bolt',
        // the main way on: keeping the hand, going on, ending a turn with nothing left to spend
        primary:
          (command.type === 'mulligan' && command.keep) ||
          command.type === 'continue' ||
          (command.type === 'endTurn' && clicksLeft === 0),
      }));
  });

  /** Everything but the answers to a choice. */
  public actions = computed(() => this.buttons().filter((b) => b.command.type !== 'choose'));
  private choices = computed(() => this.buttons().filter((b) => b.command.type === 'choose'));
  /** The few answers shown as buttons. */
  public inlineChoices = computed(() =>
    this.choices().length <= MAX_INLINE_CHOICES ? this.choices() : [],
  );
  /** The many answers shown in a menu. */
  public menuChoices = computed(() =>
    this.choices().length > MAX_INLINE_CHOICES ? this.choices() : [],
  );

  protected send(command: Command): void {
    this.command.emit(command);
  }
}
