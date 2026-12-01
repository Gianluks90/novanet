import { Component, computed, inject, input } from '@angular/core';
import { CardObject } from '../../../engine/types';
import { FACTION_COLORS } from '../../../const/factionColors';
import { TranslationKey } from '../../../i18n/en';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { Card } from '../../../models/card';
import { KeywordLabelPipe } from '../../../pipes/keyword-label-pipe';
import { NrIconsPipe } from '../../../pipes/nr-icons-pipe';
import { TypeLabelPipe } from '../../../pipes/type-label-pipe';
import { CardTranslationService } from '../../../services/card-translation-service';
import { UiBadge } from '../../../ui';
import { CardArt } from '../../card-art/card-art';
import { COUNTERS } from '../game-card/game-card';

/** One printed number of a card, as a tile: what it is called, its value and the game's icon for it. */
interface Stat {
  label: TranslationKey;
  value: string;
  /** Class of `.nr-icon` (the game's own icons), when the game has one for it. */
  icon?: string;
  /** Else a Material Symbols name. */
  symbol?: string;
  /** Worth a second look: e.g. a strength that is not the printed one right now. */
  highlight?: boolean;
  /** The printed value, when `value` is not it. */
  printed?: string;
}

/** `code_gate` -> "Code Gate"; the ones that are not plain words are named here. */
const SUBTYPE_NAMES: Record<string, string> = { ai: 'AI', ap: 'AP', g_mod: 'G-mod' };
function subtypeName(id: string): string {
  return (
    SUBTYPE_NAMES[id] ??
    id
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
  );
}

/**
 * What a player wants to know about a card while playing, in the app's language: its title (and
 * subtitle), what kind of card it is, its numbers as tiles, the translated effect, and what is going
 * on with it in the game (rezzed or not, advancement against the requirement, counters). The picture
 * is only the illustration (`app-card-art`): the frame's text is told by this component, so it is
 * never in English by accident. The faction is told by the color that outlines the art (its name is not needed in a match).
 */
@Component({
  selector: 'app-game-card-detail',
  imports: [TranslatePipe, TypeLabelPipe, KeywordLabelPipe, NrIconsPipe, UiBadge, CardArt],
  templateUrl: './game-card-detail.html',
  styleUrl: './game-card-detail.scss',
})
export class GameCardDetail {
  private translations = inject(CardTranslationService);

  public card = input.required<Card>();
  /** The card as it is in the game (counters, rezzed or not), `null` when it is just being looked at. */
  public object = input<CardObject | null>(null);
  /** The strength it has right now (with boosts), `null` to show the printed one. */
  public strength = input<number | null>(null);

  // ---- text, in the app's language (reads the translation signals: follows language changes)
  private translation = computed(() => this.translations.translation(this.card().id));
  public machine = computed(() => !!this.translation()?.machine);
  public text = computed(() => this.translation()?.text || this.card().text || '');

  /** Identities are named "Name: Subtitle". */
  public names = computed(() => {
    const title = this.translation()?.title || this.card().title;
    if (!this.card().card_type_id.endsWith('_identity')) return { name: title, subtitle: '' };
    const colon = title.indexOf(':');
    return colon < 0
      ? { name: title, subtitle: '' }
      : { name: title.slice(0, colon).trim(), subtitle: title.slice(colon + 1).trim() };
  });

  /**
   * The subtypes ("Icebreaker", "Killer"). The static card file of the game has only their ids
   * (`card_subtype_ids`), not NetrunnerDB's `display_subtypes` ("Icebreaker - Killer"), so the ids are
   * turned into the names the label pipe knows.
   */
  public subtypes = computed(() => {
    const c = this.card();
    if (c.display_subtypes) {
      // "Icebreaker - Decoder" gives two; "G-mod" stays whole
      return c.display_subtypes
        .split(/\s+-\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    }
    return (c.card_subtype_ids ?? []).map(subtypeName);
  });

  // ---- faction
  public factionColor = computed(() => '#' + (FACTION_COLORS[this.card().faction_id] ?? '808080'));

  // ---- numbers
  public stats = computed<Stat[]>(() => {
    const c = this.card();
    const out: Stat[] = [];
    const corpInstalled = c.side_id === 'corp' && c.card_type_id !== 'operation';
    if (c.cost != null && c.cost !== '') {
      out.push(
        corpInstalled
          ? { label: 'game.statRez', value: c.cost, icon: 'nr-rez-cost' }
          : { label: 'game.statCost', value: c.cost, icon: 'nr-credit' },
      );
    }
    if (c.strength != null) {
      const now = this.strength();
      const changed = now !== null && now !== c.strength;
      out.push({
        label: 'game.statStrength',
        value: String(changed ? now : c.strength),
        highlight: changed,
        ...(changed ? { printed: String(c.strength) } : {}),
      });
    }
    if (c.memory_cost != null) out.push({ label: 'game.memory', value: String(c.memory_cost), icon: 'nr-mu' });
    if (c.trash_cost != null) out.push({ label: 'game.statTrash', value: String(c.trash_cost), icon: 'nr-trash-cost' });
    if (c.advancement_requirement != null) {
      out.push({ label: 'game.statAdvance', value: c.advancement_requirement, symbol: 'upgrade' });
    }
    if (c.agenda_points != null) out.push({ label: 'game.statPoints', value: String(c.agenda_points), icon: 'nr-agenda' });
    if (c.base_link != null) out.push({ label: 'game.statLink', value: String(c.base_link), icon: 'nr-link' });
    if (c.card_type_id === 'runner_identity') out.push({ label: 'game.memory', value: '4', icon: 'nr-mu' });
    return out;
  });

  // ---- in the game
  /** A Corp card that is installed is either rezzed or not. */
  public rez = computed<{ label: TranslationKey; rezzed: boolean } | null>(() => {
    const o = this.object();
    if (!o || o.owner !== 'corp') return null;
    if (!o.zone.startsWith('ice:') && !o.zone.startsWith('root:')) return null;
    return { label: o.faceUp ? 'game.rezzed' : 'game.unrezzed', rezzed: o.faceUp };
  });

  /** For an agenda: how far its advancement is from the requirement (a meter), else just a counter. */
  public advancement = computed(() => {
    const o = this.object();
    const required = Number(this.card().advancement_requirement);
    if (!o || this.card().card_type_id !== 'agenda' || !Number.isFinite(required) || required <= 0) return null;
    return {
      have: o.counters.advancement,
      required,
      share: Math.min(100, (o.counters.advancement / required) * 100),
    };
  });

  public counters = computed(() => {
    const o = this.object();
    if (!o) return [];
    const skipAdvancement = this.advancement() !== null;
    return COUNTERS.filter((k) => o.counters[k.kind] > 0 && !(skipAdvancement && k.kind === 'advancement')).map(
      (k) => ({ ...k, amount: o.counters[k.kind] }),
    );
  });

  public hasState = computed(() => !!this.rez() || !!this.advancement() || this.counters().length > 0);
}
