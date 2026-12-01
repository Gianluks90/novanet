import { Component, afterNextRender, computed, effect, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { I18nService } from '../../../i18n/i18n-service';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { Card } from '../../../models/card';
import { UiIconButton, UiToggle } from '../../../ui';
import { GameCardDetail } from '../game-card-detail/game-card-detail';
import { gameCard } from '../game-cards';
import { GameLog, LogEntry } from './game-log';

/** A piece of a line as it is drawn: text, or a card (a name that shows the card's detail on hover). */
interface Part {
  text?: string;
  card?: { cardId: string; name: string; secret: boolean };
}

interface Row {
  entry: LogEntry;
  newTurn: boolean;
  parts: Part[];
}

/** Marks a place for argument `n` in the translated line (the line is split on these). */
const MARK = '\u0001';

/**
 * The log of the game, in a panel over the right of the page: every line the game told, newest at the
 * bottom. A card is `[ its name ]` and shows its detail, as in the game, when the pointer is over it.
 * What was hidden from the viewer shows as "a card" unless the switch asks for everything.
 */
@Component({
  selector: 'app-game-log-panel',
  imports: [TranslatePipe, UiIconButton, UiToggle, GameCardDetail],
  host: { '(document:keydown.escape)': 'closed.emit()' },
  templateUrl: './game-log-panel.html',
  styleUrl: './game-log-panel.scss',
})
export class GameLogPanel {
  public closed = output<void>();

  protected log = inject(GameLog);
  private i18n = inject(I18nService);

  /** Show the cards that were hidden too (to check the game, not to play it). */
  protected reveal = signal(false);
  /** The card under the pointer, and where its detail goes (client y of the line). */
  protected hovered = signal<{ card: Card; top: number } | null>(null);

  private list = viewChild<ElementRef<HTMLElement>>('list');
  private detail = viewChild<ElementRef<HTMLElement>>('detail');

  protected rows = computed<Row[]>(() => {
    const reveal = this.reveal();
    this.i18n.lang();
    let turn = -1;
    return this.log.entries().map((entry) => {
      const newTurn = entry.turn !== turn;
      turn = entry.turn;
      const text = this.i18n.t(
        entry.key,
        entry.args.map((_, i) => `${MARK}${i}${MARK}`),
      );
      const parts: Part[] = text.split(MARK).map((piece, i): Part => {
        if (i % 2 === 0) return { text: piece };
        const arg = entry.args[Number(piece)];
        if (arg && typeof arg === 'object' && 'card' in arg && (!arg.hidden || reveal)) {
          return { card: { cardId: arg.card, name: this.log.cardName(arg.card), secret: !!arg.hidden } };
        }
        return { text: arg === undefined ? '' : this.log.argText(arg, reveal) };
      });
      return { entry, newTurn, parts };
    });
  });

  constructor() {
    // newest at the bottom: it opens at the latest step, and keeps it in view as lines come
    effect(() => {
      this.rows();
      this.toEnd();
    });
    afterNextRender(() => this.toEnd());
  }

  /** Scrolls to the latest line (twice: once the lines are drawn, and once the layout has settled). */
  private toEnd(): void {
    const go = () => {
      const el = this.list()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    };
    setTimeout(go);
    requestAnimationFrame(() => requestAnimationFrame(go));
  }

  protected hover(cardId: string | null, event?: Event): void {
    const card = cardId ? gameCard(cardId) : null;
    if (!card || !event) {
      this.hovered.set(null);
      return;
    }
    const y = (event.currentTarget as HTMLElement).getBoundingClientRect().top;
    this.hovered.set({ card, top: y });
    // once it is drawn: level with the line, moved up as far as it needs to fit on the screen
    setTimeout(() => {
      const el = this.detail()?.nativeElement;
      if (!el) return;
      const top = Math.max(8, Math.min(y - 12, window.innerHeight - el.offsetHeight - 8));
      el.style.setProperty('top', `${top}px`, 'important');
      el.style.visibility = 'visible';
    });
  }

  protected clear(): void {
    this.log.clear();
  }

  protected time(at: number): string {
    return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
}
