import { Component, computed, input } from '@angular/core';
import { PlayerView } from '../../../engine/view';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { TranslationKey } from '../../../i18n/en';

const RUN_PHASE_KEY: Record<string, TranslationKey> = {
  initiation: 'game.runInitiation',
  approach: 'game.runApproach',
  encounter: 'game.runEncounter',
  movement: 'game.runMovement',
  server: 'game.runServer',
  success: 'game.runSuccess',
};

const PHASE_KEY: Record<string, TranslationKey> = {
  draw: 'game.phaseDraw',
  action: 'game.phaseAction',
  discard: 'game.phaseDiscard',
};

/**
 * What the match needs to say in a line: the turn, its phase and the run (which server, how far in).
 * Meant for the middle of the app header (`appHeaderSlot`), but it is a plain row and fits anywhere.
 */
@Component({
  selector: 'app-game-status',
  imports: [TranslatePipe],
  templateUrl: './game-status.html',
  styleUrl: './game-status.scss',
})
export class GameStatus {
  public view = input.required<PlayerView>();
  /** The short form (the mobile bar): just the number of the turn, and the run only while there is one. */
  public compact = input(false);

  public turnLabel = computed(() => {
    const v = this.view();
    return v.status === 'ended'
      ? ({ key: 'game.ended', args: [] } as { key: TranslationKey; args: string[] })
      : v.status === 'mulligan'
        ? { key: 'game.mulligan' as TranslationKey, args: [] }
        : { key: 'game.turn' as TranslationKey, args: [String(v.turn.number)] };
  });

  /** Who won, once the game is over. */
  public outcome = computed<{ key: TranslationKey; args: string[] } | null>(() => {
    const v = this.view();
    if (v.status !== 'ended') return null;
    if (v.winner === 'draw' || v.winner === null) return { key: 'game.drawn', args: [] };
    return { key: 'game.winner', args: [v.winner === 'corp' ? 'Corp' : 'Runner'] };
  });

  public phaseKey = computed<TranslationKey | null>(() => {
    const v = this.view();
    return v.status === 'playing' ? PHASE_KEY[v.turn.phase] : null;
  });

  public run = computed(() => {
    const v = this.view();
    if (!v.run) return null;
    const iceCount = (v.zones['ice:' + v.run.server] ?? []).length;
    const position = Math.min(v.run.position, iceCount);
    const remote = /^remote(\d+)$/.exec(v.run.server)?.[1];
    const server: { key: TranslationKey; args: string[] } = remote
      ? { key: 'game.remote', args: [remote] }
      : v.run.server === 'archives'
        ? { key: 'game.archives', args: [] }
        : v.run.server === 'rd'
          ? { key: 'game.rd', args: [] }
          : v.run.server === 'hq'
            ? { key: 'game.hq', args: [] }
            : { key: 'game.runOn', args: [] };
    return {
      server,
      phase: RUN_PHASE_KEY[v.run.phase] ?? 'game.runMovement',
      args: [String(Math.min(position + 1, iceCount)), String(iceCount)],
    };
  });
}
