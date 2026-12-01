import { Component, computed, input, linkedSignal } from '@angular/core';
import { CARD_PICTURE_SIZE, artCrop } from '../../const/card-art-crop';
import { Card } from '../../models/card';

/**
 * Only the illustration of a card: a crop of the `large` picture (see `artCrop` for where the art
 * is, per card type), so a card can be shown in the app's own text without the English text of the
 * frame. It fills the width of its parent; the height follows the shape of the crop. Nothing is
 * drawn if the picture cannot be loaded (the art is decoration).
 */
@Component({
  selector: 'app-card-art',
  templateUrl: './card-art.html',
  styleUrl: './card-art.scss',
  host: {
    '[style.aspect-ratio]': 'ratio()',
    '[hidden]': 'failed()',
  },
})
export class CardArt {
  public card = input.required<Card>();

  private crop = computed(() => artCrop(this.card().card_type_id));

  public url = computed(() => `https://card-images.netrunnerdb.com/v2/large/${this.card().id}.jpg`);
  public failed = linkedSignal<string, boolean>({ source: this.url, computation: () => false });

  /** width / height of the crop. */
  public ratio = computed(() => {
    const { x0, y0, x1, y1 } = this.crop();
    return ((x1 - x0) * CARD_PICTURE_SIZE.width) / ((y1 - y0) * CARD_PICTURE_SIZE.height);
  });

  /** The picture is scaled up so the crop fills the box, then moved so the crop starts at its corner. */
  public imageStyle = computed(() => {
    const { x0, y0, x1, y1 } = this.crop();
    const w = x1 - x0;
    const h = y1 - y0;
    return {
      width: `${100 / w}%`,
      height: `${100 / h}%`,
      left: `${(-x0 / w) * 100}%`,
      top: `${(-y0 / h) * 100}%`,
    };
  });
}
