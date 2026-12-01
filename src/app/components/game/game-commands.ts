import { Injectable, inject } from '@angular/core';
import { getDefinition } from '../../engine/definitions';
import { Command, ObjectId, ServerId } from '../../engine/types';
import { Z, handZone, identityZone, scoreZone, serverOfZone } from '../../engine/zones';
import { PlayerView } from '../../engine/view';
import { TranslationKey } from '../../i18n/en';
import { I18nService } from '../../i18n/i18n-service';
import { CardTranslationService } from '../../services/card-translation-service';
import { gameCard } from './game-cards';

/** A translated text of the UI: a key and its positional arguments. */
export interface Label {
  key: TranslationKey;
  args: string[];
}

/** The values a choice can have that are not a card: their label key (see `choiceLabel`). */
const CHOICE_KEYS: Record<string, TranslationKey> = {
  yes: 'game.choice.yes',
  no: 'game.choice.no',
  none: 'game.choice.none',
  done: 'game.choice.done',
  credits: 'game.choice.credits',
  cards: 'game.choice.cards',
  both: 'game.choice.both',
  pay: 'game.choice.pay',
  tag: 'game.choice.tag',
  end: 'game.choice.end',
  trash: 'game.choice.trash',
  install: 'game.choice.install',
  add: 'game.choice.add',
  clicks: 'game.choice.clicks',
};

/** The kind of decision pending, as a prompt for whoever has to answer. */
const PROMPT_KEYS: Record<string, TranslationKey> = {
  mulligan: 'game.prompt.mulligan',
  action: 'game.prompt.action',
  discard: 'game.prompt.discard',
  movement: 'game.prompt.movement',
  access: 'game.prompt.access',
  trash: 'game.prompt.trash',
  memory: 'game.prompt.memory',
  rez: 'game.prompt.rez',
  encounter: 'game.prompt.encounter',
  choice: 'game.prompt.choice',
};

/** Commands about a server, not about a card or the turn. */
export function serverOf(command: Command): ServerId | undefined {
  return command.type === 'run' ? command.server : undefined;
}

/**
 * The card a command is about, if it is something you do *with or to a card* (so the card is where
 * you click): its `objectId`, or the card chosen by a `choose` whose answer is a card.
 */
export function cardOf(view: PlayerView, command: Command): ObjectId | undefined {
  if ('objectId' in command && command.objectId !== undefined) return command.objectId;
  if (command.type === 'choose' && typeof command.value === 'number' && command.value in view.objects) {
    return command.value;
  }
  return undefined;
}

/**
 * Words for the commands the engine allows: the menu of a card, the buttons of the action dock and
 * the prompt. The UI never decides what is legal (that is the engine's `legalCommands`); this only
 * says what each legal command is called.
 */
@Injectable({ providedIn: 'root' })
export class GameCommands {
  private translations = inject(CardTranslationService);
  private i18n = inject(I18nService);

  /**
   * Is this object drawn as a card of its own on the board (so it is where you click)? The viewer's
   * hand, the rig, the installed cards, the identities and the scored agendas are; of a pile only the
   * card on top is (Archives, the heap), the rest are not. Commands about the others are not lost:
   * they go to the action dock.
   */
  public onBoard(view: PlayerView, objectId: ObjectId): boolean {
    const o = view.objects[objectId];
    if (!o) return false;
    const zone = o.zone;
    if (zone === handZone(view.viewer) || zone === Z.rig) return true;
    if (zone.startsWith('ice:') || zone.startsWith('root:')) return true;
    if (zone === identityZone('corp') || zone === identityZone('runner')) return true;
    if (zone === scoreZone('corp') || zone === scoreZone('runner')) return true;
    if (zone === Z.archives || zone === Z.heap) return view.zones[zone]?.at(-1) === objectId;
    return false;
  }

  /** The card on the board a command is about, if there is one: that is where the player clicks. */
  public boardCardOf(view: PlayerView, command: Command): ObjectId | undefined {
    const id = cardOf(view, command);
    return id !== undefined && this.onBoard(view, id) ? id : undefined;
  }

  /** The title of an object in the viewer's language, '' if the viewer cannot see it. */
  public titleOf(view: PlayerView, objectId: ObjectId): string {
    const card = gameCard(view.objects[objectId]?.cardId ?? '');
    return card ? this.translations.title(card) : '';
  }

  public serverName(id: ServerId): Label {
    const remote = /^remote(\d+)$/.exec(id)?.[1];
    if (remote) return { key: 'game.remote', args: [remote] };
    if (id === 'archives') return { key: 'game.archives', args: [] };
    if (id === 'rd') return { key: 'game.rd', args: [] };
    if (id === 'hq') return { key: 'game.hq', args: [] };
    return { key: 'game.runOn', args: [id] };
  }

  /** How a command is called. */
  public label(view: PlayerView, c: Command): Label {
    const none = (key: TranslationKey): Label => ({ key, args: [] });
    switch (c.type) {
      case 'mulligan':
        return none(c.keep ? 'game.cmd.keep' : 'game.cmd.mulligan');
      case 'gainCredit':
        return none('game.cmd.gainCredit');
      case 'drawCard':
        return none('game.cmd.drawCard');
      case 'install':
        if (c.host !== undefined) return { key: 'game.cmd.installOn', args: [this.titleOf(view, c.host)] };
        if (c.server === 'new') return none('game.cmd.installNew');
        if (c.server !== undefined) return { key: 'game.cmd.installIn', args: [this.serverText(c.server)] };
        return none('game.cmd.install');
      case 'useAbility': {
        const id = c.objectId;
        const ability = getDefinition(view.objects[id]?.cardId ?? '').paid?.[c.ability];
        return { key: 'game.cmd.useAbility', args: [ability?.name ?? String(c.ability + 1)] };
      }
      case 'play':
        return none('game.cmd.play');
      case 'advance':
        return none('game.cmd.advance');
      case 'score':
        return none('game.cmd.score');
      case 'trashResource':
        return none('game.cmd.trashResource');
      case 'purge':
        return none('game.cmd.purge');
      case 'run':
        return { key: 'game.cmd.run', args: [this.serverText(c.server)] };
      case 'removeTag':
        return none('game.cmd.removeTag');
      case 'endTurn':
        return none('game.cmd.endTurn');
      case 'discard':
        return none('game.cmd.discard');
      case 'continue':
        return none('game.cmd.continue');
      case 'jackOut':
        return none('game.cmd.jackOut');
      case 'access':
        return c.objectId === undefined ? none('game.cmd.accessRandom') : none('game.cmd.access');
      case 'trash':
        return none('game.cmd.trash');
      case 'decline':
        return none('game.cmd.decline');
      case 'trashProgram':
        return none('game.cmd.trashProgram');
      case 'rez':
        return none('game.cmd.rez');
      case 'pass':
        return none('game.cmd.pass');
      case 'break':
        return c.subroutines && c.subroutines.length > 0
          ? { key: 'game.cmd.breakSubs', args: [c.subroutines.map((i) => i + 1).join(', ')] }
          : none('game.cmd.breakAll');
      case 'boost':
        return none('game.cmd.boost');
      case 'choose':
        return this.choiceLabel(view, c.value);
    }
  }

  /**
   * What a player has just done, as a short line for the opponent to read (`name` is who did it): only
   * what the opponent may know, so a card that is still hidden is "a card". `null` for the commands
   * not worth a line (going on, answers to choices…). Call it with the view *before* the command.
   */
  public describe(view: PlayerView, c: Command, name: string): Label | null {
    const l = (key: TranslationKey, ...args: string[]): Label => ({ key, args: [name, ...args] });
    switch (c.type) {
      case 'gainCredit':
        return l('game.act.gainCredit');
      case 'drawCard':
        return l('game.act.drawCard');
      case 'install':
        if (c.server === 'new') return l('game.act.installNew');
        if (c.server !== undefined) return l('game.act.installIn', this.serverText(c.server));
        return l('game.act.install');
      case 'play':
        return l('game.act.play');
      case 'advance': {
        const server = serverOfZone(view.objects[c.objectId]?.zone ?? '');
        return server ? l('game.act.advance', this.serverText(server)) : l('game.act.play');
      }
      case 'score':
        return l('game.act.score');
      case 'rez':
        return l('game.act.rez');
      case 'run':
        return l('game.act.run', this.serverText(c.server));
      case 'endTurn':
        return l('game.act.endTurn');
      case 'useAbility':
        return l('game.act.useAbility');
      case 'purge':
        return l('game.act.purge');
      case 'removeTag':
        return l('game.act.removeTag');
      case 'trashResource':
        return l('game.act.trashResource');
      case 'discard':
        return l('game.act.discard');
      case 'jackOut':
        return l('game.act.jackOut');
      default:
        return null;
    }
  }

  /** What a `choose` answer is: a card (its title), a server, or one of the usual keywords. */
  private choiceLabel(view: PlayerView, value: number | string): Label {
    if (typeof value === 'number') {
      const title = this.titleOf(view, value);
      return title ? { key: 'game.choice.card', args: [title] } : { key: 'game.choice.hiddenCard', args: [] };
    }
    const key = CHOICE_KEYS[value];
    if (key) return { key, args: [] };
    // a server, or something this UI does not know yet: shown as it is
    if (value === 'new' || value === 'hq' || value === 'rd' || value === 'archives' || /^remote\d+$/.test(value)) {
      return value === 'new' ? { key: 'game.cmd.installNew', args: [] } : this.serverName(value);
    }
    return { key: 'game.choice.other', args: [value] };
  }

  /** The server name as plain text (it goes inside another label), in the current language. */
  private serverText(id: ServerId): string {
    const name = this.serverName(id);
    return this.i18n.t(name.key, name.args);
  }

  /** The prompt for the pending decision: what is being asked, or that the opponent is deciding. */
  public prompt(view: PlayerView): Label | null {
    const p = view.pending;
    if (!p || view.status === 'ended') return null;
    if (p.player !== view.viewer) return { key: 'game.prompt.waiting', args: [] };
    return { key: PROMPT_KEYS[p.kind] ?? 'game.prompt.action', args: [] };
  }

  /**
   * Commands that belong in the action dock: not a run (the server is the button) and not about a
   * card on the board (the card is the button). Answers to a choice always stay in the dock too: the
   * card they name may not be on the board.
   */
  public isGlobal(view: PlayerView, c: Command): boolean {
    if (serverOf(c) !== undefined) return false;
    if (c.type === 'choose') return true;
    return this.boardCardOf(view, c) === undefined;
  }
}
