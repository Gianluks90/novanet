import { TranslationKey } from '../../../i18n/en';
import { CardObject, GameEvent, Side } from '../../../engine/types';
import { serverOfZone } from '../../../engine/zones';
import { ABILITY_KEYS } from '../game-abilities';

/**
 * One piece of a log line, kept as data (not as text) so the log reads in the language of the moment
 * and a card can be shown as a card: a card (`hidden`: the viewer could not see it when it happened),
 * a server, a key of the dictionary, or plain text / a number.
 */
export type LogArg =
  | string
  | number
  | { card: string; hidden?: boolean }
  | { server: string }
  | { text: TranslationKey }
  | { sub: { card: string; index: number } };

/** What an event says, before it has a place in the log. */
export interface LogLine {
  /** Who did it (`null`: nobody in particular). */
  side: Side | null;
  key: TranslationKey;
  args: LogArg[];
  turn: number;
  /** Also shown as a notification at the top of the half of whoever did it. */
  toast: boolean;
}

export interface DescribeContext {
  viewer: Side;
  /** The turn the command began in. */
  turn: number;
  /** Objects of the state before and after the command (the later wins): an event may only know an id. */
  objects: Record<number, CardObject>;
  /** Cards drawn before the game starts (the deal) are not told. */
  dealing: boolean;
}

const aCard: LogArg = { text: 'game.log.aCard' };

/** A card as the viewer may know it: its name, or "a card" if it was hidden. */
const card = (cardId: string | undefined, hidden = false): LogArg => (cardId ? { card: cardId, hidden } : aCard);

/**
 * Tells what the events of a command did, one line each, as the viewer is allowed to know it (a card that was
 * hidden is marked `hidden`: the log shows "a card" unless asked to show everything). Events the log does not
 * know come out as plain lines with their type, so that nothing that happens goes unsaid.
 */
export function describeEvents(events: readonly GameEvent[], ctx: DescribeContext): LogLine[] {
  const lines: LogLine[] = [];
  let turn = ctx.turn;
  const objectOf = (id?: number) => (id === undefined ? undefined : ctx.objects[id]);
  const cardIdOf = (ev: GameEvent) => ev.cardId ?? objectOf(ev.objectId)?.cardId;

  for (const ev of events) {
    const side = ev.player ?? null;
    const foreign = ev.player !== undefined && ev.player !== ctx.viewer;
    const line = (key: TranslationKey, args: LogArg[] = [], toast = true) => lines.push({ side, key, args, turn, toast });
    const cardId = cardIdOf(ev);
    const object = objectOf(ev.objectId);

    switch (ev.type) {
      case 'turnBegins':
        turn = ev.amount ?? turn;
        line('game.turn', [turn], false);
        break;
      case 'turnEnds':
        line('game.log.turnEnds', [], false);
        break;
      case 'discardPhaseEnds':
        break;
      case 'mulligan':
        line('game.log.mulligan', [], false);
        break;
      case 'draw':
        if (!ctx.dealing) line('game.log.draw', [card(cardId, foreign)]);
        break;
      case 'gainCredits':
        line('game.log.gainCredits', [ev.amount ?? 0]);
        break;
      case 'loseCredits':
        line('game.log.loseCredits', [ev.amount ?? 0]);
        break;
      case 'play':
        line('game.log.play', [card(cardId)]);
        break;
      case 'install':
        // the Corp installs face down: the Runner does not know what it is
        if (ev.server) line('game.log.install', [card(cardId, ev.player === 'corp' && ctx.viewer === 'runner'), { server: ev.server }]);
        else line('game.log.installRunner', [card(cardId)]);
        break;
      case 'advance': {
        const server = serverOfZone(object?.zone ?? '');
        line(server ? 'game.log.advance' : 'game.log.advanceOther', server ? [{ server }] : []);
        break;
      }
      case 'score':
        line('game.log.score', [card(cardId)]);
        break;
      case 'steal':
        line('game.log.steal', [card(cardId)]);
        break;
      case 'rez':
        if (ev.amount === undefined) line('game.log.rezFree', [card(cardId)]);
        else line('game.log.rez', [card(cardId), ev.amount]);
        break;
      case 'runBegins':
        line('game.log.run', [{ server: ev.server ?? '' }]);
        break;
      case 'approachServer':
        line('game.log.approachServer', [{ server: ev.server ?? '' }], false);
        break;
      case 'encounter':
        line('game.log.encounter', [card(cardId)]);
        break;
      case 'passIce':
        // an ice that was not rezzed is passed without the Runner knowing what it was
        line('game.log.passIce', [card(cardId, !object?.faceUp && ctx.viewer === 'runner')]);
        break;
      case 'subroutine':
        line('game.log.subroutine', [card(cardId), ev.amount ?? 0, cardId ? { sub: { card: cardId, index: (ev.amount ?? 1) - 1 } } : (ev.detail ?? '')]);
        break;
      case 'break':
        if (ev.detail === 'all') line('game.log.breakAll', [card(cardId)]);
        else line('game.log.breakSome', [card(cardId), ev.detail ?? '']);
        break;
      case 'boost':
        line('game.log.boost', [card(cardId), ev.amount ?? 0]);
        break;
      case 'jackOut':
        line('game.log.jackOut');
        break;
      case 'endTheRun':
        line('game.log.endTheRun', [card(cardId)]);
        break;
      case 'runSuccessful':
        line('game.log.runSuccessful', [{ server: ev.server ?? '' }]);
        break;
      case 'breach':
        line('game.log.breach', [{ server: ev.server ?? '' }]);
        break;
      case 'access':
        // the Corp does not see what the Runner accesses in R&D
        line('game.log.access', [card(cardId, ctx.viewer === 'corp' && ev.server === 'rd'), { server: ev.server ?? '' }]);
        break;
      case 'runEnds':
        line('game.log.runEnds');
        break;
      case 'runUnsuccessful':
        line('game.log.runUnsuccessful');
        break;
      case 'trash':
        if (ev.detail === 'replaced') {
          // an agenda or asset installed over another one in the server: the old one is trashed (CR 8.5.6a)
          line('game.log.trashReplaced', [card(cardId, !object?.faceUp && ctx.viewer === 'runner'), { server: ev.server ?? '' }]);
          break;
        }
        line(
          ev.detail === 'accessed'
            ? 'game.log.trashAccessed'
            : ev.detail === 'memory'
              ? 'game.log.trashMemory'
              : ev.detail === 'runEnd'
                ? 'game.log.trashRunEnd'
                : 'game.log.trash',
          [card(cardId)],
        );
        break;
      case 'trashResource':
        line('game.log.trash', [card(cardId)]);
        break;
      case 'discard':
        // a Corp card discarded goes to Archives face down
        line('game.log.discard', [card(cardId, ev.player === 'corp' && ctx.viewer === 'runner')]);
        break;
      case 'damage':
        line('game.log.damage', [card(cardId), ev.detail ?? '']);
        break;
      case 'tag':
        line('game.log.tag', [ev.amount ?? 1]);
        break;
      case 'removeTag':
        line('game.log.removeTag');
        break;
      case 'purge':
        line('game.log.purge');
        break;
      case 'useAbility':
        if (ev.detail) line('game.log.useAbility', [card(cardId), ABILITY_KEYS[ev.detail] ? { text: ABILITY_KEYS[ev.detail] } : ev.detail]);
        else line('game.log.useAbilityPlain', [card(cardId)]);
        break;
      default:
        line('game.log.other', [ev.type, ev.detail ?? ''], false);
    }
  }
  return lines;
}
