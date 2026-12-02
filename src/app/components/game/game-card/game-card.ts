import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { CardObject, Command } from '../../../engine/types';
import { CardImage } from '../../card-image/card-image';
import { CardBack } from '../../card-back/card-back';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { TranslationKey } from '../../../i18n/en';
import { gameCard } from '../game-cards';
import { ViewportService } from '../../../services/viewport-service';
import { GameInteraction } from '../game-interaction';
import { GamePreview } from '../game-preview';

/** How long the advancement chevrons stay (ms; the CSS has the same). */
const ADVANCE_MS = 900;

export type CounterKind = 'advancement' | 'virus' | 'power' | 'agenda' | 'credit';

/** `icon`: a Material Symbols name; `nr`: the game's own icon (class of `.nr-icon`) where there is one. */
export const COUNTERS: { kind: CounterKind; icon: string; nr?: string; label: TranslationKey }[] = [
  { kind: 'advancement', icon: 'upgrade', label: 'game.counterAdvancement' },
  { kind: 'credit', icon: 'paid', nr: 'nr-credit', label: 'game.counterCredit' },
  { kind: 'virus', icon: 'bug_report', label: 'game.counterVirus' },
  { kind: 'power', icon: 'bolt', label: 'game.counterPower' },
  { kind: 'agenda', icon: 'flag', nr: 'nr-agenda', label: 'game.counterAgenda' },
];

/**
 * One card of the game board: its face when the viewer may see it, a card back otherwise (the
 * engine's `view` blanks the `cardId` of hidden objects), with the counters on it. A Corp card
 * installed and not rezzed that the viewer knows (their own) shows its face dimmed. The width
 * comes from `--card-w` (set by the parent); the height follows the 2:3 ratio.
 *
 * When the board says the viewer can do something with this card (`GameInteraction`: the engine's
 * legal commands about it) the card is a button: one command is sent on click, several open a menu.
 */
@Component({
  selector: 'app-game-card',
  imports: [CardImage, CardBack, TranslatePipe, CdkMenuTrigger, CdkMenu, CdkMenuItem],
  templateUrl: './game-card.html',
  styleUrl: './game-card.scss',
  host: {
    '[class.unrezzed]': 'unrezzed()',
    '[class.selected]': 'selected()',
    '[class.landscape]': 'landscape()',
    '[class.actionable]': 'actions().length > 0',
    '(click)': 'onTap()',
    '(mouseenter)': 'onEnter()',
    '(mouseleave)': 'onLeave()',
  },
})
export class GameCard {
  /** Set when the card is on a board, which shows the card the pointer is over. */
  protected preview = inject(GamePreview, { optional: true });

  public object = input.required<CardObject>();

  private interaction = inject(GameInteraction, { optional: true });
  /** The mobile layout: no pointer, so no hover and no click that acts: a tap shows the detail (with the actions, under it). */
  protected mobile = inject(ViewportService).isMobile;

  /** The legal commands about this card, empty when there is nothing to do with it. */
  public actions = computed<Command[]>(
    () => this.interaction?.byObject().get(this.object().objectId) ?? [],
  );

  protected labelOf(command: Command) {
    return this.interaction!.label(command);
  }

  protected run(command: Command): void {
    this.interaction?.submit(command);
  }

  protected onTap(): void {
    if (this.mobile() && this.card()) this.interaction?.inspected.set(this.object());
  }

  protected onEnter(): void {
    this.preview?.object.set(this.object());
  }

  protected onLeave(): void {
    this.preview?.object.set(null);
  }

  /** The advancement effect is showing (a counter of advancement has just gone up). */
  protected advancing = signal(false);
  private lastAdvancement: number | null = null;
  private advanceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // a card whose advancement goes up shows a column of chevrons rising along its left side, outside it, for a moment (not when it is
    // first drawn: only a change that happens while it is on the board)
    effect(() => {
      const now = this.object().counters.advancement;
      untracked(() => {
        if (this.lastAdvancement !== null && now > this.lastAdvancement) {
          clearTimeout(this.advanceTimer);
          this.advancing.set(true);
          this.advanceTimer = setTimeout(() => this.advancing.set(false), ADVANCE_MS);
        }
        this.lastAdvancement = now;
      });
    });
  }

  public selected = input<boolean>(false);
  /**
   * Lay the card on its side: ice protecting a server and the facedown cards of Archives are
   * placed horizontally (CR 3.4.2, 4.4.6). The host becomes 3:2 and only the picture turns, so
   * counters and marks stay upright.
   */
  public landscape = input<boolean>(false);

  /** The printing to show, `null` when the card is hidden from this viewer. */
  public card = computed(() => gameCard(this.object().cardId));
  public unrezzed = computed(() => {
    const o = this.object();
    const installed = o.zone.startsWith('ice:') || o.zone.startsWith('root:');
    return o.owner === 'corp' && installed && !o.faceUp && this.card() !== null;
  });
  public counters = computed(() => {
    const c = this.object().counters;
    return COUNTERS.filter((k) => c[k.kind] > 0).map((k) => ({ ...k, amount: c[k.kind] }));
  });
}
