import { Dialog } from '@angular/cdk/dialog';
import { Component, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { GameActions } from '../../components/game/game-actions/game-actions';
import { GameBoard, GameNotice, GameStage } from '../../components/game/game-board/game-board';
import { GameStatus } from '../../components/game/game-status/game-status';
import { BreachShown } from '../../components/game/game-breach/game-breach';
import { EncounterShown } from '../../components/game/game-encounter/game-encounter';
import { ViewportService } from '../../services/viewport-service';
import { GameLog } from '../../components/game/game-log/game-log';
import { describeEvents } from '../../components/game/game-log/game-log-events';
import { GameLogPanel } from '../../components/game/game-log/game-log-panel';
import { GamePointsBanner } from '../../components/game/game-points-banner/game-points-banner';
import { GameTurnBanner } from '../../components/game/game-turn-banner/game-turn-banner';
import { ConfirmDialog } from '../../components/dialogs/confirm-dialog/confirm-dialog';
import { DIALOGS_CONFIG, LOCKED_DIALOG } from '../../const/dialogConfig';
import { Z, discardZone, isInstalledZone, scoreZone, serverOfZone, zone } from '../../engine/zones';
import { getDefinition } from '../../engine/definitions';
import { agendaPoints } from '../../engine/engine';
import { GameCommands, Label } from '../../components/game/game-commands';
import { GamePlayer } from '../../components/game/game-player';
import { HeaderSlotDirective } from '../../directives/header-slot';
import { FirebaseService } from '../../services/firebase-service';
import {
  Command,
  GameEvent,
  GameState,
  LocalSession,
  STARTER_CORP,
  STARTER_RUNNER,
  Side,
  SYSTEM_GATEWAY_CATALOG,
} from '../../engine';
import { TranslatePipe } from '../../i18n/translate-pipe';
import { DialogResult } from '../../models/DialogResult';
import { UiIconButton } from '../../ui';

/** How long a bot "thinks" before a decision (ms), and how long what it decided stays in its bar. */
const THINK_MULLIGAN_MS = 1300;
const THINK_MS = 3000;
const NOTICE_MS = 3200;
/** How many notifications are kept at most, and how long one takes to close (ms). */
const NOTICES_MAX = 4;
const NOTICE_LEAVE_MS = 320;

/**
 * While the game is being built: skip the whole start (the presentation, the decks falling, the deal and
 * the mulligans) and begin at turn 1 with both hands kept. Set it to `false` to see the start again.
 */
const SKIP_GAME_START = true;


/** The events the page replays one after the other (the rest of a command is shown as the state). */
const RUN_EVENTS = new Set([
  'breach',
  'access',
  'steal',
  'runBegins',
  'encounter',
  'break',
  'boost',
  'subroutine',
  'passIce',
  'approachServer',
  'endTheRun',
  'jackOut',
  'runEnds',
  'runUnsuccessful',
]);

/** A step of a run (a position, a break, passing an ice), how long an encounter shows before the first break, and a subroutine resolving (ms). */
const RUN_STEP_MS = 700;
const ENCOUNTER_MS = 1000;
const SUBROUTINE_MS = 1300;

/** The breach panel: how long it shows before the first card, on each card accessed, and after the last one (ms). */
const BREACH_OPEN_MS = 900;
const ACCESS_MS = 1300;
const BREACH_CLOSE_MS = 900;

/** How long the notice of points gained stays (ms). */
const POINTS_BANNER_MS = 1800;

/** The bot waits this long when a turn begins: the notice of the turn (1s) and a breath (ms). */
const TURN_PAUSE_MS = 1800;

/** How long the notice of a new turn stays (ms). */
const TURN_BANNER_MS = 1000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A game against the bot with the starter decks of System Gateway (the lobby, with the player's own
 * decks, comes later). The page owns a `LocalSession`; the board shows what the viewer sees and
 * makes the engine's legal commands clickable, and the header carries the status of the match and
 * the commands that are not about a card (see `app-game-actions`).
 */
@Component({
  selector: 'app-play-page',
  imports: [GameLogPanel, GameBoard, GameStatus, GameActions, GameTurnBanner, GamePointsBanner, HeaderSlotDirective, UiIconButton, TranslatePipe],
  templateUrl: './play-page.html',
  styleUrl: './play-page.scss',
})
export class PlayPage {
  private dialog = inject(Dialog);
  private firebase = inject(FirebaseService);
  private injector = inject(Injector);
  private commands = inject(GameCommands);
  private log = inject(GameLog);
  /** The mobile layout: the header is too small for the match's status and commands, they go in a bar over the board. */
  protected mobile = inject(ViewportService).isMobile;
  /** The game log panel is open. */
  public logOpen = signal(false);

  /** The side the person plays; the bot plays the other one. */
  public side = signal<Side>('runner');
  private session = signal(this.newSession('runner'));
  /** Where the start of the game is: presentation, play areas coming in, decks dropping, the deal, then play. */
  public stage = signal<GameStage>('presenting');
  /** Only in `play` does the game ask anything. */
  private ready = computed(() => this.stage() === 'play');
  private board = viewChild(GameBoard);
  /** An animation is playing that the game waits for (a mulligan): no commands meanwhile. */
  private busy = signal(false);
  /** The side whose bot is deciding right now, and what it has just decided (shown for a moment). */
  public thinking = signal<Side | null>(null);
  public notices = signal<GameNotice[]>([]);
  private noticeId = 0;
  public thinkingName = computed(() => {
    const side = this.thinking();
    return side ? (this.players()[side].name ?? '') : null;
  });
  /** Changes with every new game: what was waiting for the last one stops. */
  private generation = 0;
  /** The generation whose bots are being run (a new game's bots may start while an old loop is still waking up). */
  private botsRunningFor = -1;
  /** The hands fly in when they grow; off while the start is skipped, until the hands are in place. */
  public animateHand = signal(!SKIP_GAME_START);
  /** The notice of a new turn, for a second. */
  public banner = signal<{ turn: number; mine: boolean } | null>(null);
  /** Agenda points gained, shown for a moment: who, and the count before and after. */
  /** The breach being shown (see `playBreach`). */
  public breachShown = signal<BreachShown | null>(null);
  /** "Run" was pressed in the footer: the servers are to be chosen (see `GameBoard.runPicking`). */
  public runPicking = signal(false);
  /** The encounter being shown, and where the Runner is while a run is replayed (see `playRunEvent`). */
  public encounterShown = signal<EncounterShown | null>(null);
  public runMark = signal<{ serverId: string; position: number } | null>(null);
  private runServer: string | null = null;
  public pointsBanner = signal<{ mine: boolean; from: number; to: number; stolen: boolean } | null>(null);
  private pointsTimer: ReturnType<typeof setTimeout> | undefined;
  private lastBannerTurn = 0;
  /** The turn whose notice has been waited for (see `runBots`). */
  private pausedTurn = 0;
  private bannerTimer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped after every command: the session is not a signal, so this is what the views depend on. */
  private tick = signal(0);

  public view = computed(() => {
    this.tick();
    return this.session().view(this.side());
  });

  /** Who plays each side: the person at their profile, the bot at the other. */
  public players = computed<Record<Side, GamePlayer>>(() => {
    const user = this.firebase.$user();
    const me: GamePlayer = {
      kind: 'human',
      name: user?.nickname || user?.displayName || user?.email || null,
      avatarUrl: user?.customPhotoURL || user?.photoURL || null,
    };
    const bot: GamePlayer = { kind: 'bot', name: 'Bot AI', avatarUrl: null };
    return this.side() === 'corp' ? { corp: me, runner: bot } : { corp: bot, runner: me };
  });

  /** The viewer's legal commands, only when the decision is theirs. */
  public legal = computed<Command[]>(() => {
    this.tick();
    if (!this.ready() || this.busy()) return [];
    const session = this.session();
    return session.state.pending?.player === this.side() ? session.legal() : [];
  });

  constructor() {
    // a new turn is announced over the board
    effect(() => {
      const view = this.view();
      if (this.stage() !== 'play' || view.status !== 'playing') return;
      const turn = view.turn.number;
      untracked(() => {
        if (turn === this.lastBannerTurn) return;
        this.lastBannerTurn = turn;
        this.showBanner(turn, view.turn.active === view.viewer);
      });
    });
    this.begin();
  }

  private showPoints(mine: boolean, from: number, to: number, stolen = false): void {
    if (to === from) return;
    clearTimeout(this.pointsTimer);
    this.pointsBanner.set({ mine, from, to, stolen });
    this.pointsTimer = setTimeout(() => this.pointsBanner.set(null), POINTS_BANNER_MS);
  }

  private showBanner(turn: number, mine: boolean): void {
    clearTimeout(this.bannerTimer);
    this.banner.set({ turn, mine });
    this.bannerTimer = setTimeout(() => this.banner.set(null), TURN_BANNER_MS);
  }

  /** The start of a game: the presentation and the rest, or (while testing) straight to turn 1. */
  private begin(): void {
    if (!SKIP_GAME_START) {
      this.stage.set('presenting');
      this.animateHand.set(true);
      return;
    }
    // both players keep their hand, then it is turn 1
    const session = this.session();
    for (let i = 0; i < 4 && session.state.pending?.kind === 'mulligan'; i++) {
      session.submit({ type: 'mulligan', player: session.state.pending.player, keep: true });
    }
    this.tick.update((n) => n + 1);
    this.animateHand.set(false);
    this.stage.set('play');
    // once the board shows the hands: take them as they are, then let later draws fly in
    afterNextRender(
      () => {
        this.board()?.adoptHands();
        this.animateHand.set(true);
        void this.runBots();
      },
      { injector: this.injector },
    );
  }

  private newSession(side: Side): LocalSession {
    return new LocalSession({
      catalog: SYSTEM_GATEWAY_CATALOG,
      corp: STARTER_CORP,
      runner: STARTER_RUNNER,
      bots: [side === 'corp' ? 'runner' : 'corp'],
      // the bot answers when this page asks it, so each decision has its time on screen
      pacedBots: true,
    });
  }

  public async submit(command: Command): Promise<void> {
    this.runPicking.set(false);
    // a mulligan is a small show: the hand gathers and rises, the deck is shuffled, a new hand is dealt
    const board = this.board();
    if (command.type === 'mulligan' && !command.keep && board) {
      this.busy.set(true);
      await board.playMulliganOut(command.player);
      this.apply(command);
      await board.playShuffle(command.player);
      this.busy.set(false);
    } else {
      await this.applyAnimated(command);
    }
    await this.runBots();
  }

  /** The decks are dealt: from here the game asks, the bots first if the decision is theirs. */
  public async onDealt(): Promise<void> {
    this.stage.set('play');
    await this.runBots();
  }

  /**
   * While the pending decision is a bot's: it "thinks" for a moment (its bar says so), then gives its
   * command, which is shown like anyone's (a mulligan with the hand rising, the shuffle and the new
   * cards), with a note of what it decided. Stops if a new game was started meanwhile.
   */
  private async runBots(): Promise<void> {
    const generation = this.generation;
    if (this.botsRunningFor === generation) return;
    const session = this.session();
    this.botsRunningFor = generation;
    try {
      for (let guard = 0; guard < 2000; guard++) {
        const command = session.nextBotCommand();
        if (!command || generation !== this.generation) return;
        const side = command.player;
        // a new turn: its notice is on the screen first, the bot starts after it
        const turn = session.state.turn.number;
        if (command.type !== 'mulligan' && turn !== this.pausedTurn) {
          this.pausedTurn = turn;
          await sleep(TURN_PAUSE_MS);
          if (generation !== this.generation) return;
        }
        this.thinking.set(side);
        await sleep(command.type === 'mulligan' ? THINK_MULLIGAN_MS : THINK_MS);
        if (generation !== this.generation) return;
        this.thinking.set(null);

        if (command.type === 'mulligan') {
          const board = this.board();
          if (!command.keep && board) await board.playMulliganOut(side);
          this.apply(command);
          this.announce(side, {
            key: command.keep ? 'game.notice.keep' : 'game.notice.mulligan',
            args: [this.players()[side].name ?? ''],
          });
          if (!command.keep && board) await board.playShuffle(side);
        } else {
          await this.applyAnimated(command);
        }
      }
    } finally {
      if (this.botsRunningFor === generation) this.botsRunningFor = -1;
      if (generation === this.generation) this.thinking.set(null);
    }
  }

  /** What a player has done, as a notification at the top of their half: it stays a few seconds, then goes. */
  private announce(side: Side, line: Label): void {
    const generation = this.generation;
    const id = ++this.noticeId;
    this.notices.update((all) => [{ id, side, key: line.key, args: line.args, leaving: false }, ...all].slice(0, NOTICES_MAX));
    setTimeout(() => {
      if (generation !== this.generation) return;
      this.notices.update((all) => all.map((n) => (n.id === id ? { ...n, leaving: true } : n)));
      setTimeout(() => {
        if (generation === this.generation) this.notices.update((all) => all.filter((n) => n.id !== id));
      }, NOTICE_LEAVE_MS);
    }, NOTICE_MS);
  }

  /**
   * Gives the engine a command, showing what it moves: an install flies from the hand to its place (no
   * commands from the player meanwhile). Other commands are just applied (for now).
   */
  private async applyAnimated(command: Command): Promise<void> {
    const state = this.session().state;
    const first = state.nextObjectId;
    const points = agendaPoints(state, SYSTEM_GATEWAY_CATALOG, 'runner');
    this.captured = [];
    // a command about a server the row of servers is not showing: the row goes there first
    const server = this.serverOfCommand(command, state);
    if (server) this.board()?.revealServer(server);
    await this.animateCommand(command);
    await this.playBreach(this.captured, first, points);
  }

  /** The server a command is about, if any: a run, a card installed there (or advanced, rezzed, scored), a server chosen. */
  private serverOfCommand(command: Command, state: GameState): string | null {
    if (command.type === 'run') return command.server;
    if (command.type === 'choose' && typeof command.value === 'string' && /^(hq|rd|archives|remote\d+)$/.test(command.value)) return command.value;
    if (command.type === 'install' && command.server && command.server !== 'new') return command.server;
    if ('objectId' in command && command.objectId !== undefined) return serverOfZone(state.objects[command.objectId]?.zone ?? '');
    return null;
  }

  /** The events of the command being given (what `apply` got back), for `playBreach`. */
  private captured: GameEvent[] = [];
  /** The card of the last access (its place in the breach panel), for the steal or trash that follows. */
  private lastAccess: number | null = null;

  /**
   * Replays what a command did to a breach, step by step (the engine resolves a whole run in one command,
   * so the state is already the last one): the breach panel opens, each card accessed turns over in it,
   * and an agenda stolen or a card trashed leaves it for its place. Cards that are going to arrive are held
   * out of sight until their turn. Leaves the panel open while the engine waits for a decision of the breach.
   */
  private async playBreach(events: GameEvent[], first: number, points: number): Promise<void> {
    const board = this.board();
    const generation = this.generation;
    const relevant = events.some((e) => RUN_EVENTS.has(e.type) || (e.type === 'trash' && e.detail === 'accessed'));
    const after = this.session().state;
    if (!board || this.stage() !== 'play') {
      this.breachShown.set(null);
      return;
    }
    if (!relevant) {
      if (this.breachShown() && !after.breach) await this.closeBreach(generation);
      return;
    }
    this.busy.set(true);
    try {
      // the objects the breach creates elsewhere: stolen agendas, and the cards trashed after an access
      const used = new Set<number>();
      const trashTargets = events
        .filter((e) => e.type === 'trash' && e.detail === 'accessed')
        .map((e) => {
          const target = Object.values(after.objects).find(
            (o) => o.objectId >= first && !used.has(o.objectId) && o.zone === discardZone('corp') && o.cardId === e.cardId,
          );
          if (target) used.add(target.objectId);
          return target?.objectId;
        });
      const stolen = events.filter((e) => e.type === 'steal' && e.objectId !== undefined).map((e) => e.objectId as number);
      const targets = [...stolen, ...trashTargets.filter((id): id is number => id !== undefined)];
      board.holdBack(targets);

      const hiddenFromViewer = (server?: string) => this.side() === 'corp' && server === 'rd';
      let running = points;
      let trashed = 0;
      for (const e of events) {
        if (generation !== this.generation) return;
        if (await this.playRunEvent(e, after)) continue;
        if (e.type === 'breach' && e.server) {
          this.board()?.revealServer(e.server);
          this.breachShown.set({ server: e.server, cards: [] });
          await sleep(BREACH_OPEN_MS);
        } else if (e.type === 'access' && e.objectId !== undefined) {
          const server = e.server ?? this.breachShown()?.server ?? '';
          const card = { objectId: e.objectId, cardId: hiddenFromViewer(server) ? '' : (e.cardId ?? '') };
          this.breachShown.update((b) => ({ server: b?.server ?? server, cards: [...(b?.cards ?? []), card] }));
          this.lastAccess = e.objectId;
          await sleep(ACCESS_MS);
        } else if (e.type === 'steal' && e.objectId !== undefined) {
          await this.leavePanel(e.objectId);
          const gained = SYSTEM_GATEWAY_CATALOG[e.cardId ?? '']?.agendaPoints ?? 0;
          this.showPoints(this.side() === 'runner', running, running + gained, true);
          running += gained;
        } else if (e.type === 'trash' && e.detail === 'accessed') {
          const target = trashTargets[trashed++];
          if (target !== undefined) await this.leavePanel(target);
        }
      }
      for (const id of targets) board.release(id);
      await this.settleRun();
      if (!this.session().state.breach) await this.closeBreach(generation);
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * The events of a run before the breach, replayed: where the Runner is (the mark on the ice), the encounter
   * with an ice (its subroutines: broken by the Runner, then resolving one after the other), passing it, the
   * run ending. `true` if the event was one of these.
   */
  private async playRunEvent(e: GameEvent, after: GameState): Promise<boolean> {
    const server = e.server ?? this.runServer ?? '';
    const ices = zone(after, Z.ice(server));
    const at = (id?: number) => (id === undefined ? -1 : ices.indexOf(id));
    const mark = (position: number) => this.runMark.set({ serverId: server, position });
    // the run is at a server the row is not showing: the row goes there
    if (e.type === 'runBegins' || e.type === 'encounter' || e.type === 'approachServer') this.board()?.revealServer(server);
    switch (e.type) {
      case 'runBegins':
        this.runServer = e.server ?? null;
        this.runMark.set({ serverId: e.server ?? '', position: 0 });
        await sleep(RUN_STEP_MS);
        return true;
      case 'encounter': {
        if (at(e.objectId) >= 0) mark(at(e.objectId));
        const cardId = e.cardId ?? (e.objectId !== undefined ? after.objects[e.objectId]?.cardId : '') ?? '';
        const subs = getDefinition(cardId).subroutines ?? [];
        this.encounterShown.set({ ice: e.objectId ?? -1, cardId, broken: subs.map(() => false), active: null });
        await sleep(ENCOUNTER_MS);
        return true;
      }
      case 'break': {
        this.encounterShown.update((enc) => {
          if (!enc) return enc;
          const all = e.detail === 'all';
          // the subroutines broken, 0-based as the command gives them (`all` when the whole ice is)
          const which = new Set((e.detail ?? '').split(',').map((n) => Number(n)));
          return { ...enc, broken: enc.broken.map((b, i) => b || all || which.has(i)) };
        });
        await sleep(RUN_STEP_MS);
        return true;
      }
      case 'boost':
        await sleep(RUN_STEP_MS / 2);
        return true;
      case 'subroutine':
        this.encounterShown.update((enc) => (enc ? { ...enc, active: (e.amount ?? 1) - 1 } : enc));
        await sleep(SUBROUTINE_MS);
        this.encounterShown.update((enc) => (enc ? { ...enc, active: null } : enc));
        return true;
      case 'passIce':
        if (at(e.objectId) >= 0) mark(at(e.objectId));
        await sleep(RUN_STEP_MS);
        this.encounterShown.set(null);
        return true;
      case 'approachServer':
        mark(ices.length);
        await sleep(RUN_STEP_MS / 2);
        return true;
      case 'endTheRun':
      case 'jackOut':
        await sleep(RUN_STEP_MS);
        this.encounterShown.set(null);
        return true;
      case 'runEnds':
      case 'runUnsuccessful':
        this.encounterShown.set(null);
        this.runMark.set(null);
        this.runServer = null;
        return true;
      default:
        return false;
    }
  }

  /** After a replay the state is what is shown again: the encounter it waits on, if any, and no mark. */
  private async settleRun(): Promise<void> {
    const state = this.session().state;
    const enc = state.run?.encounter;
    if (enc) {
      this.encounterShown.set({ ice: enc.ice, cardId: state.objects[enc.ice]?.cardId ?? '', broken: [...enc.broken], active: null });
    } else if (this.encounterShown()) {
      await sleep(RUN_STEP_MS);
      this.encounterShown.set(null);
    }
    this.runMark.set(null);
  }

  /** The card of the last access leaves the panel and goes to its place (the new object `landedId`). */
  private async leavePanel(landedId: number): Promise<void> {
    const board = this.board();
    const access = this.lastAccess;
    this.lastAccess = null;
    const plan = board && access !== null ? board.prepareFlip(access, 'data-seen') : null;
    if (!board || !plan) {
      board?.release(landedId);
      return;
    }
    this.breachShown.update((b) => (b ? { ...b, cards: b.cards.filter((c) => c.objectId !== access) } : b));
    await board.playInstall(plan, landedId, 'fade');
  }

  private async closeBreach(generation: number): Promise<void> {
    await sleep(BREACH_CLOSE_MS);
    if (generation === this.generation) this.breachShown.set(null);
  }

  private async animateCommand(command: Command): Promise<void> {
    const board = this.board();
    // a score: the agenda turns over where it was (a hidden one is rezzed), goes to the score area, and the
    // points gained are announced
    if (command.type === 'score' && board && this.stage() === 'play') {
      const flip = board.prepareFlip(command.objectId);
      const state = this.session().state;
      const before = agendaPoints(state, SYSTEM_GATEWAY_CATALOG, 'corp');
      const first = state.nextObjectId;
      this.busy.set(true);
      try {
        this.apply(command);
        const next = this.session().state;
        const landed = Object.values(next.objects).find((o) => o.objectId >= first && o.zone === scoreZone('corp'));
        if (flip && landed) await board.playScore(flip, landed.objectId);
        else flip?.clone.remove();
        this.showPoints(this.side() === 'corp', before, agendaPoints(next, SYSTEM_GATEWAY_CATALOG, 'corp'));
      } finally {
        this.busy.set(false);
      }
      return;
    }
    // a rez: the card turns (it narrows away and widens back with its new face)
    if (command.type === 'rez' && board && this.stage() === 'play') {
      const flip = board.prepareFlip(command.objectId);
      if (flip) {
        this.busy.set(true);
        try {
          this.apply(command);
          await board.playFlip(flip);
        } finally {
          this.busy.set(false);
        }
        return;
      }
    }
    // a card leaving the hand: installed, played or discarded (to Archives / the heap)
    const leavesHand = command.type === 'install' || command.type === 'play' || command.type === 'discard';
    const plan = leavesHand && board && this.stage() === 'play' ? board.prepareInstall(command.objectId, command.player) : null;
    if (!plan || !board) {
      this.apply(command);
      return;
    }
    this.busy.set(true);
    try {
      // a card that changes zone is a new object with a new id: the installed one is the new object that
      // is installed now, of the same player
      const first = this.session().state.nextObjectId;
      this.apply(command);
      const destination = (zone: string) =>
        command.type === 'install' ? isInstalledZone(zone) : zone === discardZone(command.player);
      const landed = Object.values(this.session().state.objects).find(
        (o) => o.objectId >= first && o.owner === command.player && destination(o.zone),
      );
      if (landed) await board.playInstall(plan, landed.objectId, landed.zone === Z.rig ? 'slide' : 'fade');
      else plan.clone.remove();
    } finally {
      this.busy.set(false);
    }
  }

  /** What the events of a command say: into the log, and as notifications at the half of whoever did it. */
  private record(before: GameState, after: GameState, events: GameEvent[]): void {
    const lines = describeEvents(events, {
      viewer: this.side(),
      turn: before.turn.number,
      objects: { ...before.objects, ...after.objects },
      dealing: before.status === 'mulligan' || after.status === 'mulligan',
    });
    this.log.add(lines);
    for (const line of lines) {
      if (line.toast && line.side) this.announce(line.side, { key: 'game.log.other', args: [this.log.text(line.key, line.args), ''] });
    }
  }

  private apply(command: Command): void {
    const before = this.session().state;
    const result = this.session().submit(command);
    if (!result.ok) console.error('[game]', result.error);
    else {
      this.captured.push(...result.events);
      this.record(before, result.state, result.events);
    }
    this.tick.update((n) => n + 1);
  }

  /** A new game on the chosen side; asks first if the current one is still going. `false`: not started. */
  public async restart(side: Side = this.side()): Promise<boolean> {
    if (this.session().state.status !== 'ended') {
      const ref = this.dialog.open<DialogResult>(ConfirmDialog, {
        ...DIALOGS_CONFIG,
        ...LOCKED_DIALOG,
        data: {
          title: 'game.newGameTitle',
          message: 'game.newGameMessage',
          confirmLabel: 'game.newGameConfirm',
        },
      });
      const result = await firstValueFrom(ref.closed);
      if (result?.status !== 'confirmed') return false;
    }
    this.side.set(side);
    this.session.set(this.newSession(side));
    this.generation++;
    this.thinking.set(null);
    this.notices.set([]);
    this.busy.set(false);
    this.lastBannerTurn = 0;
    this.pausedTurn = 0;
    this.banner.set(null);
    this.breachShown.set(null);
    this.encounterShown.set(null);
    this.runMark.set(null);
    this.runServer = null;
    this.log.add([{ side: null, key: 'game.log.newGame', args: [], turn: 0, toast: false }]);
    this.begin();
    return true;
  }

  /** The select of the side: if the new game is not started, it goes back to the side being played. */
  public async changeSide(select: HTMLSelectElement): Promise<void> {
    if (!(await this.restart(select.value as Side))) select.value = this.side();
  }
}
