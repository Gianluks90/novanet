import { Component, computed, inject, input } from '@angular/core';
import { FACTION_COLORS } from '../../../const/factionColors';
import { Side } from '../../../engine/types';
import { PlayerView } from '../../../engine/view';
import { identityZone } from '../../../engine/zones';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { FactionLabelPipe } from '../../../pipes/faction-label-pipe';
import { NrIconsPipe } from '../../../pipes/nr-icons-pipe';
import { CardTranslationService } from '../../../services/card-translation-service';
import { UiBadge } from '../../../ui';
import { CardArt } from '../../card-art/card-art';
import { gameCard, identityNames } from '../game-cards';
import { GamePlayer } from '../game-player';

/**
 * A player, presented: their identity's art, name and subtitle, faction and the identity's ability in
 * the app's language, and at the foot the profile of who plays it (a person or the bot). It fills the half of the board of
 * that player, which slides it away when the game starts (see `app-game-board`).
 */
@Component({
  selector: 'app-game-presentation',
  imports: [TranslatePipe, FactionLabelPipe, NrIconsPipe, UiBadge, CardArt],
  templateUrl: './game-presentation.html',
  styleUrl: './game-presentation.scss',
})
export class GamePresentation {
  private translations = inject(CardTranslationService);

  public view = input.required<PlayerView>();
  public side = input.required<Side>();
  /** Who plays this side: shown in the profile bar at the foot. */
  public profile = input<GamePlayer | null>(null);

  public you = computed(() => this.view().viewer === this.side());

  public identity = computed(() => {
    const v = this.view();
    const id = v.zones[identityZone(this.side())]?.[0];
    const card = gameCard(v.objects[id]?.cardId ?? '');
    if (!card) return null;
    const translation = this.translations.translation(card.id);
    return {
      card,
      ...identityNames(translation?.title || card.title),
      text: translation?.text || card.text || '',
      color: '#' + (FACTION_COLORS[card.faction_id] ?? '808080'),
    };
  });
}
