import { Component, computed, inject, input } from '@angular/core';
import { SYSTEM_GATEWAY_CATALOG } from '../../../engine/cards';
import { BreakAbility, BoostAbility, getDefinition } from '../../../engine/definitions';
import { strengthOf } from '../../../engine/engine';
import { CardObject, Command, GameState } from '../../../engine/types';
import { PlayerView } from '../../../engine/view';
import { I18nService } from '../../../i18n/i18n-service';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { TranslationKey } from '../../../i18n/en';
import { FACTION_COLORS } from '../../../const/factionColors';
import { Card } from '../../../models/card';
import { NrIconsPipe } from '../../../pipes/nr-icons-pipe';
import { ViewportService } from '../../../services/viewport-service';
import { CardTranslationService } from '../../../services/card-translation-service';
import { UiBadge, UIButton } from '../../../ui';
import { CardArt } from '../../card-art/card-art';
import { gameCard } from '../game-cards';
import { GameInteraction } from '../game-interaction';
import { GamePreview } from '../game-preview';
import { GameLog } from '../game-log/game-log';

/** An encounter as the page shows it: the ice, which subroutines are broken, and the one resolving now. */
export interface EncounterShown {
  ice: number;
  cardId: string;
  broken: boolean[];
  /** Index of the subroutine that is resolving (`null`: none). */
  active: number | null;
}

interface Choice {
  command: Command;
  /** The breaker the command is about (its crop is the button's picture, its detail shows on hover). */
  card: Card | null;
  object: CardObject | null;
  label: { key: TranslationKey; args: string[] };
  /** Breaking is the main thing, a boost a lesser one. */
  primary: boolean;
}

/**
 * The encounter with a piece of ice, over the middle of the board: the ice with its strength and its
 * subroutines (the broken ones struck through, the one resolving lit), and, when the viewer is the Runner
 * and has to decide, the ways to break them (each breaker, what it breaks, its cost) and to go on. The page
 * replays the events of a command into it (`EncounterShown`), so a run is seen as it goes.
 */
@Component({
  selector: 'app-game-encounter',
  imports: [TranslatePipe, UiBadge, UIButton, CardArt, NrIconsPipe],
  templateUrl: './game-encounter.html',
  styleUrl: './game-encounter.scss',
})
export class GameEncounter {
  public shown = input.required<EncounterShown>();
  public view = input.required<PlayerView>();

  private interaction = inject(GameInteraction);
  private i18n = inject(I18nService);
  private log = inject(GameLog);
  private translations = inject(CardTranslationService);
  /** The card the pointer is over, which the board shows large (the board provides it). */
  private preview = inject(GamePreview, { optional: true });
  private mobile = inject(ViewportService).isMobile;

  private state = computed(() => ({ ...this.view(), rngState: 0 }) as unknown as GameState);

  protected card = computed(() => gameCard(this.shown().cardId));

  protected title = computed(() => {
    const card = this.card();
    return card ? this.log.cardName(card.card_id) : '';
  });

  /** The ice's art is outlined in its faction's color, as in the card detail. */
  protected factionColor = computed(() => '#' + (FACTION_COLORS[this.card()?.faction_id ?? ''] ?? '808080'));

  /** Strength of the ice now (with what the Runner has boosted), if it is still there to be asked. */
  protected strength = computed<number | null>(() => {
    const id = this.shown().ice;
    if (!(id in this.view().objects)) return this.card()?.strength ?? null;
    try {
      return strengthOf(this.state(), SYSTEM_GATEWAY_CATALOG, id);
    } catch {
      return this.card()?.strength ?? null;
    }
  });

  /** The text of the ice in the language of the app (the printing's own if there is no translation), line by line. */
  private lines = computed(() => {
    const card = this.card();
    if (!card) return [];
    const text = this.translations.translation(card.id)?.text || card.text || '';
    return text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  });

  private static isSub = (line: string) => /^(<[^>]+>)*\s*\[subroutine\]/i.test(line);

  /** The ice's rules that are not subroutines (a strength bonus, a condition), translated. */
  protected rules = computed(() => this.lines().filter((l) => !GameEncounter.isSub(l)));

  /** The subroutines, translated: in the order of the card, which is the engine's; the engine's text if they do not match. */
  protected subs = computed(() => {
    const { cardId, broken, active } = this.shown();
    const defs = getDefinition(cardId).subroutines ?? [];
    const lines = this.lines().filter((l) => GameEncounter.isSub(l));
    const own = lines.length === defs.length;
    return defs.map((sub, i) => ({
      html: own ? lines[i].replace(/\[subroutine\]\s*/i, '') : sub.text,
      broken: !!broken[i],
      active: active === i,
    }));
  });

  /** What the viewer can do now about this encounter: break, boost, go on. */
  private choices = computed<Choice[]>(() => {
    const out: Choice[] = [];
    for (const command of this.interaction.legal()) {
      if (command.type === 'break' || command.type === 'boost') {
        const object = this.view().objects[command.objectId] ?? null;
        out.push({
          command,
          card: gameCard(object?.cardId ?? ''),
          object,
          label: this.interaction.label(command),
          primary: command.type === 'break',
        });
      } else if (command.type === 'continue') {
        out.push({ command, card: null, object: null, label: this.interaction.label(command), primary: false });
      }
    }
    return out;
  });

  /** The ways to break or boost (each with its breaker's picture), and, apart, going on. */
  protected actions = computed(() => this.choices().filter((c) => c.command.type !== 'continue'));
  protected goOn = computed(() => this.choices().find((c) => c.command.type === 'continue') ?? null);

  /** Mobile: a tap on the picture of a breaker shows its detail (there is no hover). */
  protected inspect(choice: Choice): void {
    if (this.mobile() && choice.object) this.interaction.inspected.set(choice.object);
  }

  /** The pointer is over an action (or leaves): the card of its breaker is shown large, as anywhere on the board. */
  protected hover(choice: Choice | null): void {
    this.preview?.object.set(choice?.object ?? null);
    // the box is on the Corp's side: the detail opens on the other one
    this.preview?.onRight.set(!!choice);
  }

  protected submit(command: Command): void {
    this.interaction.submit(command);
  }
}
