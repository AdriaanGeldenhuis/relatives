import '@fontsource-variable/cinzel';
import '@fontsource-variable/outfit';
import './ui/style.css';
import { mountBoard } from './board';
import type { BoardView } from './board';
import { BoardEngine } from './core/BoardEngine';
import { adjacent } from './core/rules';
import type { BoardEvent, BoardSnapshot, Direction, GameAction, LevelDefinition, Position } from './core/types';
import { finaleLanding } from './board/feel';
import { campaignLevels, dailyForDate, expeditions, FOREST_FINALE, getCampaignLevel, getWorld, landmarks, utcDateString } from './levels';
import type { WorldId } from './levels';
import { TRAIL_MILESTONES } from './levels/trail';
import { applyReadyUpdate, registerOfflineSupport } from './platform/pwa';
import {
  ACHIEVEMENTS, BOOSTER_IDS, BOOSTERS, createMemoryPlayerStore, DAILY_REWARD_GOLD, EXTRA_MOVES_PRICE,
  openPlayerStore, ProfileConflictError, UnsupportedSaveVersionError,
} from './storage';
import type { BoosterId, GameRun, PlayerCommand, PlayerProfile, PlayerStore, Settings } from './storage';
import { GameAudio } from './ui/audio';
import { bestHint, tutorialHint } from './ui/hints';
import type { BoardHint } from './ui/hints';
import { icon } from './ui/icons';
import { showBoardPreview } from './ui/preview';
import { levelLabel, levelRating, mastered, matchSavedRun, newRun, recordAction, savedChallenge } from './ui/runs';
import type { ActiveGame, Challenge } from './ui/runs';
import {
  achievementsPage, arcadeLink, artUrl, boardControls, boardScore, boardStats, button, chrome, comboMeter, dailyPage, defeatSummary, dialogMarkup,
  escape, expeditionPage, finaleSkip, format, gameLayout, howToPlayMarkup, inventoryPage, lumiMessage, modalText, nextSpecialTip, objectives,
  profilePage, realmMeter, settingsPage, shownMoves, specialTipMarkup, startGoals, tipsTaughtBy, victorySummary, wallet,
} from './ui/screens';
import type { FinaleResult, Screen, TipKind } from './ui/screens';
import { mountTrailPreviews, trailPage } from './ui/trail';
import { landmarkScene, mapPage, restorationPage } from './ui/worlds';
import type { ForestAnchors, ForestLandmarkId, ForestView } from './world/forest';
import { worldArtwork, worldSlots } from './world/presentation';

type DialogKind = 'level' | 'pause' | 'realm' | 'victory' | 'defeat' | 'landmark' | 'leave' | 'reward' | 'replace' | 'help';
type Targeting = { booster: BoosterId; from?: Position };

const APP = document.querySelector<HTMLDivElement>('#app')!;
const firstLevel = campaignLevels[0]!;
const pages = new Set<Screen>(['home', 'map', 'levels', 'daily', 'expeditions', 'trail', 'inventory', 'restoration', 'achievements', 'settings', 'profile']);
const directions = ['down', 'up', 'left', 'right'] as const;
const gestureOptions = { passive: true } as const;
const SEEN_TIPS_KEY = 'mirthmora.seenSpecialTips';
const TIP_MS = 5000;
/** The combo meter stays this long after its move ends, then fades out over COMBO_FADE_MS (style.css .combo-meter--out). */
const COMBO_HOLD_MS = 1000;
const COMBO_FADE_MS = 260;
/** A level start's drop-in never holds the board longer than this, even if the board never reports that the gems landed. */
const DROP_IN_LIMIT_MS = 4000;
/** A retry this soon after the last drop-in starts without one. */
const DROP_IN_REPEAT_MS = 1000;
/** Where the level intro card's fade starts in its animation (style.css @keyframes level-intro, level-intro-fade). */
const INTRO_FADE_AT = 0.78;

/** Sorted-key JSON, so two objective definitions compare equal whatever order their keys were written in. */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : item);

/**
 * A run on the level as it is authored now. A run saved by an older build keeps its own board, moves and goals, so a
 * lesson written for today's board (and its highlighted move) would teach the wrong thing there.
 */
function authoredRun(level: LevelDefinition, snapshot: BoardSnapshot): boolean {
  if (snapshot.continuations || snapshot.movesRemaining + snapshot.turn !== level.moves) return false;
  if (canonical(snapshot.objectives.map(item => item.definition)) !== canonical(level.objectives)) return false;
  if (snapshot.turn > 0) return true;
  return (level.tutorial?.highlight ?? []).every(({ row, col }) => {
    const start = level.startingBoard?.[row]?.[col];
    const tile = snapshot.board[row]?.[col];
    if (!start) return true;
    if (typeof start === 'string') return tile?.kind === 'gem' && tile.color === start && !tile.special;
    if ('objectId' in start) return tile?.kind === 'object' && tile.objectId === start.objectId;
    return tile?.kind === 'gem' && tile.color === start.color && tile.special === start.special;
  });
}
type FinaleEvent = Extract<BoardEvent, { type: 'finale' }>;

/** The finale's share of a move: the score its events added after the finale event, and the moves the player had left. */
function finaleResult(events: readonly BoardEvent[]): FinaleResult | undefined {
  const index = events.findIndex(event => event.type === 'finale');
  const finale = events[index];
  if (finale?.type !== 'finale') return undefined;
  const bonus = events.slice(index + 1).reduce((sum, event) => sum + ('progress' in event ? event.progress?.points ?? 0 : 0), 0);
  return { bonus, movesLeft: finale.movesLeft };
}

/** Which first-time special tips this device has shown. Kept in localStorage, outside the save, with a memory fallback. */
class SeenTips {
  private readonly seen = new Set<string>();

  constructor() {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(SEEN_TIPS_KEY) ?? '[]');
      if (Array.isArray(stored)) for (const kind of stored) if (typeof kind === 'string') this.seen.add(kind);
    } catch { /* Storage is blocked or the value is damaged: remember tips for this visit only. */ }
  }

  has(kind: TipKind): boolean { return this.seen.has(kind); }

  add(kind: TipKind): void {
    if (this.seen.has(kind)) return;
    this.seen.add(kind);
    try { localStorage.setItem(SEEN_TIPS_KEY, JSON.stringify([...this.seen])); } catch { /* Memory only. */ }
  }
}

class GameApp {
  private screen: Screen = 'home';
  private settingsReturn: Screen = 'home';
  private inventoryReturn: Screen = 'home';
  private profile: PlayerProfile;
  private board?: BoardView;
  private forest?: ForestView;
  private viewRevision = 0;
  private active?: ActiveGame;
  private pending?: Challenge;
  private landmarkId = '';
  private afterLeave: Screen = 'home';
  private modalKind?: DialogKind;
  private targeting?: Targeting;
  private mapWorld: WorldId;
  private tutorialSkipped = false;
  private noteTimer?: ReturnType<typeof setTimeout>;
  /** Set when a level starts or a saved run resumes, so other returns to the board skip the intro banner. */
  private introPending = false;
  private busy = false;
  private updateReady = false;
  private readonly audio = new GameAudio();
  private readonly seenTips = new SeenTips();
  private tipTimer?: ReturnType<typeof setTimeout>;
  /** Tile ids of the specials the current move created, so Lumi names a fresh special before an older one. */
  private freshSpecials: number[] = [];
  /** When the combo meter leaves the board (performance.now() ms); a first-time tip waits for it. */
  private cascadeUntil = 0;
  private comboTimer?: ReturnType<typeof setTimeout>;
  /** The HUD's moves countdown while a finale launches its Arrows, and the turn display it counts on. */
  private finaleTimers: ReturnType<typeof setTimeout>[] = [];
  private finaleDisplay?: BoardSnapshot;
  /** The last winning move's finale, for its victory summary. */
  private finale?: FinaleResult;
  /** Set when a level starts on a new board, so its gems drop in once the board is ready. */
  private dropPending = false;
  /** True while the gems drop in: the board stays locked and the controls wait. */
  private dropping = false;
  /** The running drop-in, so Pause can end it and then pause. */
  private dropDone?: Promise<void>;
  private lastDropIn = Number.NEGATIVE_INFINITY;

  constructor(private readonly store: PlayerStore, profile: PlayerProfile) {
    this.profile = profile;
    this.mapWorld = getCampaignLevel(Math.min(profile.unlockedLevel, campaignLevels.length))?.worldId ?? 'enchanted-forest';
    APP.addEventListener('click', event => {
      const trigger = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-action]') : null;
      if (!trigger || trigger.matches(':disabled')) return;
      event.preventDefault();
      this.audio.unlock();
      this.audio.play('tap');
      void this.handle(trigger.dataset.action!, trigger.dataset.value).catch(error => this.report(error));
    });
    APP.addEventListener('change', event => { void this.changeSetting(event).catch(error => this.report(error)); });
    document.addEventListener('visibilitychange', () => this.audio.onVisibility(document.hidden));
    document.addEventListener('pointerdown', () => this.audio.unlock(), gestureOptions);
    document.addEventListener('keydown', () => this.audio.unlock(), gestureOptions);
    this.applySettings();
    this.render('home');
    void registerOfflineSupport({
      canUpdate: () => this.screen !== 'game' && !this.busy,
      onUpdateReady: () => {
        this.updateReady = true;
        this.addUpdateButton();
      },
      onError: error => {
        console.error('MIRTHMORA offline setup', error);
        this.toast('Offline installation could not finish. The game is still available in this tab.');
      },
    });
  }

  toast(message: string): void {
    const container = APP.querySelector('#toast-stack');
    if (!container) return;
    const notice = document.createElement('div');
    notice.className = 'toast';
    notice.textContent = message;
    container.append(notice);
    setTimeout(() => notice.remove(), 4200);
  }

  private report(error: unknown): void {
    console.error('MIRTHMORA', error);
    this.toast(error instanceof Error ? error.message : 'That action could not be completed.');
  }

  private async commit(command: PlayerCommand): Promise<void> {
    try {
      this.profile = await this.store.update(this.profile.revision, command);
    } catch (error) {
      if (error instanceof ProfileConflictError) {
        this.profile = (await this.store.read()).profile;
        this.updateWallet();
      }
      throw error;
    }
    this.applySettings();
    this.updateWallet();
  }

  private applySettings(): void {
    APP.dataset.motion = this.profile.settings.reducedMotion ? 'reduced' : 'full';
    this.audio.configure(this.profile.settings);
  }

  private updateWallet(): void {
    const current = APP.querySelector('.wallet');
    if (current) current.outerHTML = wallet(this.profile);
  }

  private addUpdateButton(): void {
    const bar = APP.querySelector('.top-actions');
    if (!this.updateReady || !bar || this.screen === 'game' || bar.querySelector('[data-action="update"]')) return;
    bar.insertAdjacentHTML('afterbegin', button('update', 'Update', { graphic: 'spark' }));
  }

  private render(screen: Screen): void {
    this.viewRevision++;
    clearTimeout(this.noteTimer);
    clearTimeout(this.tipTimer);
    clearTimeout(this.comboTimer);
    this.stopFinaleCountdown();
    this.dropping = false;
    this.board?.destroy();
    this.board = undefined;
    this.forest?.dispose();
    this.forest = undefined;
    this.targeting = undefined;
    this.modalKind = undefined;
    this.screen = screen;
    if (screen === 'home') this.active = undefined;
    APP.innerHTML = chrome(this.profile, screen);
    const worldId = screen === 'game' ? this.active?.challenge.level.worldId
      : screen === 'home' ? this.favoriteChallenge().level.worldId
      : screen === 'map' || screen === 'levels' || screen === 'restoration' ? this.mapWorld : undefined;
    APP.dataset.world = worldId ?? 'enchanted-forest';
    const dialog = this.dialog();
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      void this.dismiss().catch(error => this.report(error));
    });
    const main = APP.querySelector<HTMLElement>('#screen-content')!;
    if (screen === 'home') this.renderHome(main);
    else if (screen === 'game') this.renderGame(main);
    else if (screen === 'map' || screen === 'levels') {
      main.innerHTML = mapPage(this.profile, screen === 'map', this.mapWorld);
      if (screen === 'map') this.mountWorld();
    } else if (screen === 'daily') main.innerHTML = dailyPage(this.profile);
    else if (screen === 'expeditions') main.innerHTML = expeditionPage(this.profile);
    else if (screen === 'trail') {
      main.innerHTML = trailPage(this.profile);
      mountTrailPreviews(main, this.profile);
    } else if (screen === 'inventory') {
      main.innerHTML = inventoryPage(this.profile);
      if (this.inventoryReturn === 'game') main.querySelector('.page-head')?.insertAdjacentHTML('beforeend', button('inventory-back', 'Return to board', { graphic: 'back' }));
    } else if (screen === 'restoration') main.innerHTML = restorationPage(this.profile, this.mapWorld);
    else if (screen === 'achievements') main.innerHTML = achievementsPage(this.profile);
    else if (screen === 'profile') main.innerHTML = profilePage(this.profile);
    else if (screen === 'settings') {
      main.innerHTML = settingsPage(this.profile);
      const actions = main.querySelector('.story-actions');
      actions?.insertAdjacentHTML('beforeend', button('nav', 'Restore the Worlds', { value: 'restoration', graphic: 'leaf' }) + button('nav', 'Achievements', { value: 'achievements', graphic: 'trophy' }) + button('inventory', 'Booster inventory', { graphic: 'chest' }));
      if (import.meta.env.DEV) actions?.insertAdjacentHTML('beforeend', button('editor', 'Level editor', { graphic: 'gear' }));
    } else if (screen === 'editor' && import.meta.env.DEV) {
      const revision = this.viewRevision;
      void import('./ui/editor').then(({ mountEditor }) => {
        if (revision === this.viewRevision) mountEditor(main, level => { void this.start({ mode: 'test', level }).catch(error => this.report(error)); });
      }).catch(error => this.report(error));
    }
    this.addUpdateButton();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  private favoriteChallenge(): Challenge & { mode: 'campaign' } {
    const saved = this.profile.runs.campaign;
    const challenge = saved ? savedChallenge(saved) : undefined;
    if (challenge?.mode === 'campaign') return challenge;
    return { mode: 'campaign', level: getCampaignLevel(Math.min(this.profile.unlockedLevel, campaignLevels.length)) ?? firstLevel };
  }

  private renderHome(main: HTMLElement): void {
    const challenge = this.favoriteChallenge();
    const saved = matchSavedRun(challenge, this.profile);
    const engine = new BoardEngine(challenge.level, saved?.snapshot);
    const snapshot = engine.getSnapshot();
    main.innerHTML = gameLayout(this.profile, snapshot, challenge.level, levelLabel(challenge), true, undefined, undefined, {
      worldName: getWorld(challenge.level.worldId)?.name,
      nextAdventure: `Level ${challenge.level.number} · ${challenge.level.name}`,
    });
    const host = main.querySelector<HTMLElement>('#board-host');
    if (host) showBoardPreview(host, snapshot, challenge.level);
    const hero = main.querySelector<HTMLElement>('#lumi-scene');
    if (hero) this.mountHero(hero, challenge.level.worldId);
  }

  private renderGame(main: HTMLElement): void {
    const active = this.active;
    if (!active) { this.render('home'); return; }
    const { challenge, engine } = active;
    const snapshot = engine.getSnapshot();
    const tutorial = this.tutorialMessage(snapshot);
    const intro = this.introPending && snapshot.phase === 'WAITING_FOR_INPUT';
    const drop = intro && this.dropPending;
    this.introPending = false;
    this.dropPending = false;
    main.innerHTML = gameLayout(this.profile, snapshot, challenge.level, levelLabel(challenge), false, undefined, tutorial, {
      worldName: challenge.mode === 'trail' ? 'Endless Trail' : challenge.mode === 'daily' ? 'Daily Challenge'
        : challenge.mode === 'expedition' ? 'Expedition' : getWorld(challenge.level.worldId)?.name,
      requireRight: this.needsFirstShift(snapshot), tutorialCanSkip: Boolean(tutorial) && !this.needsFirstShift(snapshot),
      allowBoosters: challenge.mode !== 'trail', intro,
    });
    // The intro banner waits for the board's first frame (ui/style.css), so it never plays over an empty board, then leaves.
    const banner = intro ? main.querySelector('.level-intro') : null;
    banner?.addEventListener('animationend', event => { if (event.target === banner) banner.remove(); });
    if (banner) {
      // The card never sits over play: the first touch or key on the board sends it straight into its fade.
      const leave = () => {
        for (const animation of banner.getAnimations()) {
          const fade = Number(animation.effect?.getComputedTiming().duration ?? 0) * INTRO_FADE_AT;
          if (Number(animation.currentTime ?? 0) < fade) animation.currentTime = fade;
        }
      };
      const host = main.querySelector('#board-host');
      host?.addEventListener('pointerdown', leave, { once: true });
      host?.addEventListener('keydown', leave, { once: true });
    }
    this.mountGameBoard(challenge, snapshot, intro, drop);
    if (snapshot.phase === 'PAUSED') this.showPause();
    else if (snapshot.phase === 'DEFEAT') this.showDefeat();
  }

  private mountGameBoard(challenge: Challenge, snapshot: BoardSnapshot, intro = false, drop = false): void {
    const host = APP.querySelector<HTMLElement>('#board-host');
    if (!host) return;
    this.board = mountBoard(host, {
      snapshot, mask: challenge.level.mask, exits: challenge.level.exits, worldId: challenge.level.worldId,
      quality: this.profile.settings.quality, reducedMotion: this.profile.settings.reducedMotion,
      reducedFlashing: this.profile.settings.reducedFlashing,
      onSwap: (from, to) => this.action({ type: 'swap', from, to }),
      onCell: position => this.chooseTarget(position),
      onError: error => this.report(error),
      onReady: () => {
        const current = this.active?.engine.getSnapshot() ?? snapshot;
        // The intro card and the goals in it start with the board's first frame (style.css), so they are announced now.
        if (intro) this.announceGoals(current);
        if (drop) this.dropDone = this.dropIn(challenge.level).catch(error => this.report(error));
        else this.boardSettled(current);
      },
    });
  }

  /** The board is ready for play: direction arrows, Lumi's lesson preview and any first-time tip. */
  private boardSettled(snapshot: BoardSnapshot): void {
    this.updateDirection(snapshot);
    this.previewTutorial(snapshot);
    this.offerSpecialTip(snapshot);
  }

  /** Screen readers hear the level's goals in plain words as its intro card shows them. */
  private announceGoals(snapshot: BoardSnapshot): void {
    const region = APP.querySelector('[data-goal-announce]');
    const goals = startGoals(snapshot.objectives);
    if (region && goals.length) region.textContent = `Goals: ${goals.map(goal => goal.text).join('. ')}.`;
  }

  /**
   * A new board's gems drop in while the level intro shows. The board stays locked, and the controls wait, until they
   * have landed. A retry within a second of the last drop-in starts at once.
   */
  private async dropIn(level: LevelDefinition): Promise<void> {
    const board = this.board;
    const revision = this.viewRevision;
    const now = performance.now();
    if (board && now - this.lastDropIn >= DROP_IN_REPEAT_MS) {
      this.lastDropIn = now;
      this.dropping = true;
      board.setLocked(true);
      // Gems fall in from the side gravity comes from; the soft landing sound follows the same lanes (board/feel.ts).
      const gravity = level.normalGravity ?? 'down';
      const vertical = gravity === 'down' || gravity === 'up';
      const sound = () => this.audio.levelStart(vertical ? level.cols : level.rows, vertical ? level.rows : level.cols);
      let limit: ReturnType<typeof setTimeout> | undefined;
      try {
        const landed = await Promise.race([board.dropIn(gravity, sound).then(() => true), new Promise<false>(resolve => { limit = setTimeout(resolve, DROP_IN_LIMIT_MS, false); })]);
        // A drop that never reports landing is ended, so the board itself plays again, not only the controls.
        if (!landed) board.skipPlayback();
      } catch (error) {
        console.error('MIRTHMORA drop-in', error);
      } finally {
        clearTimeout(limit);
      }
      if (revision !== this.viewRevision) return;
      this.dropping = false;
      board.setLocked(false);
    }
    const current = this.active?.engine.getSnapshot();
    if (current) this.boardSettled(current);
  }

  private needsFirstShift(snapshot: BoardSnapshot): boolean {
    const challenge = this.active?.challenge;
    return snapshot.turn === 0 && snapshot.queuedShift !== 'right' && challenge?.mode === 'campaign' && challenge.level.number === 3;
  }

  private tutorialMessage(snapshot: BoardSnapshot): string | undefined {
    const level = this.active?.challenge.level;
    // A won level has nothing left to teach: Lumi's tip leaves as the finale starts.
    if (!level || snapshot.phase === 'VICTORY') return;
    if (this.needsFirstShift(snapshot)) return 'Tap Right to aim the creature toward its lantern.';
    if (this.tutorialSkipped || snapshot.turn > 1 || !authoredRun(level, snapshot)) return;
    if (snapshot.turn === 0 && level.id === 'forest-03') return 'Match the highlighted gems. The creature will slide right toward its lantern.';
    if (snapshot.turn === 0) return level.tutorial?.text;
    if (snapshot.turn === 1 && level.id === 'forest-01') {
      // The lesson move also makes an Arrow: Lumi names it here, since her lesson has the floor over the first-time tip.
      const arrow = snapshot.board.some(line => line.some(tile => tile?.kind === 'gem' && tile.special?.startsWith('lightning')));
      return arrow ? 'Those Ruby Hearts counted, and you made an Arrow! Swipe it to fire it and break its whole row.'
        : 'Those Ruby Hearts counted toward your goal. Keep collecting hearts!';
    }
  }

  private updateTutorial(snapshot: BoardSnapshot, skipped = false): void {
    const guide = APP.querySelector<HTMLElement>('[data-lumi-guide]');
    const message = this.tutorialMessage(snapshot);
    const requireRight = this.needsFirstShift(snapshot);
    const dock = guide?.parentElement;
    // Lumi's dock keeps the room her bubble took (see .board-dock[data-lumi-room]) unless the player skipped her.
    if (dock && skipped) {
      delete dock.dataset.lumiRoom;
      dock.style.removeProperty('--lumi-room');
    } else if (dock && guide.childElementCount) {
      const room = Math.max(guide.getBoundingClientRect().height, Number.parseFloat(dock.style.getPropertyValue('--lumi-room')) || 0);
      dock.style.setProperty('--lumi-room', `${room}px`);
      dock.dataset.lumiRoom = '';
    }
    if (guide) guide.innerHTML = message ? lumiMessage(message, this.profile.selectedCosmetic, {
      requireRight, tutorialCanSkip: !requireRight,
    }) : '';
  }

  /** The lesson's own move while Lumi teaches it (turn 0, not skipped), so Hint never contradicts the lesson. */
  private lessonHint(snapshot: BoardSnapshot): BoardHint | undefined {
    const level = this.active?.challenge.level;
    if (!level || this.tutorialSkipped || snapshot.turn > 0 || this.needsFirstShift(snapshot) || !authoredRun(level, snapshot)) return;
    const [from, to] = level.tutorial?.highlight ?? [];
    if (!from || !to) return;
    const hint = tutorialHint(level, snapshot, { from, to });
    return hint && level.id === 'forest-01' ? { ...hint, matches: hint.matches.filter(at => at.row === to.row) } : hint;
  }

  private previewTutorial(snapshot: BoardSnapshot): void {
    const hint = this.lessonHint(snapshot);
    if (hint) this.board?.previewHint(hint.from, hint.to, hint.matches);
  }

  private updateDirection(snapshot: BoardSnapshot): void {
    const level = this.active?.challenge.level;
    if (!level) return;
    const exits = level.exits ?? [];
    const origin = snapshot.board.flatMap((row, index) => row.flatMap((tile, col) => tile?.kind === 'object' ? [{ row: index, col }] : []))[0];
    this.board?.setDirectionPreview(snapshot.queuedShift ?? level.normalGravity ?? (exits.length ? 'down' : null));
    this.board?.setDeliveryPreview(origin ?? null, exits);
  }

  private boardNote(text: string, hold = false): void {
    clearTimeout(this.noteTimer);
    const note = APP.querySelector('[data-input-note]');
    if (!note) return;
    note.textContent = text;
    if (text && !hold) this.noteTimer = setTimeout(() => { note.textContent = ''; }, 2800);
  }

  /** The first time a kind of special sits on the board, Lumi names it in a bubble over the board. Never during a level lesson. */
  private offerSpecialTip(snapshot: BoardSnapshot): void {
    const layer = APP.querySelector<HTMLElement>('[data-special-tip]');
    if (!layer || layer.childElementCount || !this.active || this.screen !== 'game' || this.modalKind || snapshot.phase !== 'WAITING_FOR_INPUT') return;
    const lesson = this.tutorialMessage(snapshot);
    if (lesson) {
      // Lumi's own lesson has the floor. The specials it teaches count as seen; the others wait until it is over.
      for (const kind of tipsTaughtBy(lesson)) this.seenTips.add(kind);
      return;
    }
    const intro = APP.querySelector('.level-intro');
    if (intro) {
      intro.addEventListener('animationend', event => {
        if (event.target === intro && this.active) this.offerSpecialTip(this.active.engine.getSnapshot());
      });
      return;
    }
    const tip = nextSpecialTip(snapshot.board, this.freshSpecials, kind => !this.seenTips.has(kind));
    if (!tip) return;
    // A creation label ("ARROW!") or a cascade banner still over the board has the moment; Lumi speaks once both have gone.
    const label = Math.max(this.board?.labelTime() ?? 0, Math.ceil(this.cascadeUntil - performance.now()));
    if (label > 0) {
      clearTimeout(this.tipTimer);
      this.tipTimer = setTimeout(() => {
        if (this.active && !this.busy) this.offerSpecialTip(this.active.engine.getSnapshot());
      }, label + 50);
      return;
    }
    this.seenTips.add(tip.kind);
    layer.innerHTML = specialTipMarkup(tip.kind, this.profile.selectedCosmetic);
    this.placeSpecialTip(layer, tip.cells);
    clearTimeout(this.tipTimer);
    this.tipTimer = setTimeout(() => this.hideSpecialTip(), TIP_MS);
  }

  /** Rings the special's cells and hangs the bubble above or below them, whichever side has more board. */
  private placeSpecialTip(layer: HTMLElement, cells: readonly Position[]): void {
    const tip = layer.querySelector<HTMLElement>('.special-tip');
    const ring = layer.querySelector<HTMLElement>('.special-tip__ring');
    const bubble = layer.querySelector<HTMLElement>('.special-tip__bubble');
    const frame = layer.getBoundingClientRect();
    const boxes = cells.flatMap(at => {
      const cell = APP.querySelector(`#board-host button[data-row="${at.row}"][data-col="${at.col}"]`);
      return cell ? [cell.getBoundingClientRect()] : [];
    });
    if (!tip || !ring || !bubble || !boxes.length || !frame.width || !frame.height) return;
    const left = Math.min(...boxes.map(box => box.left)) - frame.left;
    const top = Math.min(...boxes.map(box => box.top)) - frame.top;
    const right = Math.max(...boxes.map(box => box.right)) - frame.left;
    const bottom = Math.max(...boxes.map(box => box.bottom)) - frame.top;
    const percent = (value: number, size: number) => `${(value / size * 100).toFixed(2)}%`;
    Object.assign(ring.style, {
      left: percent(left, frame.width), top: percent(top, frame.height),
      width: percent(right - left, frame.width), height: percent(bottom - top, frame.height),
    });
    const below = (top + bottom) / 2 < frame.height / 2;
    tip.dataset.place = below ? 'below' : 'above';
    if (below) bubble.style.top = `${bottom + 10}px`;
    else bubble.style.bottom = `${frame.height - top + 10}px`;
    const width = bubble.offsetWidth;
    const center = (left + right) / 2;
    const x = Math.max(6, Math.min(frame.width - width - 6, center - width / 2));
    bubble.style.left = `${x}px`;
    bubble.style.setProperty('--tip-x', `${Math.max(16, Math.min(width - 16, center - x))}px`);
  }

  private hideSpecialTip(): void {
    clearTimeout(this.tipTimer);
    const layer = APP.querySelector('[data-special-tip]');
    if (layer?.childElementCount) layer.replaceChildren();
  }

  private showHint(): void {
    if (this.targeting || !this.active) return;
    const { engine, challenge } = this.active;
    if (this.needsFirstShift(engine.getSnapshot())) {
      this.boardNote('Tap Right first to aim the creature toward its lantern.');
      return;
    }
    const hint = this.lessonHint(engine.getSnapshot()) ?? bestHint(engine, challenge.level);
    if (!hint) return;
    this.board?.previewHint(hint.from, hint.to, hint.matches);
    // While Lumi talks the hint takes her bubble's place, so it times out and hands the bubble back.
    this.boardNote(hint.message, !APP.querySelector('[data-lumi-guide] .lumi-tip'));
  }

  private mountHero(host: HTMLElement, worldId: WorldId): void {
    const revision = this.viewRevision;
    if (this.profile.settings.quality === 'low') return;
    void import('./world/forest').then(({ mountForestWorld }) => {
      if (revision !== this.viewRevision || !host.isConnected) return;
      this.forest = mountForestWorld(host, {
        mode: 'hero', worldId, restored: 0, cosmetic: this.profile.selectedCosmetic, transparentBackdrop: true,
        reducedMotion: this.profile.settings.reducedMotion, quality: this.profile.settings.quality,
        fallbackImage: artUrl('lumi.webp'),
      });
    }).catch(error => console.error('MIRTHMORA companion preview', error));
  }

  private mountWorld(): void {
    const host = APP.querySelector<HTMLElement>('#forest-scene');
    const map = host?.parentElement;
    if (!host || !map) return;
    const revision = this.viewRevision;
    void import('./world/forest').then(({ mountForestWorld }) => {
      if (revision !== this.viewRevision || !host.isConnected) return;
      this.forest = mountForestWorld(host, {
        mode: 'map', worldId: this.mapWorld, restored: this.restoredLandmarks(), reducedMotion: this.profile.settings.reducedMotion,
        quality: this.profile.settings.quality, cosmetic: this.profile.selectedCosmetic, fallbackImage: worldArtwork(this.mapWorld),
        onAnchorsChange: anchors => this.positionLandmarks(map, anchors),
      });
    }).catch(error => this.report(error));
  }

  private restoredLandmarks(): ForestLandmarkId[] {
    const slots = worldSlots(this.mapWorld);
    return this.profile.restored.flatMap(id => slots[id] ? [slots[id]] : []);
  }

  private positionLandmarks(map: HTMLElement, anchors: ForestAnchors): void {
    const slots = worldSlots(this.mapWorld);
    for (const site of landmarks.filter(site => site.worldId === this.mapWorld)) {
      const slot = slots[site.id];
      const anchor = slot && anchors[slot];
      const marker = map.querySelector<HTMLElement>(`button[data-value="${site.id}"]`);
      if (!anchor || !marker) continue;
      marker.style.setProperty('--x', `${Math.max(18, Math.min(82, anchor.x * 100))}%`);
      marker.style.setProperty('--y', `${Math.max(13, Math.min(78, anchor.y * 100))}%`);
    }
  }

  private dialog(): HTMLDialogElement {
    return APP.querySelector<HTMLDialogElement>('#game-dialog')!;
  }

  private openDialog(kind: DialogKind, markup: string): void {
    const dialog = this.dialog();
    this.modalKind = kind;
    dialog.innerHTML = markup;
    if (!dialog.open) dialog.showModal();
  }

  private closeDialog(): void {
    this.modalKind = undefined;
    this.dialog().close();
  }

  private async dismiss(): Promise<void> {
    if (this.busy) return;
    if (this.modalKind === 'pause') await this.action({ type: 'resume' });
    else if (this.modalKind === 'defeat' || this.modalKind === 'victory') this.leaveResult();
    else this.closeDialog();
  }

  private showChallenge(challenge: Challenge): void {
    challenge = this.resumeFor(challenge);
    this.pending = challenge;
    const { level } = challenge;
    const saved = challenge.mode === 'expedition' ? this.profile.runs.expedition?.routeId === challenge.route.id : Boolean(matchSavedRun(challenge, this.profile));
    const label = challenge.mode === 'campaign' ? `Level ${levelLabel(challenge)}`
      : challenge.mode === 'expedition' ? `Expedition · Tier ${challenge.route.tier}`
      : challenge.mode === 'daily' ? challenge.daily.date : 'Editor';
    const title = challenge.mode === 'expedition' ? challenge.route.name : level.name;
    const progress = challenge.mode === 'campaign' ? this.profile.levels[level.id] : undefined;
    const resume = matchSavedRun(challenge, this.profile)?.snapshot;
    const moves = resume ? `${resume.movesRemaining} moves left` : `${level.moves} moves`;
    const subtitle = challenge.mode === 'expedition' ? `Board ${challenge.index + 1} of ${challenge.route.levels.length} · ${moves}` : moves;
    const body = modalText(subtitle)
      + objectives(resume?.objectives ?? level.objectives.map(definition => ({ definition, progress: 0 })))
      + (progress && challenge.mode === 'campaign' ? `<p class="goal-caption">Best score ${format(progress.bestScore)} · ${progress.mastered ? 'Mastered' : escape(challenge.level.mastery.text)}</p>` : '');
    this.openDialog('level', dialogMarkup(title, label, body, button('start-level', saved ? 'Continue' : 'Play', { tone: 'gold', graphic: 'play', large: true })));
  }

  private resumeFor(challenge: Challenge): Challenge {
    if (challenge.mode !== 'expedition') return challenge;
    const saved = this.profile.runs.expedition;
    if (saved?.routeId !== challenge.route.id) return challenge;
    const resumed = savedChallenge(saved);
    return resumed?.mode === 'expedition' ? resumed : challenge;
  }

  /** Opens a board: a saved run of this challenge resumes unless `fresh`. `newBoard` marks a saved run that was only just made. */
  private async start(challenge: Challenge, fresh = false, newBoard = false): Promise<void> {
    if (this.busy || this.dropping) return;
    challenge = fresh ? challenge : this.resumeFor(challenge);
    const saved = fresh ? undefined : matchSavedRun(challenge, this.profile);
    this.busy = true;
    try {
      const engine = new BoardEngine(challenge.level, saved?.snapshot);
      if (engine.getSnapshot().phase === 'PAUSED') engine.dispatch({ type: 'resume' });
      const snapshot = engine.getSnapshot();
      const run = challenge.mode === 'test' ? undefined : saved ? { ...saved, snapshot } : newRun(challenge, snapshot);
      if (run && (!saved || saved.snapshot.phase !== snapshot.phase)) await this.commit({ type: 'saveRun', run });
      this.tutorialSkipped = false;
      if (challenge.mode === 'campaign') this.mapWorld = challenge.level.worldId;
      this.active = { challenge, engine, run };
      this.finale = undefined;
      this.introPending = true;
      this.dropPending = newBoard || !saved;
      this.render('game');
      if (snapshot.phase === 'VICTORY') await this.presentVictory();
    } finally {
      this.busy = false;
    }
  }

  private async action(action: GameAction): Promise<void> {
    const game = this.active;
    if (!game || this.screen !== 'game' || this.busy || this.dropping) return;
    const prior = game.engine.getSnapshot();
    if (action.type === 'swap' && this.targeting) return;
    if (action.type === 'swap' && this.needsFirstShift(prior)) {
      this.boardNote('Tap Right first to aim the creature toward its lantern.');
      return;
    }
    this.busy = true;
    const board = this.board;
    board?.setLocked(true);
    if (action.type === 'swap' || action.type === 'booster') {
      this.hideSpecialTip();
      this.freshSpecials = [];
      this.clearCombo();
    }
    if (action.type === 'swap') {
      this.boardNote('');
      board?.clearHint();
      void board?.beginSwap(action.from, action.to).catch(error => console.error('MIRTHMORA swap animation', error));
    }
    try {
      let result: ReturnType<BoardEngine['dispatch']>;
      try {
        result = game.engine.dispatch(action);
      } catch (error) {
        board?.render(prior);
        throw error;
      }
      if (result.accepted) this.finale = finaleResult(result.events);
      const clearedStage = game.challenge.mode === 'trail' && result.snapshot.phase === 'VICTORY' ? game.challenge.stage : undefined;
      const milestone = TRAIL_MILESTONES.find(reward => reward.stage === clearedStage && !this.profile.cosmetics.includes(reward.id));
      const run: GameRun | undefined = result.accepted && game.run
        ? {
          ...game.run, snapshot: result.snapshot,
          extended: game.run.extended || action.type === 'continue',
          statistics: recordAction(prior, result, action, game.run.statistics),
        } : undefined;
      const display: BoardSnapshot = { ...prior, objectives: prior.objectives.map(item => ({ ...item })) };
      let playbackFailed: unknown;
      const playback = (result.events.length || action.type === 'swap' ? board?.play(result, event => {
        this.presentEvent(display, event);
      }) : undefined)?.catch(error => { playbackFailed = error; });
      try {
        if (run) {
          await this.commit({
            type: 'saveRun', run,
            ...(action.type === 'booster' ? { consumeBooster: action.booster } : {}),
            ...(action.type === 'continue' ? { purchaseExtraMoves: true } : {}),
          });
          game.run = run;
        }
      } catch (error) {
        const latest = run && this.profile.runs[run.mode];
        const sameRun = error instanceof ProfileConflictError && latest?.id === run?.id && latest?.levelId === run?.levelId;
        if (sameRun && latest) game.run = latest;
        const checkpoint = sameRun && latest ? latest.snapshot : prior;
        game.engine = new BoardEngine(game.challenge.level, checkpoint);
        board?.render(checkpoint);
        this.updateGame(checkpoint);
        await playback;
        this.endPlayback();
        if (error instanceof ProfileConflictError) {
          if (!sameRun) this.leaveResult();
          else if (checkpoint.phase === 'VICTORY') await this.presentVictory();
          else if (checkpoint.phase === 'DEFEAT') this.showDefeat();
          else if (checkpoint.phase === 'PAUSED') this.showPause();
          else {
            if (this.modalKind === 'pause') this.closeDialog();
            this.updateTutorial(checkpoint);
            this.previewTutorial(checkpoint);
          }
        }
        throw error;
      }
      await playback;
      this.endPlayback();
      if (playbackFailed) {
        board?.render(result.snapshot);
        this.report(playbackFailed);
      }
      if (result.accepted && action.type === 'booster') this.cancelTargeting(false);
      if (result.accepted && (action.type === 'resume' || action.type === 'queue-shift' || action.type === 'continue')) this.closeDialog();
      this.updateGame(result.snapshot);
      if (result.accepted && (action.type === 'swap' || action.type === 'queue-shift')) {
        this.updateTutorial(result.snapshot);
        if (action.type === 'queue-shift') {
          this.previewTutorial(result.snapshot);
          const opening = game.challenge.level.tutorial?.highlight?.[0];
          if (opening && this.needsFirstShift(prior)) {
            APP.querySelector<HTMLElement>(`#board-host [data-row="${opening.row}"][data-col="${opening.col}"]`)?.focus({ preventScroll: true });
          }
        }
      }
      if (!result.accepted) {
        if (result.reason === 'resolution-limit' || result.reason === 'unshufflable') {
          console.warn('MIRTHMORA checkpoint restored', { seed: prior.seed, level: prior.levelId, action, reason: result.reason });
          this.toast('That move could not settle. Your board was restored. Try another move.');
        } else if (action.type === 'booster') this.toast('Choose an eligible target for that booster.');
        else if (action.type === 'swap') {
          this.boardNote('Match three of the same gem.');
          this.previewTutorial(result.snapshot);
        }
        return;
      }
      if (action.type === 'pause') this.showPause();
      else if (result.snapshot.phase === 'VICTORY') await this.presentVictory(milestone?.name);
      else if (result.snapshot.phase === 'DEFEAT') this.showDefeat();
      else this.offerSpecialTip(result.snapshot);
    } finally {
      this.stopFinaleCountdown();
      this.busy = false;
      this.board?.setLocked(false);
    }
  }

  private updateGame(snapshot: BoardSnapshot, settled = true, activeGravity?: Direction): void {
    const challenge = this.active?.challenge;
    if (!challenge) return;
    const stats = APP.querySelector('[data-board-stats]');
    const score = APP.querySelector('[data-board-score]');
    const tools = APP.querySelector('[data-board-tools]');
    const goals = APP.querySelector('[data-objectives]');
    if (stats && (settled || activeGravity || stats.querySelector('[data-testid="moves"]')?.textContent !== String(shownMoves(snapshot)))) {
      const next = document.createElement('template');
      next.innerHTML = boardStats(levelLabel(challenge), snapshot, challenge.level, false, activeGravity);
      for (const selector of ['.move-count', '[data-fall-direction]', '[data-board-shift]']) {
        const current = stats.querySelector(selector);
        const replacement = next.content.querySelector(selector);
        if (current && replacement) {
          if (replacement.innerHTML !== current.innerHTML) current.innerHTML = replacement.innerHTML;
          current.toggleAttribute('hidden', replacement.hasAttribute('hidden'));
        }
      }
    }
    if (score) {
      const previous = score.querySelector('[data-testid="score"]')?.textContent;
      if (settled || previous !== format(snapshot.score)) {
        score.innerHTML = boardScore(snapshot, challenge.level);
        if (previous !== format(snapshot.score)) score.querySelector('[data-testid="score"]')?.classList.add('count-pop');
      }
    }
    if (tools && settled) {
      // Hint and How to Play live in this strip too, so keyboard focus returns to the same control after the refresh.
      const focus = document.activeElement instanceof HTMLElement && tools.contains(document.activeElement) ? document.activeElement.dataset : undefined;
      tools.innerHTML = boardControls(this.profile, snapshot, challenge.level, false, this.targeting?.booster, { allowBoosters: challenge.mode !== 'trail' });
      if (focus?.action) tools.querySelector<HTMLElement>(`[data-action="${focus.action}"]${focus.value ? `[data-value="${focus.value}"]` : ''}`)?.focus({ preventScroll: true });
    }
    if (goals) {
      const previous = [...goals.querySelectorAll('.progress-counter')].map(counter => counter.textContent);
      const next = document.createElement('template');
      next.innerHTML = objectives(snapshot.objectives, 'objectives', true);
      const current = goals.querySelectorAll('.objective-card');
      next.content.querySelectorAll('.objective-card').forEach((item, index) => {
        const counter = item.querySelector('.progress-counter');
        if (counter && previous[index] !== counter.textContent) {
          counter.classList.add('count-pop');
          current[index]?.replaceWith(item);
        }
      });
    }
    if (settled) {
      this.updateDirection(snapshot);
      if (this.targeting) this.updateTargetingNote();
    }
  }

  private presentEvent(display: BoardSnapshot, event: BoardEvent): void {
    this.audio.playEvent(event);
    if (event.type === 'finale') {
      this.startFinale(display, event);
      return;
    }
    if (event.type === 'create' && event.tile.special) this.freshSpecials.push(event.tile.id);
    if (event.type === 'swap' && event.valid) {
      display.movesRemaining = this.active?.engine.getSnapshot().movesRemaining ?? display.movesRemaining;
      this.updateGame(display, false);
    }
    if (event.type === 'shift') {
      display.energy = 0;
      display.queuedShift = null;
      this.board?.setDirectionPreview(event.direction);
      this.updateGame(display, false, event.direction);
      this.refreshRealm(display);
    }
    if (!('progress' in event) || !event.progress) return;
    const { objectives: gains, points, energy } = event.progress;
    display.score += points ?? 0;
    if (energy !== undefined && energy !== display.energy) {
      display.energy = energy;
      this.refreshRealm(display);
    }
    display.objectives.forEach((item, index) => { item.progress += gains[index] ?? 0; });
    if (points || gains.some(Boolean)) this.updateGame(display, false);
    if (event.type !== 'clear') return;
    this.showCombo(event.cascade);
    if (this.profile.settings.reducedMotion) return;
    const counters = APP.querySelectorAll<HTMLElement>('[data-objectives] .progress-counter');
    for (const [index, { definition }] of display.objectives.entries()) {
      if (definition.kind !== 'collect' || !gains[index] || !counters[index]) continue;
      const source = event.tiles.find(({ tile }) => tile.kind === 'gem' && tile.color === definition.color);
      if (source) this.board?.sendGoalTrail(source.at, counters[index]!, definition.color);
    }
  }

  private refreshRealm(snapshot: BoardSnapshot): void {
    const level = this.active?.challenge.level;
    const control = APP.querySelector('[data-board-tools] .realm');
    if (level && control) control.outerHTML = realmMeter(snapshot, level);
  }

  /**
   * The ×N combo meter, pinned to the top of the board frame (style.css .combo-meter). It appears at cascade 2, bumps and
   * grows on every further cascade and heats up in colour, then fades about a second after the move ends (settleCombo).
   * It floats over the frame, so it never moves or resizes the board. The board itself shows the praise words.
   */
  private showCombo(cascade: number): void {
    if (cascade < 2) return;
    const frame = APP.querySelector('.board-frame');
    if (!frame) return;
    let meter = frame.querySelector<HTMLElement>('.combo-meter');
    if (meter && !meter.classList.contains('combo-meter--out') && Number(meter.dataset.count) >= cascade) return;
    clearTimeout(this.comboTimer);
    if (!meter) {
      frame.insertAdjacentHTML('beforeend', comboMeter());
      meter = frame.querySelector<HTMLElement>('.combo-meter')!;
    }
    meter.classList.remove('combo-meter--out');
    meter.dataset.count = String(cascade);
    meter.dataset.heat = String(Math.min(cascade, 6));
    const count = meter.querySelector('.combo-meter__count');
    if (count) count.textContent = String(cascade);
    this.cascadeUntil = performance.now() + COMBO_HOLD_MS + COMBO_FADE_MS;
    if (this.profile.settings.reducedMotion) return;
    meter.querySelector('.combo-meter__chip')?.animate([
      { transform: 'scale(1.42)', offset: 0 }, { transform: 'scale(.93)', offset: 0.55 }, { transform: 'scale(1)', offset: 1 },
    ], { duration: 320, easing: 'ease-out' });
  }

  /** Once a move has played, the combo meter stays a second, then fades. A first-time tip waits until it has gone. */
  private settleCombo(): void {
    const meter = APP.querySelector<HTMLElement>('.combo-meter');
    if (!meter || meter.classList.contains('combo-meter--out')) return;
    clearTimeout(this.comboTimer);
    this.cascadeUntil = performance.now() + COMBO_HOLD_MS + COMBO_FADE_MS;
    this.comboTimer = setTimeout(() => {
      meter.classList.add('combo-meter--out');
      this.comboTimer = setTimeout(() => meter.remove(), COMBO_FADE_MS);
    }, COMBO_HOLD_MS);
  }

  private clearCombo(): void {
    clearTimeout(this.comboTimer);
    APP.querySelector('.combo-meter')?.remove();
  }

  /**
   * The finale (a win with moves left): a "Tap to skip" pill over the bottom of the board, and the HUD's moves counting
   * down to 0 as the Arrows launch. The score rolls up from the finale's clear events like any move's.
   */
  private startFinale(display: BoardSnapshot, event: FinaleEvent): void {
    this.clearCombo();
    this.updateTutorial({ ...display, phase: 'VICTORY' });
    const frame = APP.querySelector('.board-frame');
    if (frame && !frame.querySelector('.finale-skip')) frame.insertAdjacentHTML('beforeend', finaleSkip());
    // The countdown is one quick show, not twelve announcements, and a celebration, not a low-moves warning.
    const counter = APP.querySelector<HTMLElement>('[data-move-count]');
    counter?.setAttribute('aria-live', 'off');
    if (counter) counter.dataset.finale = '';
    this.stopFinaleCountdown();
    this.finaleDisplay = display;
    const moves = Math.max(0, event.movesLeft);
    display.movesRemaining = this.profile.settings.reducedMotion ? 0 : moves;
    this.updateGame(display, false);
    if (!display.movesRemaining) return;
    // One move ticks off as each comet lands (board/feel.ts); moves beyond the launches share the same span.
    const first = finaleLanding(0);
    const span = finaleLanding(Math.max(0, event.launches.length - 1)) - first;
    for (let step = 0; step < moves; step++) {
      this.finaleTimers.push(setTimeout(() => {
        display.movesRemaining = Math.max(0, display.movesRemaining - 1);
        this.updateGame(display, false);
      }, first + (moves > 1 ? step * span / (moves - 1) : 0)));
    }
  }

  private stopFinaleCountdown(): void {
    for (const timer of this.finaleTimers) clearTimeout(timer);
    this.finaleTimers = [];
  }

  /** The skip pill: the board shows the finale's final board at once and its playback resolves as usual. */
  private skipFinale(): void {
    const pill = APP.querySelector('.finale-skip');
    if (!pill || !this.board) return;
    pill.remove();
    this.stopFinaleCountdown();
    if (this.finaleDisplay) {
      this.finaleDisplay.movesRemaining = 0;
      this.updateGame(this.finaleDisplay, false);
    }
    this.board.skipPlayback();
    this.audio.hush();
    this.audio.play('tap');
  }

  /** After a move has played: the finale pill goes, the moves counter speaks again, and the combo meter starts to fade. */
  private endPlayback(): void {
    this.stopFinaleCountdown();
    this.finaleDisplay = undefined;
    APP.querySelector('.finale-skip')?.remove();
    const counter = APP.querySelector<HTMLElement>('[data-move-count]');
    if (counter?.dataset.finale !== undefined) {
      delete counter.dataset.finale;
      // After a finale the won board's last update rewrites the counter; it speaks again only after that.
      setTimeout(() => counter.setAttribute('aria-live', 'polite'));
    } else counter?.setAttribute('aria-live', 'polite');
    this.settleCombo();
  }

  private async presentVictory(cosmetic?: string): Promise<void> {
    try {
      await this.finishWin(cosmetic);
    } catch (error) {
      this.report(error);
      this.openDialog('victory', dialogMarkup('Victory saved', 'Reward pending',
        modalText('Your last turn is saved. Retry to collect the reward, or return to this board later.'),
        button('retry-reward', 'Retry reward', { tone: 'gold', graphic: 'chest' }) + button('result-exit', 'Save and exit', { graphic: 'back' }),
        { result: true, dismiss: false }));
    }
  }

  private async finishWin(cosmetic?: string): Promise<void> {
    const active = this.active;
    if (!active) return;
    const { challenge, run } = active;
    const snapshot = active.engine.getSnapshot();
    const rating = levelRating(challenge.level, snapshot.score);
    const startGold = this.profile.gold;
    const startStars = this.profile.lifetimeStars;
    let actions = '';
    let title = 'Level complete';
    let nextUp: string | undefined;
    if (challenge.mode === 'campaign' && run) {
      const level = challenge.level;
      await this.commit({ type: 'finishCampaign', runId: run.id, level: level.number, levelId: level.id, score: snapshot.score,
        stars: rating, rewardGold: level.gold, mastered: mastered(level, snapshot, run) });
      const site = landmarks.find(item => item.level === level.number && !this.profile.restored.includes(item.id));
      const next = getCampaignLevel(level.number + 1);
      const canRestore = site && this.profile.stars >= site.cost;
      const newWorld = next && next.worldId !== level.worldId ? getWorld(next.worldId) : undefined;
      if (site) {
        nextUp = `Landmark unlocked · ${site.name}`;
        actions += button('victory-restore', canRestore ? `Restore ${site.name}` : `Visit ${site.name}`, { tone: canRestore || !next ? 'gold' : undefined, graphic: 'star', value: site.id });
      }
      if (next) {
        nextUp ??= `Level ${next.number} · ${next.name}`;
        actions += button('next-level', newWorld ? `Enter ${newWorld.name}` : `Play Level ${next.number}`, { tone: canRestore ? undefined : 'gold', value: next.number, graphic: 'play' });
      }
      actions += button('result-exit', 'World Map', { tone: !site && !next ? 'gold' : undefined, graphic: 'map' });
      if (level.number === FOREST_FINALE) actions += button('result-expeditions', 'Expeditions unlocked', { graphic: 'compass' });
      if (level.number === 10) actions += button('result-trail', 'Endless Trail unlocked', { graphic: 'compass' });
    } else if (challenge.mode === 'daily' && run) {
      await this.commit({ type: 'finishDaily', runId: run.id, date: challenge.daily.date, score: snapshot.score, rewardGold: challenge.daily.reward });
      title = 'Daily complete';
      actions = button('result-exit', 'Daily challenges', { tone: 'gold', graphic: 'sun' });
    } else if (challenge.mode === 'expedition' && run) {
      if (challenge.index + 1 < challenge.route.levels.length) {
        title = `Board ${challenge.index + 1} complete`;
        actions = button('next-board', 'Next board', { tone: 'gold', graphic: 'play' }) + button('result-exit', 'Save and exit', { graphic: 'compass' });
      } else {
        await this.commit({ type: 'finishExpedition', runId: run.id, routeId: challenge.route.id,
          score: snapshot.score + (run.routeScore ?? 0), movesRemaining: snapshot.movesRemaining + (run.routeMoves ?? 0) });
        title = 'Expedition complete';
        actions = button('result-exit', 'Expeditions', { tone: 'gold', graphic: 'compass' });
      }
    } else if (challenge.mode === 'trail') {
      title = `Stage ${challenge.stage} cleared`;
      nextUp = `Choose a board for stage ${challenge.stage + 1}`;
      actions = button('result-trail', 'Choose next board', { tone: 'gold', graphic: 'play' });
    } else actions = button('result-exit', 'Level editor', { tone: 'gold', graphic: 'gear' });
    this.audio.play('victory');
    const unlock = cosmetic ? `<p class="victory-next">Lumi cosmetic unlocked <strong>${escape(cosmetic)}</strong></p>` : '';
    this.openDialog('victory', dialogMarkup(title, 'Victory', victorySummary({ rating: challenge.mode === 'trail' ? undefined : rating, score: snapshot.score,
      starsEarned: this.profile.lifetimeStars - startStars, goldEarned: this.profile.gold - startGold, next: nextUp, finale: this.finale,
    }) + unlock, actions, { result: true, dismiss: false }));
  }

  private async nextExpeditionBoard(): Promise<void> {
    const active = this.active;
    if (!active?.run || active.challenge.mode !== 'expedition' || this.busy) return;
    const { challenge, run, engine } = active;
    const index = challenge.index + 1;
    const level = challenge.route.levels[index];
    if (!level) return;
    const after = new BoardEngine(level);
    const previous = engine.getSnapshot();
    const next: GameRun = {
      ...run, levelId: level.id, boardIndex: index, snapshot: after.getSnapshot(), statistics: {},
      routeScore: (run.routeScore ?? 0) + previous.score, routeMoves: (run.routeMoves ?? 0) + previous.movesRemaining,
    };
    this.busy = true;
    try {
      await this.commit({ type: 'saveRun', run: next });
      this.active = { challenge: { ...challenge, index, level }, run: next, engine: after };
      this.finale = undefined;
      this.introPending = true;
      this.dropPending = true;
      this.render('game');
    } finally { this.busy = false; }
  }

  private showDefeat(): void {
    const game = this.active;
    if (!game) return;
    // A near miss names what is left and leads with the existing +5 moves offer (same price, same once-per-run rule).
    const summary = defeatSummary(game.engine.getSnapshot().objectives);
    const offered = game.challenge.mode === 'campaign' && !game.run?.extended;
    const affordable = this.profile.gold >= EXTRA_MOVES_PRICE;
    const lead = offered && affordable && summary.near;
    const extension = offered
      ? button('extra-moves', `+5 moves · ${EXTRA_MOVES_PRICE} Gold`, { tone: lead ? 'gold' : undefined, large: lead, graphic: 'coin', disabled: !affordable }) : '';
    const retry = button('retry', 'Retry', { tone: lead ? undefined : 'gold', graphic: 'play' });
    this.audio.play('defeat');
    if (game.challenge.mode === 'trail') {
      const stages = game.challenge.stage - 1;
      this.openDialog('defeat', dialogMarkup('Trail run finished', `Stage ${game.challenge.stage}`,
        modalText(`${stages} ${stages === 1 ? 'stage' : 'stages'} cleared. Your result is saved in Trail Records.`),
        button('result-trail', 'View Trail Records', { tone: 'gold', graphic: 'trophy' }), { result: true, dismiss: false }));
      return;
    }
    this.openDialog('defeat', dialogMarkup('Out of moves', summary.near ? 'Nearly there' : 'Attempt ended', summary.markup,
      (lead ? extension + retry : retry + extension) + button('result-exit', 'Exit', { graphic: 'back' }),
      { result: true, dismiss: false }));
  }

  private showPause(): void {
    this.openDialog('pause', dialogMarkup('Paused', 'MIRTHMORA', modalText('Your board is saved at the current turn.'),
      button('resume', 'Resume', { tone: 'gold', graphic: 'play' }) + button('settings', 'Settings', { graphic: 'gear' })
      + (this.active?.challenge.mode === 'trail' ? '' : button('retry', 'Restart level', { graphic: 'shuffle' }))
      + button('leave-now', 'Save and exit', { graphic: 'back' }) + arcadeLink()));
  }

  private leaveResult(): void {
    const challenge = this.active?.challenge;
    const mode = challenge?.mode;
    if (challenge?.mode === 'campaign') this.mapWorld = challenge.level.worldId;
    this.active = undefined;
    this.render(mode === 'daily' ? 'daily' : mode === 'expedition' ? 'expeditions' : mode === 'trail' ? 'trail' : mode === 'test' ? 'editor' : 'map');
  }

  private showRealm(): void {
    const game = this.screen === 'game' ? this.active : undefined;
    const current = game?.engine.getSnapshot();
    const allowed = game?.challenge.level.realmShift ?? [];
    const available = Boolean(current && current.energy >= 100 && allowed.length && current.phase === 'WAITING_FOR_INPUT');
    const copy = !game ? 'Match gems to charge a direction change for a future move.'
      : !allowed.length ? 'Realm Shift is introduced in later levels. Clears charge the meter where Shift is allowed.'
      : available ? 'Choose gravity for the next valid move and all of its cascades.'
      : `The meter is at ${current?.energy ?? 0} of 100. Each cleared gem adds two energy.`;
    const controls = current && available ? `<div class="direction-grid">${directions.map(direction =>
      button('shift-direction', direction[0].toUpperCase() + direction.slice(1), { value: direction, graphic: direction, disabled: !allowed.includes(direction) })
        .replace('data-action=', `data-active="${current.queuedShift === direction}" data-action=`)).join('')}</div>` : '';
    this.openDialog('realm', dialogMarkup('Realm Shift', 'Gravity', modalText(copy) + controls, current?.queuedShift
      ? button('shift-clear', 'Clear direction', { tone: 'text' }) : ''));
  }

  private showLandmark(id: string, reveal = false): void {
    const site = landmarks.find(value => value.id === id);
    if (!site) return;
    this.landmarkId = id;
    const restored = this.profile.restored.includes(id);
    const unlocked = this.profile.unlockedLevel > site.level;
    const body = landmarkScene(site, restored, reveal) + modalText(restored ? site.restoredDescription : site.description)
      + (restored ? '' : `<p class="goal-caption">Complete level ${site.level} · Costs ${site.cost} Stars</p>`);
    const call = restored ? button('dismiss', 'Done', { tone: 'gold', graphic: 'check' })
      : button('restore', `Restore for ${site.cost} Stars`, { graphic: 'star', tone: 'gold', disabled: !unlocked || this.profile.stars < site.cost });
    this.openDialog('landmark', dialogMarkup(site.name, restored ? 'Restored' : 'World restoration', body, call));
  }

  private selectBooster(booster: BoosterId): void {
    const game = this.active;
    if (!game || game.challenge.mode === 'trail' || game.engine.getSnapshot().phase !== 'WAITING_FOR_INPUT' || this.busy || this.dropping) return;
    if (this.targeting?.booster === booster) { this.cancelTargeting(); return; }
    if (!game.challenge.level.boosters?.includes(booster)) {
      this.toast('This puzzle uses its own rules. Boosters are unavailable here.');
      return;
    }
    if (!this.profile.inventory[booster]) {
      this.toast(`You are out of ${BOOSTERS[booster].name}. Visit the booster inventory to get more.`);
      return;
    }
    if (booster === 'shuffle') {
      void this.action({ type: 'booster', booster }).catch(error => this.report(error));
      return;
    }
    this.targeting = { booster };
    this.board?.setTargeting(true);
    this.updateGame(game.engine.getSnapshot());
  }

  private async chooseTarget(at: Position): Promise<void> {
    const target = this.targeting;
    if (!target || this.busy || this.dropping) return;
    if (target.booster === 'swap') {
      if (!target.from || !adjacent(target.from, at)) {
        target.from = at;
        this.board?.setHint([at]);
        this.updateTargetingNote();
        return;
      }
      await this.action({ type: 'booster', booster: 'swap', at: target.from, to: at });
    } else await this.action({ type: 'booster', booster: target.booster, at });
  }

  private cancelTargeting(update = true): void {
    if (!this.targeting) return;
    this.targeting = undefined;
    this.board?.setTargeting(false);
    this.board?.clearHint();
    this.boardNote('');
    if (update && this.active) this.updateGame(this.active.engine.getSnapshot());
  }

  private updateTargetingNote(): void {
    const note = APP.querySelector('[data-input-note]');
    if (!note) return;
    if (!this.targeting) return;
    clearTimeout(this.noteTimer);
    const text = this.targeting.booster === 'swap' ? this.targeting.from ? 'Choose an adjacent gem.' : 'Choose the first gem.'
      : `Choose a target for ${BOOSTERS[this.targeting.booster].name}.`;
    note.innerHTML = `<span>${escape(text)}</span> ${button('cancel-booster', 'Cancel', { graphic: 'close', tone: 'text' })}`;
  }

  private navigate(screen: Screen): void {
    if (this.screen === 'game' && this.active) {
      if (this.active.engine.getSnapshot().phase === 'WAITING_FOR_INPUT') {
        this.afterLeave = screen;
        this.openDialog('leave', dialogMarkup('Leave the board?', 'Adventure saved', modalText('Continue later from the last settled turn.'),
          button('stay', 'Keep playing', { tone: 'gold', graphic: 'play' }) + button('confirm-leave', 'Save and leave', { graphic: 'back' })));
        return;
      }
      this.active = undefined;
    }
    this.render(screen);
  }

  private async changeSetting(event: Event): Promise<void> {
    const item = event.target;
    if (!(item instanceof HTMLInputElement || item instanceof HTMLSelectElement) || !item.dataset.setting) return;
    const key = item.dataset.setting as keyof Settings;
    if (!(key in this.profile.settings)) return;
    const value = item instanceof HTMLInputElement ? item.type === 'range' ? item.valueAsNumber : item.checked : item.value === 'low' ? 'low' : 'high';
    try { await this.commit({ type: 'settings', settings: { [key]: value } }); }
    catch (error) { this.render('settings'); throw error; }
  }

  private reward(title: string, description: string): void {
    this.audio.play('reward');
    this.openDialog('reward', dialogMarkup(title, 'Reward chest',
      `<div class="reward-chest" aria-hidden="true">${icon('chest')}</div>${modalText(description)}`,
      button('dismiss', 'Collect', { tone: 'gold', graphic: 'check' }), { result: true }));
  }

  private async handle(action: string, value?: string): Promise<void> {
    // The finale plays while the move is still busy, so its skip pill is the one control that answers then.
    if (action === 'skip-finale') {
      this.skipFinale();
      return;
    }
    if (this.dropping && action === 'pause') {
      // Pause answers during the drop-in too: the gems land at once, then the game pauses.
      this.board?.skipPlayback();
      await this.dropDone;
    }
    if (this.busy || this.dropping) return;
    switch (action) {
      case 'play':
      case 'preview-play': await this.start(this.favoriteChallenge()); break;
      case 'nav':
        if (value && pages.has(value as Screen)) this.navigate(value as Screen);
        break;
      case 'world': {
        const target = value && getWorld(value);
        if (target && this.profile.unlockedLevel >= target.firstLevel
          && (this.screen === 'map' || this.screen === 'levels' || this.screen === 'restoration')) {
          this.mapWorld = target.id;
          this.render(this.screen);
        }
        break;
      }
      case 'profile': this.navigate('profile'); break;
      case 'settings':
        this.settingsReturn = this.screen;
        this.render('settings');
        break;
      case 'settings-back': this.render(this.settingsReturn); break;
      case 'editor':
        if (import.meta.env.DEV) this.render('editor');
        break;
      case 'select-level': {
        const level = getCampaignLevel(Number(value));
        if (level && level.number <= this.profile.unlockedLevel) this.showChallenge({ mode: 'campaign', level });
        break;
      }
      case 'select-daily': {
        if (!value || value !== utcDateString() && !this.profile.daily[value]) break;
        const daily = dailyForDate(value);
        this.showChallenge({ mode: 'daily', level: daily.level, daily });
        break;
      }
      case 'select-route': {
        const route = expeditions.find(item => item.id === value);
        if (route && this.profile.unlockedLevel > FOREST_FINALE) this.showChallenge({ mode: 'expedition', route, level: route.levels[0]!, index: 0 });
        break;
      }
      case 'trail-start': {
        this.busy = true;
        try {
          const id = crypto.randomUUID?.() ?? `trail-${Date.now()}-${this.profile.revision}`;
          const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
          await this.commit({ type: 'startTrail', id, seed });
          this.render('trail');
        } finally { this.busy = false; }
        break;
      }
      case 'trail-choose': {
        const active = this.profile.trail.active;
        if (!active || !value) break;
        this.busy = true;
        try {
          await this.commit({ type: 'chooseTrailBoard', trailId: active.id, levelId: value });
        } finally { this.busy = false; }
        await this.resumeTrail(true);
        break;
      }
      case 'trail-resume': await this.resumeTrail(); break;
      case 'start-level': {
        if (!this.pending) break;
        const pending = this.resumeFor(this.pending);
        const saved = pending.mode === 'test' ? undefined : this.profile.runs[pending.mode];
        if (saved && saved.levelId !== pending.level.id) {
          this.openDialog('replace', dialogMarkup('Start a different puzzle?', 'Saved puzzle',
            modalText('Starting will replace the current board for this mode. Completed levels and rewards stay saved.'),
            button('replace-level', 'Start puzzle', { tone: 'gold', graphic: 'play' }) + button('dismiss', 'Cancel', { graphic: 'close' })));
        } else await this.start(pending);
        break;
      }
      case 'replace-level': if (this.pending) await this.start(this.pending); break;
      case 'pause': await this.action({ type: 'pause' }); break;
      case 'resume': await this.action({ type: 'resume' }); break;
      case 'dismiss': await this.dismiss(); break;
      case 'stay': this.closeDialog(); break;
      case 'confirm-leave':
        this.active = undefined;
        this.render(this.afterLeave);
        break;
      case 'leave-now': this.leaveResult(); break;
      case 'result-exit': this.leaveResult(); break;
      case 'retry-reward':
        this.busy = true;
        try { await this.presentVictory(); }
        finally { this.busy = false; }
        break;
      case 'result-expeditions': this.active = undefined; this.render('expeditions'); break;
      case 'result-trail': this.active = undefined; this.render('trail'); break;
      case 'next-level': {
        const level = getCampaignLevel(Number(value));
        if (level && level.number <= this.profile.unlockedLevel) await this.start({ mode: 'campaign', level });
        break;
      }
      case 'next-board': await this.nextExpeditionBoard(); break;
      case 'retry': {
        const challenge = this.active?.challenge;
        if (challenge && challenge.mode !== 'trail') await this.start(challenge.mode === 'expedition' ? { ...challenge, index: 0, level: challenge.route.levels[0]! } : challenge, true);
        break;
      }
      case 'extra-moves':
        if (this.active?.challenge.mode === 'campaign' && !this.active.run?.extended && this.profile.gold >= EXTRA_MOVES_PRICE)
          await this.action({ type: 'continue' });
        break;
      case 'realm': this.showRealm(); break;
      case 'shift-direction':
        if (value && directions.includes(value as Direction)) await this.action({ type: 'queue-shift', direction: value as Direction });
        break;
      case 'shift-clear': await this.action({ type: 'queue-shift', direction: null }); break;
      case 'hint': this.showHint(); break;
      case 'how-to-play':
        // Reduced motion (the in-game setting or the system's) turns each mini-board into one still frame.
        this.openDialog('help', howToPlayMarkup(this.profile.settings.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches));
        break;
      case 'tutorial-skip': {
        const snapshot = this.active?.engine.getSnapshot();
        if (!snapshot || this.needsFirstShift(snapshot)) break;
        this.tutorialSkipped = true;
        this.board?.clearHint();
        this.updateTutorial(snapshot, true);
        APP.querySelector<HTMLElement>('[data-action="hint"]')?.focus({ preventScroll: true });
        this.offerSpecialTip(snapshot);
        break;
      }
      case 'booster':
        if (value && BOOSTER_IDS.includes(value as BoosterId)) this.selectBooster(value as BoosterId);
        break;
      case 'cancel-booster': this.cancelTargeting(); break;
      case 'inventory':
        this.inventoryReturn = this.screen;
        this.render('inventory');
        break;
      case 'inventory-back': this.render(this.inventoryReturn); break;
      case 'buy-booster':
        if (value && BOOSTER_IDS.includes(value as BoosterId)) {
          await this.commit({ type: 'buyBooster', booster: value as BoosterId });
          this.render('inventory');
          this.toast(`${BOOSTERS[value as BoosterId].name} added.`);
        }
        break;
      case 'victory-restore': {
        const site = landmarks.find(item => item.id === value);
        if (site) this.mapWorld = site.worldId;
        this.active = undefined;
        this.render('map');
        if (value) this.showLandmark(value);
        break;
      }
      case 'landmark': if (value) this.showLandmark(value); break;
      case 'restore': {
        const site = landmarks.find(candidate => candidate.id === this.landmarkId);
        if (!site) break;
        await this.commit({ type: 'restoreLandmark', id: site.id, levelRequired: site.level, cost: site.cost });
        if (this.screen === 'map' && this.forest) {
          this.forest.setRestored(this.restoredLandmarks());
          const marker = APP.querySelector<HTMLElement>(`[data-action="landmark"][data-value="${site.id}"]`);
          if (marker) {
            marker.dataset.restored = 'true';
            marker.innerHTML = `${icon('check')} ${escape(site.name)}`;
          }
          const caption = APP.querySelector('.world-map-caption');
          const local = landmarks.filter(item => item.worldId === this.mapWorld);
          if (caption) caption.textContent = `${local.filter(item => this.profile.restored.includes(item.id)).length} / ${local.length} landmarks restored`;
        } else this.render(this.screen);
        this.showLandmark(site.id, true);
        this.audio.play('reward');
        break;
      }
      case 'daily-gift': {
        const date = value ?? utcDateString();
        if (this.profile.claimedRewards[`visit:${date}`]) break;
        await this.commit({ type: 'claimDailyReward', date });
        this.render('daily');
        this.reward('Daily Gift', `${DAILY_REWARD_GOLD} Gold added to your wallet.`);
        break;
      }
      case 'claim-achievement': {
        const item = ACHIEVEMENTS.find(candidate => candidate.id === value);
        if (!item || this.profile.achievements[item.id]?.claimed) break;
        await this.commit({ type: 'claimAchievement', id: item.id });
        this.render('achievements');
        this.reward(item.name, `${item.gold} Gold${item.booster ? ` and ${BOOSTERS[item.booster].name}` : ''}${item.cosmetic ? ' and a Lumi cosmetic' : ''} unlocked.`);
        break;
      }
      case 'equip-cosmetic':
        if (value && this.profile.cosmetics.includes(value)) {
          await this.commit({ type: 'selectCosmetic', id: value });
          this.render('profile');
        }
        break;
      case 'update': applyReadyUpdate(); break;
    }
  }

  private async resumeTrail(newBoard = false): Promise<void> {
    const run = this.profile.runs.trail;
    const challenge = run && savedChallenge(run);
    if (challenge?.mode === 'trail') await this.start(challenge, false, newBoard);
  }
}

async function boot(): Promise<void> {
  let store: PlayerStore;
  let state: Awaited<ReturnType<PlayerStore['read']>>;
  let localSave = true;
  try {
    store = await openPlayerStore();
    state = await store.read();
  } catch (error) {
    console.error('MIRTHMORA startup', error);
    if (error instanceof UnsupportedSaveVersionError) {
      APP.innerHTML = '<div class="splash" role="alert"><strong>MIRTHMORA</strong><span>This save needs a newer version of the game. Reload to check for updates.</span></div>';
      return;
    }
    store = createMemoryPlayerStore();
    state = await store.read();
    localSave = false;
  }
  const game = new GameApp(store, state.profile);
  if (state.recovered) game.toast('Recovered your last valid forest save.');
  if (!localSave) game.toast('Persistent storage is unavailable. Progress lasts for this session.');
}

void boot().catch(error => {
  console.error('MIRTHMORA could not start', error);
  APP.innerHTML = '<div class="splash" role="alert"><strong>MIRTHMORA</strong><span>The game could not start. Reload the page to try again.</span></div>';
});
