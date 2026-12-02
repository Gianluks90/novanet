import { Injectable, inject, signal } from '@angular/core';
import { I18nService } from '../../../i18n/i18n-service';
import { Side } from '../../../engine/types';
import { CardTranslationService } from '../../../services/card-translation-service';
import { gameCard } from '../game-cards';
import { GameCommands } from '../game-commands';
import { LogArg, LogLine } from './game-log-events';

/** A line of the log: what happened (as data, see `LogArg`), when and by whom. */
export interface LogEntry {
  id: number;
  /** Time it was written (ms). */
  at: number;
  turn: number;
  side: Side | null;
  key: LogLine['key'];
  args: LogArg[];
}

const STORAGE_KEY = 'novanet.gameLog';
/** The oldest lines go when there are more than this (the log lives in localStorage). */
const MAX_ENTRIES = 1500;

function load(): LogEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as LogEntry[]) : [];
  } catch {
    return [];
  }
}

/**
 * The log of the game: every line the events of every command told (see `describeEvents`), kept in
 * localStorage so it survives a reload and can be read afterwards. The page writes it; the log panel
 * reads it.
 */
@Injectable({ providedIn: 'root' })
export class GameLog {
  private i18n = inject(I18nService);
  private commands = inject(GameCommands);
  private translations = inject(CardTranslationService);

  public readonly entries = signal<LogEntry[]>(load());
  private nextId = (this.entries().at(-1)?.id ?? 0) + 1;

  public add(lines: readonly LogLine[]): void {
    if (lines.length === 0) return;
    const at = Date.now();
    const added = lines.map((l): LogEntry => ({ id: this.nextId++, at, turn: l.turn, side: l.side, key: l.key, args: l.args }));
    this.entries.update((all) => [...all, ...added].slice(-MAX_ENTRIES));
    this.save();
  }

  public clear(): void {
    this.entries.set([]);
    this.save();
  }

  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.entries()));
    } catch {
      // storage full or not allowed: the log stays in memory
    }
  }

  /** The name of a card in the language of the moment. */
  public cardName(cardId: string): string {
    const card = gameCard(cardId);
    return card ? this.translations.title(card) : cardId;
  }

  /** The text of a subroutine of an ice in the language of the app (from the card's text, as plain text). */
  public subroutineText(cardId: string, index: number): string {
    const card = gameCard(cardId);
    if (!card) return '';
    const text = this.translations.translation(card.id)?.text || card.text || '';
    const subs = text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^(<[^>]+>)*\s*\[subroutine\]/i.test(l));
    const line = subs[index] ?? '';
    return line
      .replace(/<[^>]+>/g, '')
      .replace(/\[subroutine\]\s*/i, '')
      .replace(/\[credit\]/gi, ' cr')
      .replace(/\[click\]/gi, ' click')
      .replace(/\[[^\]]+\]/g, '')
      .trim();
  }

  /** An argument as plain text (a card that was hidden is "a card" unless `reveal`). */
  public argText(arg: LogArg, reveal = false): string {
    if (typeof arg === 'string') return arg;
    if (typeof arg === 'number') return String(arg);
    if ('card' in arg) return arg.hidden && !reveal ? this.i18n.t('game.log.aCard') : this.cardName(arg.card);
    if ('sub' in arg) return this.subroutineText(arg.sub.card, arg.sub.index);
    if ('server' in arg) {
      const name = this.commands.serverName(arg.server);
      return this.i18n.t(name.key, name.args);
    }
    return this.i18n.t(arg.text);
  }

  /** A whole line as plain text (for the notifications). */
  public text(key: LogEntry['key'], args: readonly LogArg[]): string {
    return this.i18n.t(
      key,
      args.map((a) => this.argText(a)),
    );
  }
}
