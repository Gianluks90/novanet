import { DestroyRef, Directive, TemplateRef, afterNextRender, inject } from '@angular/core';
import { HeaderSlotService } from '../services/header-slot-service';

/**
 * `<ng-template appHeaderSlot> … </ng-template>` in a page: its content is shown in the middle of
 * the app header while the page is alive, in place of the main navigation (the logo and the profile
 * button stay). The template is still the page's own: its bindings and styles are the page's.
 */
@Directive({
  selector: 'ng-template[appHeaderSlot]',
})
export class HeaderSlotDirective {
  constructor() {
    const template = inject<TemplateRef<unknown>>(TemplateRef);
    const slot = inject(HeaderSlotService);
    // after the first render: a signal cannot be written while a template is being created
    afterNextRender(() => slot.set(template));
    inject(DestroyRef).onDestroy(() => slot.clear(template));
  }
}
