import { Injectable, TemplateRef, signal } from '@angular/core';

/**
 * Lets a page take over the middle of the app header: while a template is registered the header
 * keeps only the logo and the profile button and shows that template between them (instead of the
 * main navigation). Pages don't call this directly: they put `appHeaderSlot` on an `ng-template`.
 */
@Injectable({ providedIn: 'root' })
export class HeaderSlotService {
  public readonly content = signal<TemplateRef<unknown> | null>(null);

  public set(template: TemplateRef<unknown>): void {
    this.content.set(template);
  }

  /** Only clears if it is still `template` (a page that comes next may have set its own already). */
  public clear(template: TemplateRef<unknown>): void {
    if (this.content() === template) this.content.set(null);
  }
}
