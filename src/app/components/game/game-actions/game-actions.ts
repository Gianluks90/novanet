import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { Component, computed, inject, input, output } from '@angular/core';
import { handLimit } from '../../../engine/engine';
import { Command, GameState } from '../../../engine/types';
import { handZone } from '../../../engine/zones';
import { TranslationKey } from '../../../i18n/en';
import { PlayerView } from '../../../engine/view';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { UiBadge, UIButton } from '../../../ui';
import { GameCommands, Label } from '../game-commands';

/** A button of the dock: the command, how it is called and the clicks it costs. */
interface DockButton {
  command: Command;
  label: Label;
  clicks: number;
  primary: boolean;
}

/** The clicks a command costs (the basic actions; the rest, answers and the like, cost none). */
const CLICK_COST: Partial<Record<Command['type'], number>> = {
  gainCredit: 1,
  drawCard: 1,
  removeTag: 1,
  purge: 3,
};

/** A basic action that is always on the bar in your action phase, disabled when it cannot be used now. */
interface Slot {
  key: string;
  label: TranslationKey;
  /** The cost as icons (the clicks, then the credits). */
  cost: string;
  /** The legal commands behind it (none: disabled). */
  commands: Command[];
  /** `run` starts choosing a server; `menu` lists the commands (one per resource); else the command is given. */
  kind: 'command' | 'run' | 'menu';
}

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
  imports: [UiBadge, UIButton, TranslatePipe, CdkMenuTrigger, CdkMenu, CdkMenuItem],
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
  /** "Run" is pressed: the servers are being chosen. */
  public runPicking = input(false);
  /** "Run" was pressed (or pressed again: no longer choosing). */
  public toggleRun = output<void>();

  public prompt = computed<Label | null>(() => {
    const name = this.thinking();
    if (name) return { key: 'game.prompt.thinking', args: [name] };
    const view = this.view();
    // discarding: how many cards are still to go (the hand over the limit)
    if (view.pending?.kind === 'discard' && view.pending.player === view.viewer && view.status !== 'ended') {
      const over = (view.zones[handZone(view.viewer)] ?? []).length - handLimit({ ...view, rngState: 0 } as unknown as GameState, view.viewer);
      if (over > 0) return { key: 'game.prompt.discardMore', args: [String(over)] };
    }
    const prompt = this.commands.prompt(view);
    // "your action" is the state of the whole turn: it says nothing, the prompt is for the questions and for waiting
    return prompt?.key === 'game.prompt.action' ? null : prompt;
  });
  /** It is the viewer's turn to decide (else the prompt only says to wait). */
  public mine = computed(() => this.legal().length > 0);

  private buttons = computed<DockButton[]>(() => {
    const view = this.view();
    return this.legal()
      // no "end the turn": a player has to spend all the clicks (CR 5.4.2), the turn ends by itself with the last one
      .filter((c) => this.commands.isGlobal(view, c) && c.type !== 'endTurn' && !(view.pending?.kind === 'action' && c.type in CLICK_COST))
      .map((command) => ({
        command,
        label: this.commands.label(view, command),
        clicks: 0,
        // the main way on: keeping the hand, going on, ending a turn with nothing left to spend
        primary: (command.type === 'mulligan' && command.keep) || command.type === 'continue',
      }));
  });

  /** The basic actions of the viewer's side, always there (disabled when not allowed) in the action phase. */
  protected slots = computed<Slot[]>(() => {
    const view = this.view();
    if (view.pending?.kind !== 'action' || !this.mine()) return [];
    const legal = this.legal();
    const of = (type: Command['type']) => legal.filter((c) => c.type === type);
    const click = (n: number) => '[click]'.repeat(n);
    const base: Slot[] = [
      { key: 'gain', label: 'game.cmd.gainCredit', cost: click(1), commands: of('gainCredit'), kind: 'command' },
      { key: 'draw', label: 'game.cmd.drawCard', cost: click(1), commands: of('drawCard'), kind: 'command' },
    ];
    return view.viewer === 'runner'
      ? [
          ...base,
          { key: 'run', label: 'game.cmd.runAny', cost: click(1), commands: of('run'), kind: 'run' },
          { key: 'tag', label: 'game.cmd.removeTagShort', cost: click(1) + ' 2[credit]', commands: of('removeTag'), kind: 'command' },
        ]
      : [
          ...base,
          { key: 'trash', label: 'game.cmd.trashResourceAny', cost: click(1) + ' 2[credit]', commands: of('trashResource'), kind: 'menu' },
          { key: 'purge', label: 'game.cmd.purge', cost: click(3), commands: of('purge'), kind: 'command' },
        ];
  });

  /** The resources the Corp can trash (one command each). */
  protected trashChoices = computed(() => this.legal().filter((c) => c.type === 'trashResource'));
  protected titleOf(command: Command): string {
    return command.type === 'trashResource' ? this.commands.titleOf(this.view(), command.objectId) : '';
  }

  protected activate(slot: Slot): void {
    if (slot.kind === 'run') this.toggleRun.emit();
    else if (slot.commands.length > 0) this.send(slot.commands[0]);
  }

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
