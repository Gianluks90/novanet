import { Component, computed, inject, input } from '@angular/core';
import { CardObject, Command, ServerId } from '../../../engine/types';
import { PlayerView } from '../../../engine/view';
import { Z } from '../../../engine/zones';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { CardBack } from '../../card-back/card-back';
import { GameCard } from '../game-card/game-card';
import { GameCommands } from '../game-commands';
import { GameInteraction } from '../game-interaction';

/** A breach as the page shows it: the server and the cards accessed so far (`cardId` empty: the viewer cannot see it). */
export interface BreachShown {
  server: ServerId;
  cards: { objectId: number; cardId: string }[];
}

/**
 * A successful run: the Runner is breaching a server. Over the middle of the board it shows the cards
 * accessed, face up (CR 7.1: the viewer sees what the rules let them see), as the page replays the events
 * of the commands; while the engine waits for a decision of the breach it also shows as many backs as
 * accesses are left in HQ / R&D, which the Runner clicks to reveal.
 */
@Component({
  selector: 'app-game-breach',
  imports: [GameCard, CardBack, TranslatePipe],
  templateUrl: './game-breach.html',
  styleUrl: './game-breach.scss',
})
export class GameBreach {
  public shown = input.required<BreachShown>();
  public view = input.required<PlayerView>();

  private interaction = inject(GameInteraction);
  private commands = inject(GameCommands);

  protected breach = computed(() => {
    const { server, cards } = this.shown();
    const view = this.view();
    const b = view.breach;
    const seen: (CardObject & { current: boolean })[] = cards.map((c) => ({
      objectId: c.objectId,
      cardId: c.cardId,
      owner: 'corp',
      zone: '',
      faceUp: true,
      counters: { advancement: 0, virus: 0, power: 0, agenda: 0, credit: 0 },
      strengthMods: [],
      current: b?.current === c.objectId,
    }));
    const pool = b && b.server === 'hq' ? Z.hq : b && b.server === 'rd' ? Z.rd : null;
    const unseen = b && pool ? (view.zones[pool] ?? []).filter((id) => !b.accessed.includes(id)).length : 0;
    const backs = b ? Array.from({ length: Math.max(0, Math.min(b.slotsLeft, unseen)) }, (_, i) => i) : [];
    return { server: this.commands.serverName(server), cards: seen, backs };
  });

  /** The command that reveals a card of HQ / R&D, if the viewer may give it now. */
  protected reveal = computed<Command | null>(
    () => this.interaction.legal().find((c) => c.type === 'access' && c.objectId === undefined) ?? null,
  );

  protected onReveal(): void {
    const command = this.reveal();
    if (command) this.interaction.submit(command);
  }
}
