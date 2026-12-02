import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { SYSTEM_GATEWAY_CATALOG } from '../../../engine/cards';
import {
  CLICKS,
  agendaPoints,
  agendaPointsToWin,
  memoryLimit,
  memoryUsed,
  strengthOf,
} from '../../../engine/engine';
import { CardObject, Catalog, Command, GameState, Side, other } from '../../../engine/types';
import { Card } from '../../../models/card';
import { PlayerView } from '../../../engine/view';
import {
  Z,
  deckZone,
  discardZone,
  handZone,
  identityZone,
  scoreZone,
} from '../../../engine/zones';
import { TranslatePipe } from '../../../i18n/translate-pipe';
import { TranslationKey } from '../../../i18n/en';
import { CardBack } from '../../card-back/card-back';
import { CardImage } from '../../card-image/card-image';
import { BreachShown, GameBreach } from '../game-breach/game-breach';
import { EncounterShown, GameEncounter } from '../game-encounter/game-encounter';
import { GameCard } from '../game-card/game-card';
import { GamePresentation } from '../game-presentation/game-presentation';
import { GameCardDetail } from '../game-card-detail/game-card-detail';
import { gameCard } from '../game-cards';
import { UiBadge, UIButton } from '../../../ui';
import { ViewportService } from '../../../services/viewport-service';
import { GameCommands, serverOf } from '../game-commands';
import { GameInteraction } from '../game-interaction';
import { GamePlayer } from '../game-player';
import { GamePreview } from '../game-preview';

/** A notification: who did it, what it says (a key and its arguments) and whether it is on its way out. */
export interface GameNotice {
  id: number;
  side: Side;
  key: TranslationKey;
  args: string[];
  leaving: boolean;
}

/** The stages of the start of a game (see `GameBoard.stage`). */
export type GameStage = 'presenting' | 'opening' | 'setup' | 'deal' | 'play';

/**
 * How long the setup takes (ms): the cards fall (the last lands at ~1.2s), the untidy piles are seen
 * for a moment and then straighten (at 1.9s, 140ms). Keep in step with the CSS.
 */
const SETUP_MS = 2100;

/** Time between the cards of a deal or a draw leaving the deck (ms). */
const DEAL_STAGGER_MS = 120;

/** A card on its way from a deck to the hand: where it stops (above the bar, to be read) and where it starts. */
interface Flyer {
  key: string;
  side: Side;
  /** The face it turns to (a card of the viewer's hand); `null`: it stays a back (the opponent's). */
  face: Card | null;
  left: number;
  top: number;
  width: number;
  height: number;
  /** Offset of the deck from where it stops, and the deck's size over the card's. */
  dx: number;
  dy: number;
  scale: number;
  delay: number;
}

/** An install, a play, a discard: the hand card rises and fades out, then the card at its destination fades in (ms; the CSS has the same). */
const INSTALL_OUT_MS = 350;
const INSTALL_IN_MS = 350;
/** One half of a flip (a rez): the old face narrows away, the new face widens back (ms; the CSS has the same). */
const FLIP_MS = 300;
/** The new face of a scored agenda widens, stays and fades (ms); the CSS delays the agenda in the score area by FLIP_MS + this. */
const SCORE_FACE_MS = 1000;

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** An install about to happen: a copy of the hand card, kept on screen to fly (see `prepareInstall`). */
export interface InstallPlan {
  objectId: number;
  /** The copy (outside the board, over everything) and where the hand card was (client coordinates). */
  clone: HTMLElement;
  left: number;
  top: number;
  width: number;
  height: number;
  /** The card could not be seen by the viewer (a back). */
  hidden?: boolean;
}

/** A card of a hand, as the deal and the draws know it. */
interface HandKey {
  key: string;
  side: Side;
  /** For the viewer's cards: the object. */
  object?: CardObject;
  /** Position in the hand, for the opponent's (they are only backs). */
  index: number;
}

/** The mulligan: the hand gathers and rises (ms), then the deck is shuffled (ms). */
const MULLIGAN_OUT_MS = 1050;
const SHUFFLE_MS = 1150;

/** A card of a hand that is leaving: it gathers with the others in the middle and rises out of sight. */
interface Leaver {
  key: string;
  side: Side;
  face: Card | null;
  left: number;
  top: number;
  width: number;
  height: number;
  /** Offset of the place where they gather (the middle of the hand, with the whole card in view). */
  gx: number;
  gy: number;
  /** How far it rises, and its angle in the heap. */
  rise: number;
  tilt: number;
  order: number;
}

/** The deck being shuffled: where it is. */
interface Shuffle {
  key: string;
  side: Side;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** How many cards of a deck are seen falling (not all of them: a deck has dozens). */
const FALLING_CARDS = 14;

/** A pile of cards (deck, discard): how many, and the card on top if it can be shown. */
interface Pile {
  label: TranslationKey;
  count: number;
  top: CardObject | null;
  /** The card on top is laid on its side (a facedown card in Archives, CR 4.4.6b). */
  topSideways: boolean;
  /** The card under the top one (shown under it, so that it does not vanish while the new top arrives). */
  under?: CardObject | null;
  underSideways?: boolean;
  /** Side of the card back drawn for the pile. */
  side: Side;
  /** A deck that drops into place when the game sets up (R&D, the stack). */
  setup: boolean;
}

/**
 * A server of the Corp. `head` is what sits at the server itself (the Archives pile, R&D, the
 * identity that marks HQ), `root` the cards installed in its root, `ice` the pieces protecting it
 * (innermost first: the outermost is the last, furthest from the server, CR 3.4.2a).
 */
interface Server {
  id: string;
  name: { key: TranslationKey; args: string[] };
  head: Pile | null;
  identity: CardObject | null;
  root: CardObject[];
  ice: CardObject[];
}

/** The numbers shown in a player's panel. */
interface Panel {
  side: Side;
  credits: number;
  /** One entry per click of the turn: `true` while it is still to spend. */
  clicks: boolean[];
  handCount: number;
  points: number;
  pointsToWin: number;
  tags: number;
  badPublicity: number;
  memoryUsed: number;
  memoryLimit: number;
}

/**
 * The game board for one player: the Corp's half on the left and the Runner's on the right, each
 * with its hand and its bar (the turn and the run are in `app-game-status`). It only draws a `PlayerView` (what
 * that player may see): the rules, and which things can be clicked, stay in the engine.
 */
@Component({
  selector: 'app-game-board',
  imports: [UiBadge, UIButton, GameBreach, GameEncounter, GameCard, GameCardDetail, GamePresentation, CardBack, CardImage, TranslatePipe, NgTemplateOutlet],
  providers: [GamePreview, GameInteraction],
  templateUrl: './game-board.html',
  styleUrl: './game-board.scss',
  host: {
    '(window:keydown)': 'onKey($event, true)',
    '(window:keyup)': 'onKey($event, false)',
    '(window:blur)': 'fullCard.set(false)',
  },
})
export class GameBoard {
  private previewState = inject(GamePreview);

  /** The card under the pointer, if the viewer can see it: shown large, floating over the other half. */
  public preview = computed(() => gameCard(this.previewState.object()?.cardId ?? ''));
  /** The card under the pointer as it is in the game (counters, rezzed or not). */
  public previewObject = computed(() => this.previewState.object());

  /**
   * The strength the card under the pointer has right now (an icebreaker's boost, a bonus of the
   * ice), only for a card that is installed and has one; else the detail shows the printed value.
   */
  public previewStrength = computed<number | null>(() => {
    const object = this.previewState.object();
    const card = this.preview();
    if (!object || !card || card.strength == null) return null;
    if (!object.zone.startsWith('ice:') && object.zone !== Z.rig) return null;
    try {
      return strengthOf(this.state(), this.catalog(), object.objectId);
    } catch {
      return null;
    }
  });

  // ---- the mobile layout: a tap on a card opens its detail as a sheet from the bottom, with the actions under it
  /** The card tapped, as it is in the game now (counters, rezzed or not) if it is still there. */
  protected sheetObject = computed(() => {
    const tapped = this.interaction.inspected();
    return tapped ? (this.view().objects[tapped.objectId] ?? tapped) : null;
  });
  protected sheetCard = computed(() => gameCard(this.sheetObject()?.cardId ?? ''));
  protected sheetStrength = computed<number | null>(() => {
    const object = this.sheetObject();
    const card = this.sheetCard();
    if (!object || !card || card.strength == null) return null;
    if (!object.zone.startsWith('ice:') && object.zone !== Z.rig) return null;
    try {
      return strengthOf(this.state(), this.catalog(), object.objectId);
    } catch {
      return null;
    }
  });
  /** What can be done with the card (the engine's legal commands about it), each as a button. */
  protected sheetActions = computed(() => {
    const id = this.sheetObject()?.objectId;
    return id === undefined ? [] : (this.interaction.byObject().get(id) ?? []);
  });
  /** A click on the server itself (not on a button or a card action in it) while choosing where to run: run there. */
  protected pickRun(event: Event, serverId: string): void {
    const command = this.interaction.runs().get(serverId);
    if (!command || (event.target as HTMLElement).closest('button, a')) return;
    this.interaction.submit(command);
  }

  protected closeSheet(): void {
    this.interaction.inspected.set(null);
  }
  protected act(command: Command): void {
    this.closeSheet();
    this.interaction.submit(command);
  }

  /** Shift is held: the preview shows the whole picture of the card, as printed, instead of the detail. */
  public fullCard = signal(false);

  /**
   * The card that rises in a hand (or among the agendas) is the one whose stripe of the row the pointer is
   * in, by the pointer's x alone: the cards overlap and the risen one moves, so deciding it by which card is
   * under the pointer made two neighbours take it from each other, turn after turn.
   */
  protected lift(event: PointerEvent): void {
    const row = event.currentTarget as HTMLElement;
    if (!row.classList.contains('raise')) return;
    let hit: Element | null = null;
    const cards = Array.from(row.querySelectorAll(':scope > app-game-card'));
    if (event.type !== 'pointerleave') {
      for (const card of cards) {
        const r = card.getBoundingClientRect();
        // the last of the cards over this x is the one on top
        if (event.clientX >= r.left && event.clientX <= r.right) hit = card;
      }
    }
    for (const card of cards) card.classList.toggle('lifted', card === hit);
  }

  protected onKey(event: KeyboardEvent, down: boolean): void {
    if (event.key === 'Shift') this.fullCard.set(down);
  }

  /** The card is the Corp's (the left half): the preview floats over the right half, else the left. */
  public previewOnRight = computed(() => this.previewState.onRight() || this.previewState.object()?.owner === 'corp');

  public view = input.required<PlayerView>();
  public catalog = input<Catalog>(SYSTEM_GATEWAY_CATALOG);
  /**
   * The commands the viewer may give now (the engine's `legalCommands` when it is their turn to
   * decide, else none). The board makes them clickable where they belong: on the card they are
   * about, on the server a run goes to. The rest (basic actions, end turn, answers to a choice…) are
   * `app-game-actions`. A chosen command comes out of `command`.
   */
  public legal = input<Command[]>([]);
  public command = output<Command>();

  protected interaction = inject(GameInteraction);
  private host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /**
   * The cards of a hand arrive by flying from their deck: the deal at the start of the game and every
   * draw after it are the same thing, a card that is in a hand and not yet *known* (shown). Off by
   * default (the lab shows any moment of a game at once).
   */
  public animateHand = input<boolean>(false);
  /** Cards (by key) that have arrived and are shown. */
  private known = signal<ReadonlySet<string>>(new Set());
  /** Cards that have left their deck (their flight has started): the deck's counter has counted them. */
  private left = signal<ReadonlySet<string>>(new Set());
  private launched = new Set<string>();
  protected flyers = signal<Flyer[]>([]);
  /** Cards just installed: drawn faded out at their place, and faded in after the hand card has gone. */
  private fadingIn = signal<ReadonlySet<number>>(new Set());
  protected isFadingIn = (id: number) => this.fadingIn().has(id);
  /** Cards just put in the rig: they come in from the right once their row has opened. */
  private slidingIn = signal<ReadonlySet<number>>(new Set());
  protected isSlidingIn = (id: number) => this.slidingIn().has(id);
  /** Cards the page knows will arrive (a stolen agenda, a card trashed from an access) but whose turn has not come yet: kept out of sight. */
  private held = signal<ReadonlySet<number>>(new Set());
  protected isHeld = (id: number) => this.held().has(id);
  public holdBack(ids: number[]): void {
    if (ids.length > 0) this.held.update((set) => new Set([...set, ...ids]));
  }
  public release(id: number): void {
    this.held.update((set) => {
      const next = new Set(set);
      next.delete(id);
      return next;
    });
  }

  /** Agendas just scored: they come down into the score area once the face has been shown. */
  private scoredIn = signal<ReadonlySet<number>>(new Set());
  protected isScoredIn = (id: number) => this.scoredIn().has(id);
  /** Cards being rezzed: their new face turns in after the old one has turned away. */
  private flippingIn = signal<ReadonlySet<number>>(new Set());
  protected isFlippingIn = (id: number) => this.flippingIn().has(id);
  protected leavers = signal<Leaver[]>([]);
  protected shuffles = signal<Shuffle[]>([]);
  /** The cards of the hand that are gathering and rising (their real element is hidden meanwhile). */
  private hiding = signal<ReadonlySet<string>>(new Set());
  /** The cards of a new hand wait (a mulligan: the old hand leaves and the deck is shuffled first). */
  private hold = signal(false);
  /** The cards that a shuffle shows, by number from the back (a few backs, each pulled to the front in turn). */
  protected readonly shuffleCards = [0, 1, 2, 3, 4, 5];

  /**
   * Where the start of the game is. `presenting`: the players are shown in their halves and the play
   * areas are out of sight (the decks and identities not there yet); the start button, in the middle,
   * sends it to `opening`: the presentations slide away and the play areas in. `setup`: the decks and
   * the identities drop into place. `play`: the game, as normal (also what the lab uses).
   */
  public stage = input<GameStage>('play');
  protected presenting = computed(() => this.stage() === 'presenting');
  /** The start button was pressed. */
  public start = output<void>();
  /** The play areas have finished sliding into view. */
  public opened = output<void>();
  /** The decks and the identities are in place. */
  public setupDone = output<void>();
  /** The first hands have been dealt: the game can start asking things. */
  public dealt = output<void>();

  /** The cards that fall onto a deck when the game sets up, by index (a deck smaller than this has fewer). */
  protected readonly fallIndexes = Array.from({ length: FALLING_CARDS }, (_, i) => i);

  /** A different, always the same, angle for each falling card (degrees, -12..12). */
  protected tilt(n: number): string {
    return `${((n * 37) % 25) - 12}deg`;
  }

  /** The Runner's half has finished sliding (both go at the same time). */
  protected onSlid(event: TransitionEvent): void {
    if (event.target === event.currentTarget && event.propertyName === 'transform' && this.stage() === 'opening') {
      this.opened.emit();
    }
  }

  /** The side that is deciding (the bot taking its time): its bar shows it. */
  public thinking = input<Side | null>(null);
  /** What the players have just done, shown as notifications at the top of the half of whoever did it. */
  public notices = input<GameNotice[]>([]);
  /** The breach being shown (the cards accessed), driven by the page from the events of the commands. */
  public breach = input<BreachShown | null>(null);
  /** The viewer pressed "run" (in the footer) and has to choose the server: the servers are buttons. */
  public runPicking = input(false);
  /** The encounter being shown (the ice and its subroutines), driven by the page like the breach. */
  public encounter = input<EncounterShown | null>(null);
  /** Where the Runner is while the page replays a run (instead of where the state says): the server and the index of the ice from the outermost. */
  public runMark = input<{ serverId: string; position: number } | null>(null);

  /** Who plays each side, for the presentation (the profile bar at the foot of each half). */
  public players = input<Partial<Record<Side, GamePlayer>>>({});

  constructor() {
    this.interaction.emit = (c) => this.command.emit(c);
    effect(() => this.interaction.view.set(this.view()));
    // a server is to be chosen: the Corp's half is shown (the servers are the buttons); when it is chosen, back to yours
    let lastPicking = false;
    effect(() => {
      const picking = this.pickServer();
      if (picking === lastPicking) return;
      lastPicking = picking;
      if (picking) this.mobileView.set(this.viewer() === 'corp' ? 'own' : 'opponent');
      else if (this.view().turn.active === this.viewer()) this.mobileView.set('own');
    });
    // the turn changes hands: the mobile view follows it (the opponent's during its turn, then yours again)
    let lastActive: Side | null = null;
    effect(() => {
      const v = this.view();
      const active = v.status === 'playing' ? v.turn.active : null;
      if (active !== lastActive) {
        lastActive = active;
        if (active) this.mobileView.set(active === this.viewer() ? 'own' : 'opponent');
      }
    });
    effect(() => this.interaction.legal.set(this.legal()));
    effect(() => this.interaction.picking.set(this.runPicking()));
    // a new game starts from the presentation: nothing of the last one is known any more (the object ids
    // are numbered again)
    effect(() => {
      if (this.stage() !== 'presenting') return;
      untracked(() => {
        this.launched.clear();
        this.known.set(new Set());
        this.left.set(new Set());
        this.flyers.set([]);
        this.leavers.set([]);
        this.shuffles.set([]);
        this.slidingIn.set(new Set());
        this.flippingIn.set(new Set());
        this.hiding.set(new Set());
        this.hold.set(false);
      });
    });
    // a card that enters a hand flies in from its deck, once the game is being played (or dealt)
    effect(() => {
      const stage = this.stage();
      const entering = this.entering();
      if (stage !== 'deal' && stage !== 'play') return;
      if (this.hold()) return;
      const fresh = entering.filter((k) => !this.launched.has(k.key));
      untracked(() => {
        if (fresh.length > 0) requestAnimationFrame(() => this.launch(fresh));
        else if (stage === 'deal' && entering.length === 0) this.dealt.emit();
      });
    });
    // the opponent's backs are numbered: when the hand is smaller, the numbers that are gone are free again
    effect(() => {
      const count = Math.min(this.panels()[this.opponent()].handCount, 10);
      untracked(() =>
        this.known.update((known) => {
          const keep = [...known].filter((k) => !k.startsWith('o' + this.opponent()) || Number(k.slice(1 + this.opponent().length)) < count);
          return keep.length === known.size ? known : new Set(keep);
        }),
      );
    });
    // the setup is CSS animations; this just waits for them
    effect((onCleanup) => {
      if (this.stage() !== 'setup') return;
      const timer = setTimeout(() => this.setupDone.emit(), SETUP_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  public viewer = computed(() => this.view().viewer);
  public opponent = computed(() => other(this.viewer()));

  /** The view as a state, for the engine's helpers (it only lacks the random generator state). */
  private state = computed(() => ({ ...this.view(), rngState: 0 }) as unknown as GameState);

  private objectsIn(zone: string): CardObject[] {
    const v = this.view();
    return (v.zones[zone] ?? []).map((id) => v.objects[id]).filter((o) => !!o);
  }

  // ---- the two panels
  public panel(side: Side): Panel {
    const s = this.state();
    const p = s.players[side];
    const total = CLICKS[side];
    const left = s.turn.active === side ? p.clicks : 0;
    const cat = this.catalog();
    return {
      side,
      credits: p.credits,
      clicks: Array.from({ length: total }, (_, i) => i < left),
      handCount: (s.zones[handZone(side)] ?? []).length,
      points: agendaPoints(s, cat, side),
      pointsToWin: agendaPointsToWin(s),
      tags: p.tags,
      badPublicity: p.badPublicity,
      memoryUsed: side === 'runner' ? memoryUsed(s, cat) : 0,
      memoryLimit: side === 'runner' ? memoryLimit(s, cat) : 0,
    };
  }
  /** Clicks still to spend, for the accessible name of the click icons. */
  public clicksLeft = (panel: Panel) => panel.clicks.filter((c) => c).length;

  public panels = computed(() => ({ corp: this.panel('corp'), runner: this.panel('runner') }));
  // ---- the mobile layout: one half at a time (yours, or the opponent's), the other side's numbers in a strip
  protected mobile = inject(ViewportService).isMobile;
  /** Which half the mobile layout shows: `own` or `opponent`. */
  protected mobileView = signal<string>('own');
  protected mobileSide = computed<Side>(() => (this.mobileView() === 'own' ? this.viewer() : other(this.viewer())));
  /** The viewer has to choose a server (an event that asks where to run): the servers are the Corp's, so that is the half to see. */
  protected pickServer = computed(
    () =>
      this.interaction.legal().some((c) => (c.type === 'choose' && serverOf(c) !== undefined) || (c.type === 'run' && this.runPicking())),
  );
  /** During the opponent's turn its half is open and cannot be closed, and neither while a server is to be chosen: the strip is locked. */
  protected mobileLocked = computed(
    () => this.pickServer() || (this.view().status === 'playing' && this.view().turn.active !== this.viewer()),
  );
  /** What is asked of the viewer, as a line over the half (the mobile layout has no dock for it). */
  private commands = inject(GameCommands);
  protected mobilePrompt = computed(() => {
    const v = this.view();
    if (!this.mobile() || v.status !== 'playing' || v.pending?.player !== this.viewer()) return null;
    // only for the server to choose (the footer's row of commands has the prompt of every other decision)
    if (!this.pickServer()) return null;
    return this.pickServer() ? { key: 'game.prompt.pickServer' as const, args: [] as string[] } : this.commands.prompt(v);
  });
  /** The opponent, whose strip is on top of the mobile layout (a tap opens its half like a sheet from the top). */
  protected mobileOpponent = computed<Side>(() => other(this.viewer()));
  protected toggleOpponent(): void {
    if (!this.mobileLocked()) this.mobileView.set(this.mobileView() === 'own' ? 'opponent' : 'own');
  }

  /** A side's numbers, for the templates that are given a side. */
  protected panelOf = (side: Side) => this.panels()[side];

  // ---- the Corp's servers
  public servers = computed<Server[]>(() => {
    const v = this.view();
    const remotes = [
      ...new Set(
        Object.keys(v.zones)
          .map((key) => /^(?:ice|root):(remote\d+)$/.exec(key)?.[1])
          .filter((id): id is string => !!id && (v.zones['ice:' + id]?.length || v.zones['root:' + id]?.length) > 0),
      ),
    ].sort((a, b) => parseInt(a.slice(6), 10) - parseInt(b.slice(6), 10));
    const base = (id: string, key: TranslationKey, args: string[] = []) => ({
      id,
      name: { key, args },
      root: this.objectsIn('root:' + id),
      // the zone lists the outermost piece first: turned over, the innermost comes first
      ice: this.objectsIn('ice:' + id).reverse(),
    });
    const archives = this.objectsIn(Z.archives);
    // the engine lists a pile from its top (a card that arrives goes first): the top is the first, not the last
    const lastArchived = archives[0] ?? null;
    return [
      {
        ...base('archives', 'game.archives'),
        identity: null,
        head: {
          label: 'game.archives',
          count: archives.length,
          top: lastArchived,
          topSideways: !!lastArchived && !lastArchived.faceUp,
          under: archives[1] ?? null,
          underSideways: !!archives[1] && !archives[1].faceUp,
          side: 'corp',
          setup: false,
        },
      },
      {
        ...base('rd', 'game.rd'),
        identity: null,
        head: { label: 'game.rd', count: this.objectsIn(Z.rd).length, top: null, topSideways: false, side: 'corp', setup: true },
      },
      // HQ: the identity marks where it is; the Corp's hand is HQ
      { ...base('hq', 'game.hq'), identity: this.identity('corp'), head: null },
      ...remotes.map((id) => ({
        ...base(id, 'game.remote', [id.slice(6)]),
        identity: null,
        head: null,
      })),
    ];
  });

  public identity(side: Side): CardObject | null {
    return this.objectsIn(identityZone(side))[0] ?? null;
  }

  // ---- the Runner's side
  public rig = computed(() => {
    const cat = this.catalog();
    const rig = this.objectsIn(Z.rig);
    const of = (type: string) => rig.filter((o) => cat[o.cardId]?.type === type);
    return [
      { label: 'game.programs' as TranslationKey, cards: of('program') },
      { label: 'game.hardware' as TranslationKey, cards: of('hardware') },
      { label: 'game.resources' as TranslationKey, cards: of('resource') },
    ];
  });
  public runnerPiles = computed<Pile[]>(() => {
    const heap = this.objectsIn(discardZone('runner'));
    return [
      { label: 'game.stack', count: this.objectsIn(deckZone('runner')).length, top: null, topSideways: false, side: 'runner', setup: true },
      { label: 'game.heap', count: heap.length, top: heap[0] ?? null, topSideways: false, under: heap[1] ?? null, underSideways: false, side: 'runner', setup: false },
    ];
  });
  public runnerIdentity = computed(() => this.identity('runner'));

  /** How many cards of a side's hand to draw as backs (the opponent's hand is only a fan). */
  public handBacks = (side: Side) => Array.from({ length: Math.min(this.panels()[side].handCount, 10) });

  /** Agendas scored (Corp) or stolen (Runner) by a side. */
  public scored = (side: Side) => this.objectsIn(scoreZone(side));

  /** The viewer's hand, face up. The opponent's is only a count in their panel. */
  public hand = computed(() => this.objectsIn(handZone(this.viewer())));

  // ---- the deal and the draws
  /** Every card of both hands, as a key. */
  private handKeys = computed<HandKey[]>(() => {
    const viewer = this.viewer();
    const opponent = this.opponent();
    const mine = this.hand().map((object, index): HandKey => ({ key: 'c' + object.objectId, side: viewer, object, index }));
    const theirs = this.handBacks(opponent).map((_, index): HandKey => ({ key: 'o' + opponent + index, side: opponent, index }));
    return [...mine, ...theirs];
  });
  /** The cards in a hand that have not arrived yet (nothing, if the hands are not animated). */
  private entering = computed(() => (this.animateHand() ? this.handKeys().filter((k) => !this.known().has(k.key)) : []));
  private enteringKeys = computed(() => new Set(this.entering().map((k) => k.key)));
  protected isEntering = (key: string) => this.enteringKeys().has(key) || this.hiding().has(key);
  /** A card that has arrived: it settles behind the bar (a short pause above it first). */
  protected isSettled = (key: string) => this.animateHand() && this.known().has(key);

  /** The cards of a deck that are still to be dealt (they are in the hand already, but the deck has not given them up). */
  private undealt = (side: Side) =>
    this.entering().filter((k) => k.side === side && !this.left().has(k.key)).length;
  /** The count of a side's deck as it is shown now (for the copy of the counter over a shuffle). */
  protected shuffleCount(side: Side): number {
    const pile = side === 'corp' ? this.servers().find((server) => server.id === 'rd')?.head : this.runnerPiles()[0];
    return pile ? this.deckCount(pile) : 0;
  }

  /** The count a deck shows: what is in it plus what it is still to deal. */
  protected deckCount = (pile: Pile) => pile.count + (pile.setup ? this.undealt(pile.side) : 0);

  /**
   * The mulligan, first part: the cards of a side's hand gather one over the other in the middle of the
   * hand and rise out of sight. Resolves when they are gone; the new hand (the next state) then waits
   * (`hold`) for `playShuffle`. Call it *before* giving the engine the command: it animates what is on
   * the board now.
   */
  public playMulliganOut(side: Side): Promise<void> {
    this.hold.set(true);
    const board = this.host.querySelector<HTMLElement>('.board');
    const mine = side === this.viewer();
    const slots = [
      ...this.host.querySelectorAll<HTMLElement>(mine ? '[data-hand]' : `[data-hand-opp^="${side}:"]`),
    ];
    if (!board || slots.length === 0) return Promise.resolve();
    const origin = board.getBoundingClientRect();
    const rects = slots.map((el) => el.getBoundingClientRect());
    const middle = (Math.min(...rects.map((r) => r.left)) + Math.max(...rects.map((r) => r.right))) / 2;
    const lift = rects[0].height * 0.3;
    const keys: string[] = [];
    const leavers = slots.map((el, i): Leaver => {
      const r = rects[i];
      const object = mine ? this.view().objects[Number(el.dataset['hand'])] : undefined;
      keys.push(mine ? 'c' + el.dataset['hand'] : 'o' + (el.dataset['handOpp'] ?? '').replace(':', ''));
      return {
        key: 'l' + side + i,
        side,
        face: object ? gameCard(object.cardId) : null,
        left: r.left - origin.left,
        top: r.top - origin.top,
        width: r.width,
        height: r.height,
        // they heap up with a little offset each, in the middle of the hand, above the bar
        gx: middle - (r.left + r.width / 2) + (i - (slots.length - 1) / 2) * 3,
        gy: -lift - i * 2,
        rise: -r.height * 3,
        tilt: ((i * 37) % 9) - 4,
        order: i,
      };
    });
    if (!mine) {
      // the opponent's backs are numbered, and their number does not change: forget them, so that the new
      // hand's backs fly in like any new cards once the deck has been shuffled
      const forget = (set: ReadonlySet<string>) => new Set([...set].filter((k) => !keys.includes(k)));
      this.known.update(forget);
      this.left.update(forget);
      keys.forEach((k) => this.launched.delete(k));
    }
    this.hiding.set(new Set(keys));
    this.leavers.set(leavers);
    return new Promise((resolve) =>
      setTimeout(() => {
        this.leavers.set([]);
        resolve();
      }, MULLIGAN_OUT_MS),
    );
  }

  /**
   * The mulligan, second part: the deck of a side is shuffled (a riffle over it). Resolves when it is
   * done, and only then do the cards of the new hand fly in. Call it after the engine took the command.
   */
  public playShuffle(side: Side): Promise<void> {
    this.hiding.set(new Set());
    const board = this.host.querySelector<HTMLElement>('.board');
    const deck = this.host.querySelector<HTMLElement>(`[data-deck="${side}"]`);
    if (!board || !deck) {
      this.hold.set(false);
      return Promise.resolve();
    }
    const origin = board.getBoundingClientRect();
    const r = deck.getBoundingClientRect();
    this.shuffles.set([
      { key: 'shuffle' + side, side, left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height },
    ]);
    return new Promise((resolve) =>
      setTimeout(() => {
        this.shuffles.set([]);
        this.hold.set(false);
        resolve();
      }, SHUFFLE_MS),
    );
  }

  /**
   * An install, first part. Called *before* the engine takes the command: takes a copy of the hand card
   * and keeps it on screen, over everything, where the card was (the real one is about to leave the
   * hand). `null` when the card cannot be found.
   */
  public prepareInstall(objectId: number, side: Side): InstallPlan | null {
    const mine = side === this.viewer();
    const candidates = [
      ...this.host.querySelectorAll<HTMLElement>(mine ? `[data-hand="${objectId}"]` : `[data-hand-opp^="${side}:"]`),
    ];
    // the opponent's hand is backs, not told apart: the last one goes
    const source = candidates.at(-1);
    if (!source) return null;
    const r = source.getBoundingClientRect();
    const clone = source.cloneNode(true) as HTMLElement;
    Object.assign(clone.style, {
      position: 'fixed',
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      margin: '0',
      zIndex: '5000',
      pointerEvents: 'none',
      transformOrigin: 'center',
    });
    document.body.appendChild(clone);
    return { objectId, clone, left: r.left, top: r.top, width: r.width, height: r.height };
  }

  /**
   * An install, second part. Called right after the engine took the command, in the same turn (before the
   * board is drawn again). `landedId` is the card that now stands where it was installed: a card changing
   * zone becomes a *new object* with a new id, so it is not the id of the command. The copy of the hand
   * card rises and fades out; then the card at its destination fades in (it is drawn already faded out:
   * `.fading-in`). Resolves when both are done.
   */
  public async playInstall(plan: InstallPlan, landedId: number, kind: 'fade' | 'slide' = 'fade'): Promise<void> {
    const arriving = kind === 'slide' ? this.slidingIn : this.fadingIn;
    arriving.update((set) => new Set(set).add(landedId));
    this.release(landedId);
    void this.revealCard(landedId);
    const animation = plan.clone.animate(
      [
        { opacity: 1, transform: 'translateY(0px)' },
        { opacity: 0, transform: 'translateY(-48px)' },
      ],
      { duration: INSTALL_OUT_MS, easing: 'ease-in', fill: 'forwards' },
    );
    await animation.finished.catch(() => undefined);
    plan.clone.remove();
    // the card at the destination comes in after it, as long as it takes
    await new Promise<void>((resolve) => setTimeout(resolve, kind === 'slide' ? INSTALL_IN_MS + 350 : INSTALL_IN_MS));
    arriving.update((set) => {
      const next = new Set(set);
      next.delete(landedId);
      return next;
    });
  }

  /**
   * A card that arrives where the row of servers (which scrolls sideways) is not showing: the row scrolls to it,
   * smoothly, to put it in the middle. Only that row moves (the scrolling is done by hand, so that nothing else does).
   */
  private async revealCard(objectId: number): Promise<void> {
    let el: HTMLElement | null = null;
    for (let frame = 0; frame < 40 && !el; frame++) {
      el = this.host.querySelector<HTMLElement>(`[data-obj="${objectId}"]`);
      if (!el) await nextFrame();
    }
    if (el) this.scrollRowTo(el);
  }

  /** Whatever happens at a server that the row of servers is not showing: the row scrolls to it. */
  public revealServer(serverId: string): void {
    const column = this.host.querySelector<HTMLElement>(`[data-column="${serverId}"]`);
    if (column) this.scrollRowTo(column);
  }

  /** The row of servers (the Corp's side, which scrolls sideways) puts `el` in the middle if it is not in view. */
  private scrollRowTo(el: HTMLElement): void {
    const scroller = el.closest<HTMLElement>('.side');
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return;
    const area = scroller.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    if (rect.left >= area.left && rect.right <= area.right) return;
    scroller.scrollTo({ left: scroller.scrollLeft + (rect.left - area.left) - (area.width - rect.width) / 2, behavior: 'smooth' });
  }

  /**
   * A rez, first part: a copy of the card as it is (its old face) is kept on screen over it.
   * Call it before giving the engine the command.
   */
  public prepareFlip(objectId: number, attr = 'data-obj'): InstallPlan | null {
    const source = this.host.querySelector<HTMLElement>(`[${attr}="${objectId}"]`);
    if (!source) return null;
    const r = source.getBoundingClientRect();
    const clone = source.cloneNode(true) as HTMLElement;
    Object.assign(clone.style, {
      position: 'fixed',
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      margin: '0',
      zIndex: '5000',
      pointerEvents: 'none',
      transformOrigin: 'center',
    });
    document.body.appendChild(clone);
    const hidden = (this.view().objects[objectId]?.cardId ?? '') === '';
    return { objectId, clone, left: r.left, top: r.top, width: r.width, height: r.height, hidden };
  }

  /**
   * A rez, second part: right after the engine took the command (the card keeps its id). The old face
   * narrows to the middle from right and left and goes; then the card, drawn narrowed to nothing from the
   * start, widens back with its new face.
   */
  public async playFlip(plan: InstallPlan): Promise<void> {
    this.flippingIn.update((set) => new Set(set).add(plan.objectId));
    const animation = plan.clone.animate(
      [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }],
      { duration: FLIP_MS, easing: 'ease-in', fill: 'forwards' },
    );
    await animation.finished.catch(() => undefined);
    plan.clone.remove();
    await new Promise<void>((resolve) => setTimeout(resolve, FLIP_MS));
    this.flippingIn.update((set) => {
      const next = new Set(set);
      next.delete(plan.objectId);
      return next;
    });
  }

  /**
   * A score: the agenda is a new object in the score area (the Corp's). Its old face (a copy, from
   * `prepareFlip`) narrows away from right and left; the new face widens back in the same place, stays a
   * moment and fades; then the agenda comes down from above into the score area. Resolves when it is there.
   */
  public async playScore(plan: InstallPlan, landedId: number): Promise<void> {
    this.scoredIn.update((set) => new Set(set).add(landedId));
    const narrow = plan.clone.animate(
      [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }],
      { duration: FLIP_MS, easing: 'ease-in', fill: 'forwards' },
    );
    await narrow.finished.catch(() => undefined);
    plan.clone.remove();
    // the new face: a copy of the card as it is now in the score area, put where the agenda was
    let dest: HTMLElement | null = null;
    for (let frame = 0; frame < 40 && !dest; frame++) {
      await nextFrame();
      dest = this.host.querySelector<HTMLElement>(`[data-obj="${landedId}"]`);
    }
    if (dest) {
      const face = dest.cloneNode(true) as HTMLElement;
      face.classList.remove('scored-in');
      Object.assign(face.style, {
        position: 'fixed',
        left: `${plan.left}px`,
        top: `${plan.top}px`,
        width: `${plan.width}px`,
        height: `${plan.height}px`,
        margin: '0',
        zIndex: '5000',
        pointerEvents: 'none',
        transformOrigin: 'center',
      });
      document.body.appendChild(face);
      const shown = face.animate(
        [
          { transform: 'scaleX(0)', opacity: 1, offset: 0 },
          { transform: 'scaleX(1)', opacity: 1, offset: 0.25 },
          { transform: 'scaleX(1)', opacity: 1, offset: 0.8 },
          { transform: 'scaleX(1)', opacity: 0, offset: 1 },
        ],
        { duration: SCORE_FACE_MS, easing: 'ease-out', fill: 'forwards' },
      );
      await shown.finished.catch(() => undefined);
      face.remove();
    }
    // the agenda in the score area comes down (its own delay is the time the two steps above take)
    await new Promise<void>((resolve) => setTimeout(resolve, INSTALL_IN_MS));
    this.scoredIn.update((set) => {
      const next = new Set(set);
      next.delete(landedId);
      return next;
    });
  }

  /**
   * Takes the hands as they are: nothing flies in (a game that starts with the hands already dealt, or
   * a quick start while testing). Everything else about the deal is forgotten.
   */
  public adoptHands(): void {
    const keys = this.handKeys().map((k) => k.key);
    this.launched.clear();
    this.flyers.set([]);
    this.leavers.set([]);
    this.shuffles.set([]);
    this.hiding.set(new Set());
    this.hold.set(false);
    this.left.set(new Set(keys));
    this.known.set(new Set(keys));
  }

  /** Sets cards flying: each from its deck to just above its place in the hand (where it stops to be read). */
  /** A copy of the top card of a deck rises and fades out (a card being drawn leaves it). */
  private riseFromDeck(deck: HTMLElement, delay: number): void {
    const back = deck.querySelector<HTMLElement>('.pile-back');
    if (!back) return;
    const r = back.getBoundingClientRect();
    const clone = back.cloneNode(true) as HTMLElement;
    Object.assign(clone.style, {
      position: 'fixed',
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      margin: '0',
      zIndex: '5000',
      pointerEvents: 'none',
    });
    document.body.appendChild(clone);
    const animation = clone.animate(
      [
        { opacity: 1, transform: 'translateY(0px)' },
        { opacity: 0, transform: 'translateY(-48px)' },
      ],
      { duration: INSTALL_OUT_MS, delay, easing: 'ease-in', fill: 'both' },
    );
    void animation.finished.catch(() => undefined).then(() => clone.remove());
  }

  private launch(all: HandKey[]): void {
    // (some may have been adopted since they were asked for)
    const cards = all.filter((card) => !this.known().has(card.key));
    const board = this.host.querySelector<HTMLElement>('.board');
    if (!board) return;
    const origin = board.getBoundingClientRect();
    const created: Flyer[] = [];
    const sideIndex: Record<string, number> = {};
    for (const card of cards) {
      this.launched.add(card.key);
      const slot = this.host.querySelector<HTMLElement>(
        card.object ? `[data-hand="${card.object.objectId}"]` : `[data-hand-opp="${card.side}:${card.index}"]`,
      );
      const deck = this.host.querySelector<HTMLElement>(`[data-deck="${card.side}"]`);
      if (!slot || !deck) {
        this.arrive(card.key);
        continue;
      }
      const to = slot.getBoundingClientRect();
      const from = deck.getBoundingClientRect();
      // it stops with the whole card in view, over the bar; then it settles behind it
      const lift = to.height * 0.3;
      const n = (sideIndex[card.side] = (sideIndex[card.side] ?? -1) + 1);
      // first a card of the deck rises and goes, then the card of the hand comes down from above
      this.riseFromDeck(deck, n * DEAL_STAGGER_MS);
      window.setTimeout(() => this.left.update((left) => new Set(left).add(card.key)), n * DEAL_STAGGER_MS);
      created.push({
        key: card.key,
        side: card.side,
        face: card.object ? gameCard(card.object.cardId) : null,
        left: to.left - origin.left,
        top: to.top - origin.top - lift,
        width: to.width,
        height: to.height,
        dx: from.left + from.width / 2 - (to.left + to.width / 2),
        dy: from.top + from.height / 2 - (to.top - lift + to.height / 2),
        scale: from.width / to.width,
        delay: n * DEAL_STAGGER_MS + INSTALL_OUT_MS,
      });
    }
    if (created.length > 0) this.flyers.update((all) => [...all, ...created]);
  }

  /** The flight starts: the deck lets go of the card. */
  protected departed(flyer: Flyer): void {
    this.left.update((left) => new Set(left).add(flyer.key));
  }

  /** The flight ends: the card is shown in the hand (and settles behind the bar). */
  protected landed(flyer: Flyer): void {
    this.flyers.update((all) => all.filter((f) => f.key !== flyer.key));
    this.arrive(flyer.key);
  }

  private arrive(key: string): void {
    this.left.update((left) => new Set(left).add(key));
    this.known.update((known) => new Set(known).add(key));
  }

  // ---- the run, drawn on the Corp's servers
  /** Where the Runner is: the server and the index of the piece of ice from the outermost (`iceCount` = the server). */
  public run = computed(() => {
    const mark = this.runMark();
    if (mark) return mark;
    const v = this.view();
    if (!v.run) return null;
    const iceCount = (v.zones['ice:' + v.run.server] ?? []).length;
    return { serverId: v.run.server, position: Math.min(v.run.position, iceCount) };
  });

  /** The Runner is at this piece of ice (`index` counts from the innermost, as `Server.ice` does). */
  public runAtIce(server: Server, index: number): boolean {
    const r = this.run();
    return !!r && r.serverId === server.id && r.position === server.ice.length - 1 - index;
  }
  /** The Runner is past all the ice, at the server itself. */
  public runAtServer(server: Server): boolean {
    const r = this.run();
    return !!r && r.serverId === server.id && r.position >= server.ice.length;
  }
}
