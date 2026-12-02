import { Injectable, computed, inject, signal } from '@angular/core';
import { CardObject, Command, ObjectId, ServerId } from '../../engine/types';
import { PlayerView } from '../../engine/view';
import { GameCommands, Label, serverOf } from './game-commands';

/**
 * What the player can do on a board: the board provides it (like `GamePreview`), the cards and the
 * servers inside it read it. It holds the commands the engine says are legal *now* for the viewer
 * and hands out, per card and per server, the ones that are about it; picking one goes out through
 * `emit`, whoever owns the game (a `GameSession`) answers it. The UI never decides what is allowed.
 */
@Injectable()
export class GameInteraction {
  private commands = inject(GameCommands);

  public readonly view = signal<PlayerView | null>(null);
  public readonly legal = signal<Command[]>([]);
  /** The card the viewer has tapped (the mobile layout): the board shows its detail with what can be done with it. */
  public readonly inspected = signal<CardObject | null>(null);
  /** The viewer pressed "run": the servers are buttons now (set by the board from the page). */
  public readonly picking = signal(false);
  /** Where a chosen command goes (set by the board). */
  public emit: (command: Command) => void = () => undefined;

  /** The legal commands about each card on the board (what you can do with it or to it, or choose it). */
  public readonly byObject = computed(() => {
    const view = this.view();
    const map = new Map<ObjectId, Command[]>();
    if (!view) return map;
    for (const command of this.legal()) {
      const id = this.commands.boardCardOf(view, command);
      if (id !== undefined) map.set(id, [...(map.get(id) ?? []), command]);
    }
    return map;
  });

  /** The servers the Runner may run on now, with the command that does it. */
  public readonly runs = computed(() => {
    const map = new Map<ServerId, Command>();
    for (const command of this.legal()) {
      const server = serverOf(command);
      // a run is started with the "run" button and then a server: they are not buttons until then
      if (server !== undefined && (command.type !== 'run' || this.picking())) map.set(server, command);
    }
    return map;
  });

  public label(command: Command): Label {
    const view = this.view();
    return view ? this.commands.label(view, command) : { key: 'game.cmd.play', args: [] };
  }

  public submit(command: Command): void {
    this.emit(command);
  }
}
