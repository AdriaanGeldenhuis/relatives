import type {
  Board, BoardSnapshot, Direction, GemColor, LevelDefinition, ObjectiveDefinition, ObjectiveProgress, ObstacleKind, Position, Special, SpecialTarget,
} from '../core/types';
import { dailyForDate, expeditions, featuredExpedition, FOREST_FINALE } from '../levels';
import { TRAIL_UNLOCK_LEVEL } from '../levels/trail';
import { ACHIEVEMENTS, BOOSTER_IDS, BOOSTERS, DAILY_REWARD_GOLD } from '../storage';
import type { PlayerProfile, Settings } from '../storage';
import { icon } from './icons';

export type Screen = 'home' | 'game' | 'map' | 'levels' | 'daily' | 'expeditions' | 'trail' | 'inventory' | 'restoration' | 'achievements' | 'settings' | 'profile' | 'editor';
type ButtonOptions = { value?: string | number; graphic?: string; tone?: 'gold' | 'text' | 'danger'; large?: boolean; disabled?: boolean };

export const artUrl = (file: string) => `${import.meta.env.BASE_URL}art/${file}`;
export const arcadeLink = () => import.meta.env.BASE_URL === '/games/mirthmora/'
  ? `<a class="btn btn--text" href="/games/">${icon('back')} Family Arcade</a>` : '';
export const escape = (value: string | number) => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
export const format = (number: number) => number.toLocaleString();
/** Short visible counts for HUD chips (9,900 reads 9.9k); screen-reader text keeps the full number. */
const shortCount = (number: number) => number < 1000 ? String(number) : `${Math.floor(number / 100) / 10}k`;

export function button(action: string, text: string, options: ButtonOptions = {}): string {
  return `<button type="button" class="btn${options.tone ? ` btn--${options.tone}` : ''}${options.large ? ' btn--large' : ''}" data-action="${action}"${options.value !== undefined ? ` data-value="${escape(options.value)}"` : ''}${options.disabled ? ' disabled' : ''}>${options.graphic ? icon(options.graphic) : ''}<span>${escape(text)}</span></button>`;
}

export function iconButton(action: string, label: string, graphic: string, extra = ''): string {
  return `<button type="button" class="icon-button ${extra}" data-action="${action}" aria-label="${label}" title="${label}">${icon(graphic)}</button>`;
}

export function stars(rating: number, css = ''): string {
  return `<span class="stars-inline ${css}" role="img" aria-label="${rating} of 3 Stars">${[1, 2, 3].map(value => icon('star', value <= rating ? 'earned' : '')).join('')}</span>`;
}

const gems: Record<GemColor, [string, string]> = {
  ruby: ['Ruby Hearts', 'M12 21 2.9 11.9C-2 6.3 5.3 1 9.4 4.1l2.6 2.2 2.6-2.2C18.7 1 26 6.3 21.1 11.9Z'],
  sapphire: ['Sapphire Crystals', 'M12 1 20 7v10l-8 6-8-6V7Z'],
  gold: ['Golden Stars', 'm12 1 3.4 6.9 7.6 1.2-5.5 5.4 1.3 7.6-6.8-3.6-6.8 3.6 1.3-7.6L1 9.1l7.6-1.2Z'],
  emerald: ['Emerald Leaves', 'M21 2c1 10-3 20-14 19L3.6 23l2.1-4C3 11 5 4 21 2Z'],
  amethyst: ['Amethyst Diamonds', 'm12 .8 10.1 11.2L12 23.2 1.9 12Z'],
  amber: ['Amber Stones', 'M7 2h10l5 5v10l-5 5H7l-5-5V7Z'],
};

const spirits: Record<string, string> = { ice: 'Ice', crate: 'Crates', stone: 'Stone Barriers', vines: 'Magical Vines', chain: 'Locked Chains', treasure: 'Treasure Boxes', barrier: 'Layered Barriers' };
const creatureName = (id: string): string => id.split('-').map(word => word ? word[0].toUpperCase() + word.slice(1) : word).join(' ');
/** Goal names and chip icons for each special. Internal ids stay the engine's ('lightning' is any Arrow). */
const specials: Record<SpecialTarget, { title: string; detail: string; graphic: string }> = {
  lightning: { title: 'Fire Arrows', detail: 'Swipe an Arrow to clear its line', graphic: 'arrow-row' },
  'lightning-row': { title: 'Fire Row Arrows', detail: 'Swipe a row Arrow to clear its row', graphic: 'arrow-row' },
  'lightning-column': { title: 'Fire Column Arrows', detail: 'Swipe a column Arrow to clear its column', graphic: 'arrow-column' },
  bomb: { title: 'Set off Bombs', detail: 'Swipe a Bomb to blast around it', graphic: 'bomb' },
  butterfly: { title: 'Send Butterflies', detail: 'Swipe a Butterfly to send it to a goal', graphic: 'butterfly' },
  rainbow: { title: 'Fire Rainbow Orbs', detail: 'Swipe a Rainbow Orb into a gem', graphic: 'orb' },
};

export function describeObjective(definition: ObjectiveDefinition): { title: string; detail: string; graphic: string; color?: GemColor; special?: SpecialTarget | 'any' } {
  switch (definition.kind) {
    case 'collect': return { title: `Collect ${gems[definition.color][0]}`, detail: 'Match these gems', graphic: 'spark', color: definition.color };
    case 'destroy': return { title: `Clear ${definition.obstacle ? spirits[definition.obstacle] : 'Obstacles'}`, detail: 'Break every layer', graphic: definition.obstacle === 'ice' ? 'snow' : 'hammer' };
    case 'score': return { title: 'Earn points', detail: 'Make matches and cascades', graphic: 'trophy' };
    case 'rescue': return { title: definition.objectId ? `Rescue the ${creatureName(definition.objectId)}` : 'Rescue creatures', detail: 'Break the obstacle holding them', graphic: 'rescue' };
    case 'deliver': return { title: definition.objectId ? `Guide the ${creatureName(definition.objectId)} to an exit` : 'Guide creatures to an exit', detail: 'Guide the creature through its gate', graphic: 'deliver' };
    case 'activate': return definition.special
      ? { ...specials[definition.special], special: definition.special }
      : { title: 'Fire specials', detail: 'Swipe special gems to fire them', graphic: 'specials', special: 'any' };
  }
}

/* Goals in plain words, with singular and plural: "Collect 9 Ruby Hearts", "Break 1 Ice", "Free the Fern Moth". */
type Noun = readonly [verb: string, one: string, many: string];
const gemNouns: Record<GemColor, Noun> = {
  ruby: ['Collect', 'Ruby Heart', 'Ruby Hearts'], sapphire: ['Collect', 'Sapphire Crystal', 'Sapphire Crystals'],
  gold: ['Collect', 'Golden Star', 'Golden Stars'], emerald: ['Collect', 'Emerald Leaf', 'Emerald Leaves'],
  amethyst: ['Collect', 'Amethyst Diamond', 'Amethyst Diamonds'], amber: ['Collect', 'Amber Stone', 'Amber Stones'],
};
const obstacleNouns: Record<ObstacleKind | 'any', Noun> = {
  ice: ['Break', 'Ice', 'Ice'], crate: ['Break', 'Crate', 'Crates'], stone: ['Break', 'Stone Barrier', 'Stone Barriers'],
  vines: ['Clear', 'Magical Vine', 'Magical Vines'], chain: ['Break', 'Locked Chain', 'Locked Chains'],
  treasure: ['Open', 'Treasure Box', 'Treasure Boxes'], barrier: ['Break', 'Layered Barrier', 'Layered Barriers'], any: ['Break', 'Obstacle', 'Obstacles'],
};
const specialNouns: Record<SpecialTarget | 'any', Noun> = {
  lightning: ['Fire', 'Arrow', 'Arrows'], 'lightning-row': ['Fire', 'Row Arrow', 'Row Arrows'], 'lightning-column': ['Fire', 'Column Arrow', 'Column Arrows'],
  bomb: ['Set off', 'Bomb', 'Bombs'], butterfly: ['Send', 'Butterfly', 'Butterflies'], rainbow: ['Fire', 'Rainbow Orb', 'Rainbow Orbs'], any: ['Fire', 'special', 'specials'],
};
const scoreNoun: Noun = ['Score', 'point', 'points'];

function goalNoun(definition: ObjectiveDefinition): Noun | undefined {
  switch (definition.kind) {
    case 'collect': return gemNouns[definition.color];
    case 'destroy': return obstacleNouns[definition.obstacle ?? 'any'];
    case 'activate': return specialNouns[definition.special ?? 'any'];
    case 'score': return scoreNoun;
    default: return undefined;
  }
}

const counted = (count: number, [, one, many]: Noun, more = false) => `${format(count)}${more ? ' more' : ''} ${count === 1 ? one : many}`;

/** A goal as a plain instruction: "Collect 9 Ruby Hearts". With `more`, the rest of a goal already started: "Break 2 more Ice". */
export function goalSentence(definition: ObjectiveDefinition, left = definition.target, more = false): string {
  const noun = goalNoun(definition);
  if (noun) return `${noun[0]} ${counted(left, noun, more)}`;
  const named = 'objectId' in definition && definition.objectId ? `the ${creatureName(definition.objectId)}` : undefined;
  const creatures = named ?? (left === 1 && !more ? 'the creature' : `${format(left)}${more ? ' more' : ''} ${left === 1 ? 'creature' : 'creatures'}`);
  return definition.kind === 'rescue' ? `Free ${creatures}` : `Guide ${creatures} to an exit`;
}

/** What a goal still needs, as a noun: "2 Ruby Hearts", "1 Ice", "the Fern Moth", "1 lost creature". */
export function goalLeft(definition: ObjectiveDefinition, left: number): string {
  const noun = goalNoun(definition);
  if (noun) return counted(left, noun);
  if ('objectId' in definition && definition.objectId) return `the ${creatureName(definition.objectId)}`;
  return counted(left, definition.kind === 'rescue' ? ['', 'trapped creature', 'trapped creatures'] : ['', 'lost creature', 'lost creatures']);
}

/** "a", "a and b", "a, b and c". */
const listing = (parts: readonly string[]) => parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;

/** Goals not finished yet, with what each still needs. */
export function goalsLeft(items: readonly ObjectiveProgress[]): { definition: ObjectiveDefinition; left: number; started: boolean }[] {
  return items.flatMap(({ definition, progress }) => progress < definition.target
    ? [{ definition, left: definition.target - progress, started: progress > 0 }] : []);
}

/**
 * The out-of-moves line. A near miss (every goal left within 3, or within a quarter of its target) cheers the player on:
 * "So close! Only 2 Ruby Hearts and 1 Ice to go!". Otherwise a calm line names what is left.
 */
export function defeatSummary(items: readonly ObjectiveProgress[]): { near: boolean; text: string; markup: string } {
  const left = goalsLeft(items);
  const near = left.length > 0 && left.every(({ definition, left: count }) => count <= 3 || count <= definition.target * 0.25);
  const list = listing(left.map(item => goalLeft(item.definition, item.left)));
  const text = !left.length ? 'Give the puzzle another try with a different approach.'
    : near ? `So close! Only ${list} to go!` : `Still to go: ${list}. Give the puzzle another try with a different approach.`;
  const chips = left.map(item => `<li>${objectiveIcon(describeObjective(item.definition))}<span>${escape(format(item.left))}</span></li>`).join('');
  return {
    near, text,
    markup: `<p class="dialog-copy defeat-copy${near ? ' defeat-copy--near' : ''}" data-defeat-message>${escape(text)}</p>${chips ? `<ul class="goals-left" aria-hidden="true">${chips}</ul>` : ''}`,
  };
}

/** The goals shown and announced as a level starts: the whole goal, or what is left of it when a saved run resumes. */
export function startGoals(items: readonly ObjectiveProgress[]): { details: ReturnType<typeof describeObjective>; text: string }[] {
  return goalsLeft(items).map(({ definition, left, started }) => ({ details: describeObjective(definition), text: goalSentence(definition, left, started) }));
}

function objectiveIcon(details: ReturnType<typeof describeObjective>): string {
  const symbol = details.color
    ? `<svg class="gem-symbol" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${gems[details.color][1]}"></path></svg>`
    : icon(details.graphic);
  return `<span class="objective-orb"${details.color ? ` data-gem="${details.color}"` : ''}${details.special ? ` data-special="${details.special}"` : ''}>${symbol}</span>`;
}

export function objectives(items: ObjectiveProgress[], id = '', compact = false): string {
  return `<div class="objectives${compact ? ' objectives--chips' : ''}"${id ? ` data-testid="${id}" aria-live="polite"` : ''} role="list">${items.map(({ definition, progress }, index) => {
    const details = describeObjective(definition);
    const done = progress >= definition.target;
    const count = Math.min(progress, definition.target);
    if (compact) {
      return `<div class="objective-card objective-chip" role="listitem" data-objective-index="${index}" data-complete="${done}">
      ${objectiveIcon(details)}
      <span class="progress-counter${done ? ' progress-counter--done' : ''}" aria-atomic="true"><span class="sr-only">${escape(details.title)}, ${format(count)} of ${format(definition.target)}${done ? ', complete' : ''}</span><span class="chip-count" aria-hidden="true">${done ? icon('check') : `${shortCount(count)}/${shortCount(definition.target)}`}</span></span>
    </div>`;
    }
    return `<div class="objective-card" role="listitem" data-objective-index="${index}" data-complete="${done}">
      ${objectiveIcon(details)}
      <div class="objective-name">${escape(details.title)}</div>
      <span class="progress-counter${done ? ' progress-counter--done' : ''}" aria-atomic="true">${done ? icon('check') : ''}<span class="sr-only">${escape(details.title)}, </span>${format(count)} of ${format(definition.target)}${done ? '<span class="sr-only">, complete</span>' : ''}</span>
    </div>`;
  }).join('')}</div>`;
}

export function wallet(profile: PlayerProfile): string {
  return `<div class="wallet"><span class="currency" title="Gold" aria-label="${profile.gold} Gold">${icon('coin')} <span data-wallet-gold>${format(profile.gold)}</span></span><span class="currency currency--stars" title="Spendable Stars" aria-label="${profile.stars} spendable Stars">${icon('star')} <span data-wallet-stars>${format(profile.stars)}</span></span></div>`;
}

export function chrome(profile: PlayerProfile, screen: Screen): string {
  const nav = (label: string, target: Screen, graphic: string, active: boolean) => `<button type="button" class="nav-link" data-action="nav" data-value="${target}"${active ? ' aria-current="page"' : ''}>${icon(graphic)}<span>${label}</span></button>`;
  const primaryNav = [
    nav('Adventure', 'map', 'map', ['home', 'game', 'map', 'levels', 'restoration'].includes(screen)),
    nav('Daily', 'daily', 'sun', screen === 'daily'),
    nav('Expeditions', 'expeditions', 'compass', screen === 'expeditions'),
  ].join('');
  return `<div class="scenery" aria-hidden="true"></div>
    <div class="shell" data-screen="${screen}">
      <header class="topbar">
        <button class="brand" type="button" data-action="nav" data-value="home" aria-label="Mirthmora home">
          <span class="brand-emblem">${icon('spark')}</span><span class="brand-name">MIRTHMORA</span>
        </button>
        <nav class="topnav" aria-label="Game modes">${primaryNav}</nav>
        <div class="top-actions">${wallet(profile)}${iconButton('profile', 'Profile', 'player', 'top-profile')}${iconButton('settings', 'Settings', 'gear')}</div>
      </header>
      <main id="screen-content"></main>
      <nav class="bottom-mobile" aria-label="Mobile game modes">${primaryNav}${nav('Profile', 'profile', 'player', screen === 'profile')}</nav>
    </div>
    <dialog class="dialog" id="game-dialog" aria-labelledby="dialog-title"></dialog>
    <div class="toast-stack" id="toast-stack" aria-live="polite"></div>`;
}

const levelText = (levelLabel: string) => /^\d+$/.test(levelLabel) ? `Level ${Number(levelLabel)}` : levelLabel;

function fallState(data: BoardSnapshot, level: LevelDefinition, activeGravity?: Direction) {
  const direction = activeGravity ?? data.queuedShift ?? level.normalGravity ?? 'down';
  const label = activeGravity ? 'This match falls' : data.queuedShift ? 'Next match falls' : level.normalGravity ? 'Current falls' : '';
  return { direction, label, delivery: data.objectives.some(item => item.definition.kind === 'deliver') };
}

function deliveryNote(data: BoardSnapshot, level: LevelDefinition, activeGravity?: Direction): string {
  const { direction, label, delivery } = fallState(data, level, activeGravity);
  return delivery ? `<div class="delivery-note" data-fall-direction>
    ${icon(direction)}<span>${label || 'Current falls'} <strong>${direction}</strong></span>
    ${icon('deliver')}<span>${level.exits?.length === 1 ? '1 marked exit' : `${level.exits?.length ?? 0} marked exits`}</span>
  </div>` : '';
}

function shiftNote(data: BoardSnapshot, level: LevelDefinition, activeGravity?: Direction): string {
  const { direction, label, delivery } = fallState(data, level, activeGravity);
  return delivery ? '' : `<span class="board-shift-label" data-board-shift${label ? '' : ' hidden'}>${label ? `${icon(direction)} ${label} ${direction}` : ''}</span>`;
}

/**
 * The moves the HUD shows. A won board shows 0: every move left was launched as an Arrow in the finale (the counter counts
 * down as they launch), on a live win and when a won run is reopened alike. The snapshot keeps the moves the player had
 * left, so mastery ("finish with N moves left") and the victory summary still use snapshot.movesRemaining.
 */
export const shownMoves = (data: BoardSnapshot) => data.phase === 'VICTORY' ? 0 : data.movesRemaining;

function moveCount(data: BoardSnapshot): string {
  const moves = shownMoves(data);
  return `<div class="move-count" data-move-count aria-live="polite" aria-atomic="true"><strong data-testid="moves" data-low="${data.phase !== 'VICTORY' && moves <= 4}">${moves}</strong> <span class="move-unit">${moves === 1 ? 'move' : 'moves'}<span class="move-left"> left</span></span></div>`;
}

export function boardStats(levelLabel: string, data: BoardSnapshot, level: LevelDefinition, preview: boolean, activeGravity?: Direction): string {
  return `<div class="board-meta"><span class="board-level">${escape(levelText(levelLabel))}</span>
    ${preview ? '' : shiftNote(data, level, activeGravity)}
    </div>
    ${moveCount(data)}
    ${preview ? iconButton('preview-play', 'Play preview level', 'play', 'board-pause') : iconButton('pause', 'Pause', 'pause', 'board-pause')}
    ${deliveryNote(data, level, activeGravity)}`;
}

/** The compact one-row HUD above the playing board. updateGame refreshes its parts from boardStats(). */
function playHud(levelLabel: string, data: BoardSnapshot, level: LevelDefinition): string {
  return `<div class="puzzle-hud hud" data-board-stats>
    <div class="hud-bar">
      ${iconButton('pause', 'Pause', 'pause', 'board-pause')}
      ${moveCount(data)}
      <div class="hud-goals" data-objectives>${objectives(data.objectives, 'objectives', true)}</div>
      <div class="board-score hud-score" data-board-score>${boardScore(data, level)}</div>
    </div>
    <div class="hud-caption">
      <span class="board-level">${escape(levelText(levelLabel))}</span>
      ${shiftNote(data, level)}${deliveryNote(data, level)}
    </div>
  </div>`;
}

export function boardScore(data: BoardSnapshot, level: LevelDefinition): string {
  const [first, second, third] = level.starThresholds;
  const rating = data.score >= third ? 3 : data.score >= second ? 2 : (data.phase === 'VICTORY' || data.score > 0 && data.score >= first) ? 1 : 0;
  const top = Math.max(1, third);
  const percent = Math.min(100, Math.max(0, data.score / top * 100));
  const at = (value: number) => Math.min(100, Math.max(0, value / top * 100));
  const marks = [at(first), at(second), 100].map((position, index) => `<span class="star-mark" style="--at:${position}%">${icon('star', index < rating ? 'earned' : '')}</span>`).join('');
  return `<div class="score-line"><span class="score-label">Score</span><strong data-testid="score">${format(data.score)}</strong>${stars(rating)}</div>
    <div class="thin-progress star-meter" aria-hidden="true"><span style="--progress:${percent}%"></span>${marks}</div>`;
}

export function realmMeter(state: BoardSnapshot, level: LevelDefinition): string {
  const ready = state.energy >= 100 && Boolean(level.realmShift?.length);
  const energy = Math.min(100, state.energy);
  return `<button class="realm" type="button" data-action="realm" data-ready="${ready}" data-armed="${state.queuedShift ?? ''}" style="--energy:${energy}%" aria-label="Realm Shift, ${energy} of 100 energy${state.queuedShift ? `, ${state.queuedShift} armed` : ''}">
      <span class="realm-glyph">${icon(state.queuedShift ?? 'spark')}</span>
      <span class="realm-copy"><span class="realm-top">Realm Shift <span class="realm-energy">${state.queuedShift ? `${state.queuedShift} armed` : ready ? 'Ready' : `${energy} / 100`}</span></span>
      <span class="thin-progress" style="display:block"><span style="--progress:${energy}%"></span></span></span>
    </button>`;
}

export function boardControls(profile: PlayerProfile, state: BoardSnapshot, level: LevelDefinition, preview: boolean, tool?: string, options: { allowBoosters?: boolean } = {}): string {
  const toolButtons = (options.allowBoosters !== false && level.boosters?.length ? level.boosters : []).map(id => {
    const count = profile.inventory[id];
    return `<button type="button" class="icon-button tool-button" data-action="${preview ? 'inventory' : 'booster'}" data-value="${id}" data-tool="${id}" data-empty="${count === 0}" data-active="${tool === id}" aria-label="${BOOSTERS[id].name}, ${count} available" title="${BOOSTERS[id].name}">${icon(id)}<span class="tool-count">${count}</span></button>`;
  }).join('');
  // Hint and How to Play sit between Realm Shift and the boosters so the tab order follows the footer's visual rows.
  const actions = preview ? '' : `<div class="puzzle-actions">${button('hint', 'Hint', { graphic: 'hint' })}${iconButton('how-to-play', 'How to Play', 'help', 'help-button')}</div>`;
  return realmMeter(state, level) + actions + (toolButtons ? `<div class="quick-tools">${toolButtons}${iconButton('inventory', 'Booster inventory', 'chest', 'tool-button')}</div>` : '');
}

type TutorialOptions = { requireRight?: boolean; tutorialCanSkip?: boolean };
type LayoutOptions = TutorialOptions & { worldName?: string; allowBoosters?: boolean; nextAdventure?: string; intro?: boolean };

export function lumiMessage(message: string, cosmetic: string, { requireRight, tutorialCanSkip }: TutorialOptions = {}): string {
  return `<div class="lumi-tip">
    <img class="lumi-avatar" data-cosmetic="${escape(cosmetic)}" src="${artUrl('lumi.webp')}" alt="" />
    <div class="lumi-copy"><b>Lumi</b> <span data-lumi-message>${escape(message)}</span></div>
    ${requireRight ? button('shift-direction', 'Arm Right', { value: 'right', graphic: 'right', tone: 'gold' }) : ''}
    ${tutorialCanSkip ? '<button type="button" class="btn btn--text tutorial-skip" data-action="tutorial-skip" aria-label="Skip demonstration">Skip</button>' : ''}
  </div>`;
}

export function gameLayout(profile: PlayerProfile, state: BoardSnapshot, level: LevelDefinition, label: string, preview: boolean, tool?: string, tutorialMessage?: string, options: LayoutOptions = {}): string {
  const worldName = options.worldName ?? (label === 'Daily' ? 'Daily Challenge' : label.startsWith('R') ? 'Expedition' : label.startsWith('Trail') ? 'Endless Trail' : 'Enchanted Forest');
  const adventureLabel = profile.runs.campaign || profile.unlockedLevel > 1 ? 'Continue Adventure' : 'Play Adventure';
  const nextAdventure = options.nextAdventure ?? `Level ${Number(label)} · ${level.name}`;
  const story = preview
    ? `<section class="story story--home">
      <div class="hero-copy">
        <p class="kicker">${icon('leaf')} ${escape(worldName)}</p>
        <h1 class="hero-title">MIRTHMORA</h1>
        <p class="lore">Match gems, turn gravity, and guide lost creatures home.</p>
        <div class="adventure-prompt"><span>Next puzzle</span><strong>${escape(nextAdventure)}</strong></div>
        <div class="story-actions">${button('play', adventureLabel, { graphic: 'play', tone: 'gold', large: true })}${button('nav', 'World Map', { value: 'map', graphic: 'map', large: true })}</div>
        ${profile.unlockedLevel > TRAIL_UNLOCK_LEVEL ? `<div class="trail-entry">${button('nav', 'Endless Trail', { value: 'trail', graphic: 'trail', large: true })}<span>Choose a path and see how far you can go.</span></div>` : ''}
        <div class="arcade-return">${arcadeLink()}</div>
      </div>
      <div id="lumi-scene" class="hero-lumi" role="img" aria-label="Lumi the magical fox"><img data-cosmetic="${escape(profile.selectedCosmetic)}" src="${artUrl('lumi.webp')}" alt="" /></div>
    </section>`
    : '';
  const ratio = `--board-ratio:${level.cols} / ${level.rows}`;
  if (!preview) {
    // Board-first play screen: compact HUD, the board, a message dock for Lumi and notes, then the controls.
    return `<div class="stage game-stage play-stage" data-world="${escape(level.worldId)}" style="${ratio}"><section class="game-column" aria-label="Game board">
    <h1 class="sr-only">${escape(level.name)}</h1>
    <p class="sr-only" data-goal-announce aria-live="polite"></p>
    ${playHud(label, state, level)}
    <div class="board-area">
      <div class="board-slot">
        <div class="board-frame">
          <div id="board-host" class="board-host" style="${ratio}"></div>
          <div class="special-tip-layer" data-special-tip aria-live="polite"></div>
          ${options.intro ? levelIntro(worldName, level.name, levelText(label), state.objectives) : ''}
        </div>
      </div>
      <div class="board-dock">
        <div class="lumi-guide" data-lumi-guide aria-live="polite">${tutorialMessage ? lumiMessage(tutorialMessage, profile.selectedCosmetic, options) : ''}</div>
        <div class="input-note" data-input-note aria-live="polite"></div>
      </div>
    </div>
    <div class="puzzle-footer">
      <div class="game-control-strip" data-board-tools>${boardControls(profile, state, level, preview, tool, options)}</div>
    </div>
  </section></div>`;
  }
  return `<div class="stage game-stage" data-world="${escape(level.worldId)}">${story}<section class="game-column" aria-label="Preview board">
    <div class="puzzle-hud">
      <div class="board-header" data-board-stats>${boardStats(label, state, level, preview)}</div>
      <div data-objectives>${objectives(state.objectives)}</div>
    </div>
    <div class="board-frame">
      <div id="board-host" class="board-host" style="${ratio}"></div>
      <div class="board-preview"></div>
    </div>
  </section></div>`;
}

/**
 * Level title card shown over the board for a moment when a level starts or resumes, with its goals in plain words.
 * It floats in the board frame, so it never moves the board. Screen readers hear the goals from [data-goal-announce].
 */
function levelIntro(world: string, name: string, number: string, goals: readonly ObjectiveProgress[]): string {
  const items = startGoals(goals);
  return `<div class="level-intro${items.length ? ' level-intro--goals' : ''}" aria-hidden="true">
    <span class="level-intro__world">${icon('leaf')} ${escape(world)}</span>
    <strong class="level-intro__name">${escape(name)}</strong>
    <span class="level-intro__number">${escape(number)}</span>
    ${items.length ? `<ul class="level-intro__goals">${items.map(({ details, text }) => `<li class="level-intro__goal">${objectiveIcon(details)}<span>${escape(text)}</span></li>`).join('')}</ul>` : ''}
  </div>`;
}

/** The "Tap to skip" pill over the bottom of the board while the finale plays (main.ts). */
export function finaleSkip(): string {
  return `<button type="button" class="finale-skip" data-action="skip-finale">${icon('skip')}<span>Tap to skip</span></button>`;
}

/** The ×N combo meter pinned to the top of the board frame during a cascade (main.ts showCombo). */
export function comboMeter(): string {
  return '<div class="combo-meter" aria-hidden="true"><span class="combo-meter__chip"><span class="combo-meter__x">×</span><strong class="combo-meter__count"></strong><span class="combo-meter__label">Combo</span></span></div>';
}

/* How to Play mini-boards: each special card loops a tiny 5 × 5 board in pure CSS (style.css, "mini-boards").
   A finger swipes a gem in, the matched gems slide together into the special, new gems drop in, the finger swipes the
   special and its effect plays. Every gem is an outer piece that moves (its role) around an inner gem that may pop. */
type Cell = readonly [number, number];
type MiniSpecial = 'arrow-row' | 'arrow-column' | 'bomb' | 'butterfly' | 'orb';
interface MiniCard {
  id: string; title: string; caption: string; graphic: string;
  /** Five rows of gem codes (r s g e a o); '.' leaves a cell for a special or a goal tile. */
  rows: readonly string[];
  special: { kind: MiniSpecial; at: Cell; color: GemColor };
  /** The gem the first swipe moves into the special's cell. Without it the special starts on the board. */
  make?: Cell;
  merge?: readonly Cell[];
  /** Gem codes that drop into the merged cells, in the same order. */
  refill?: string;
  /** A second special waiting where the first is swiped (a combo). */
  partner?: { kind: MiniSpecial; color: GemColor };
  /** The swipe that fires the special. */
  fire: Cell;
  /** Seconds after the blast at which a gem at this final cell pops, or undefined when the effect misses it. */
  pop?: (at: Cell, color: GemColor) => number | undefined;
  effect: (fireAt: Cell, popped: Cell[]) => string;
}

const gemCodes: Record<string, GemColor> = { r: 'ruby', s: 'sapphire', g: 'gold', e: 'emerald', a: 'amethyst', o: 'amber' };
const cellVars = ([row, col]: Cell, prefix = '') => `--${prefix}r:${row};--${prefix}c:${col}`;
const same = (a: Cell, b: Cell) => a[0] === b[0] && a[1] === b[1];
const step = (seconds: number) => Math.round(seconds * 100) / 100;

function miniSpecialArt(kind: MiniSpecial): string {
  switch (kind) {
    case 'arrow-row':
    case 'arrow-column': return `<b class="mg__gem"></b><svg class="mg-mark${kind === 'arrow-column' ? ' mg-mark--column' : ''}" viewBox="0 0 24 24"><use href="#mm-arrow"/></svg>`;
    case 'bomb': return '<b class="mg-wobble"><svg class="mg-bomb" viewBox="0 0 24 24"><use href="#mm-bomb"/></svg><i class="mg-fuse"></i></b>';
    case 'butterfly': return '<svg class="mg-wings" viewBox="0 0 36 24"><use href="#mm-wings"/></svg><b class="mg__gem"></b>';
    case 'orb': return '<b class="mg-orb"></b>';
  }
}

const streak = (axis: 'row' | 'column', at: Cell) => `<i class="mm-fx mm-streak mm-streak--${axis}" style="${cellVars(at)}"></i>`
  + (axis === 'row'
    ? [-1, 1].map(side => `<i class="mm-fx mm-bolt" style="${cellVars(at)};--tx:${side * (side < 0 ? at[1] : 4 - at[1])};--ty:0;--rot:${side < 0 ? 180 : 0}deg"><svg viewBox="0 0 24 24"><use href="#mm-chevron"/></svg></i>`)
    : [-1, 1].map(side => `<i class="mm-fx mm-bolt" style="${cellVars(at)};--tx:0;--ty:${side * (side < 0 ? at[0] : 4 - at[0])};--rot:${side < 0 ? -90 : 90}deg"><svg viewBox="0 0 24 24"><use href="#mm-chevron"/></svg></i>`)).join('');

const miniCards: readonly MiniCard[] = [
  {
    id: 'arrow', title: 'Arrow', graphic: 'arrow-row', caption: '4 in a line makes an Arrow. Swipe it to clear its whole row or column.',
    rows: ['segra', 'gaesr', 'oaoor', 'eosge', 'areag'],
    make: [3, 1], merge: [[2, 0], [2, 2], [2, 3]], refill: 'ges',
    special: { kind: 'arrow-row', at: [2, 1], color: 'amber' }, fire: [0, 1],
    pop: ([row, col]) => row === 2 ? step(Math.abs(col - 2) * 0.09) : undefined,
    effect: at => streak('row', at),
  },
  {
    id: 'bomb', title: 'Bomb', graphic: 'bomb', caption: 'A T or L shape makes a Bomb. Swipe it to blast everything around it.',
    rows: ['argso', 'soerg', 'geaer', 'rseoa', 'ogeas'],
    make: [1, 2], merge: [[2, 1], [2, 3], [3, 2], [4, 2]], refill: 'ragr',
    special: { kind: 'bomb', at: [2, 2], color: 'emerald' }, fire: [0, 1],
    pop: ([row, col]) => Math.abs(row - 2) <= 2 && Math.abs(col - 3) <= 2 ? step(Math.max(Math.abs(row - 2), Math.abs(col - 3)) * 0.06) : undefined,
    effect: at => `<i class="mm-fx mm-blast" style="${cellVars(at)}"></i><i class="mm-fx mm-ring" style="${cellVars(at)}"></i><i class="mm-fx mm-area" style="${cellVars(at)}"></i>`,
  },
  {
    id: 'butterfly', title: 'Butterfly', graphic: 'butterfly', caption: 'A square of 4 makes a Butterfly. Swipe it and it flies to your goal.',
    rows: ['gsreo', 'rog.a', 'earag', 'saaor', 'orsge'],
    make: [2, 3], merge: [[2, 1], [3, 1], [3, 2]], refill: 'goe',
    special: { kind: 'butterfly', at: [2, 2], color: 'amethyst' }, fire: [1, 0],
    effect: ([row, col]) => {
      const goal: Cell = [1, 3];
      const [dy, dx] = [goal[0] - row, goal[1] - col];
      return `<i class="mm-fx mm-beam mm-beam--path" style="${cellVars([row, col])};--len:${Math.hypot(dx, dy).toFixed(3)};--a:${(Math.atan2(dy, dx) * 180 / Math.PI).toFixed(1)}deg"></i>`
        + `<i class="mm-goal" style="${cellVars(goal)}"></i><i class="mm-fx mm-sparkle" style="${cellVars(goal)}"></i>`;
    },
  },
  {
    id: 'rainbow', title: 'Rainbow Orb', graphic: 'orb', caption: '5 in a line makes a Rainbow Orb. Swipe it into a gem to clear that whole colour.',
    rows: ['rgear', 'gareo', 'ssoss', 'resga', 'argor'],
    make: [3, 2], merge: [[2, 0], [2, 1], [2, 3], [2, 4]], refill: 'agee',
    special: { kind: 'orb', at: [2, 2], color: 'sapphire' }, fire: [-1, 0],
    pop: ([row, col], color) => color === 'ruby' ? step(0.12 + Math.hypot(row - 1, col - 2) * 0.05) : undefined,
    effect: ([row, col], popped) => popped.map(([toRow, toCol]) => {
      const [dy, dx] = [toRow - row, toCol - col];
      return `<i class="mm-fx mm-beam" style="${cellVars([row, col])};--len:${Math.hypot(dx, dy).toFixed(3)};--a:${(Math.atan2(dy, dx) * 180 / Math.PI).toFixed(1)}deg"></i>`;
    }).join(''),
  },
  {
    id: 'combo', title: 'Mix two specials', graphic: 'specials', caption: 'Swipe two specials together for a giant combo!',
    rows: ['gerag', 'rsage', 'e..rg', 'agesr', 'srgea'],
    special: { kind: 'arrow-row', at: [2, 1], color: 'amber' }, partner: { kind: 'arrow-column', color: 'sapphire' }, fire: [0, 1],
    pop: ([row, col]) => row === 2 || col === 2 ? step((Math.abs(row - 2) + Math.abs(col - 2)) * 0.09) : undefined,
    effect: at => streak('row', at) + streak('column', at),
  },
];

function miniBoard(card: MiniCard): string {
  const { special, make, fire } = card;
  const [row, col] = special.at;
  const target: Cell = [row + fire[0], col + fire[1]];
  const swipe = `--fr:${fire[0]};--fc:${fire[1]}`;
  const made = make ? `--mr:${row - make[0]};--mc:${col - make[1]}` : '';
  const pieces: string[] = [];
  const popped: Cell[] = [];
  const piece = (at: Cell, color: GemColor, role: string, vars: string, end: Cell | undefined) => {
    const delay = end && card.pop?.(end, color);
    if (end && delay !== undefined) popped.push(end);
    const inner = delay !== undefined ? `<b class="mg__gem mg__gem--pop" style="--d:${delay}s"></b>`
      : `<b class="mg__gem${role === 'make' || role === 'merge' ? ' mg__gem--glow' : ''}"></b>`;
    pieces.push(`<i class="mg${role ? ` mg--${role}` : ''}" data-gem="${color}" style="${cellVars(at)}${vars ? `;${vars}` : ''}">${inner}</i>`);
  };
  card.rows.forEach((line, r) => [...line].forEach((code, c) => {
    const color = gemCodes[code];
    const at: Cell = [r, c];
    if (!color) return;
    if (make && same(at, make)) piece(at, color, 'make', made, undefined);
    else if (make && same(at, special.at)) piece(at, color, 'room', made, make);
    else if (card.merge?.some(cell => same(cell, at))) piece(at, color, 'merge', `--gr:${row - r};--gc:${col - c}`, undefined);
    else if (same(at, target)) piece(at, color, 'shift', swipe, special.at);
    else piece(at, color, '', '', at);
  }));
  card.merge?.forEach((at, index) => {
    const shifted = same(at, target);
    piece(at, gemCodes[card.refill?.[index] ?? 'g']!, shifted ? 'refill-shift' : 'refill', shifted ? swipe : '', shifted ? special.at : at);
  });
  const role = card.partner ? 'special-pre' : special.kind === 'butterfly' ? 'fly' : 'special';
  const fly = special.kind === 'butterfly' ? ';--tr:-2;--tc:1' : '';
  pieces.push(`<i class="mg mg-special mg-special--${special.kind} mg--${role}" data-gem="${special.color}" style="${cellVars(special.at)};${swipe}${fly}">${miniSpecialArt(special.kind)}</i>`);
  if (card.partner) pieces.push(`<i class="mg mg-special mg-special--${card.partner.kind} mg--partner" data-gem="${card.partner.color}" style="${cellVars(target)};${swipe}">${miniSpecialArt(card.partner.kind)}</i>`);
  if (make) pieces.push(`<i class="mm-fx mm-flash" style="${cellVars(special.at)}"></i>`);
  const finger = `<i class="mm-finger${make ? '' : ' mm-finger--once'}" style="${cellVars(make ?? special.at, 'a')};${made || '--mr:0;--mc:0'};${cellVars(special.at, 'b')};${swipe}"><svg viewBox="0 0 24 24"><use href="#mm-hand"/></svg></i>`;
  const cue = `<i class="mm-swipe" style="${cellVars(special.at)};${swipe};--rot:${Math.round(Math.atan2(fire[0], fire[1]) * 180 / Math.PI)}deg"><svg viewBox="0 0 24 24"><use href="#mm-chevron"/></svg></i>`;
  return `<div class="mm-mini mm-mini--${card.id}" aria-hidden="true"><div class="mm-mini__layer"><div class="mm-mini__shake">${pieces.join('')}${card.effect(target, popped)}</div>${cue}${finger}</div></div>`;
}

/** Shapes the mini-boards reuse: a double arrow, a round bomb, butterfly wings, a swipe chevron and a pointing hand. */
const miniSprites = `<svg class="mm-sprites" width="0" height="0" aria-hidden="true" focusable="false"><defs>
  <radialGradient id="mm-bomb-shade" cx=".36" cy=".32" r=".78"><stop offset=".42" stop-color="#12061f" stop-opacity="0"/><stop offset="1" stop-color="#12061f" stop-opacity=".62"/></radialGradient>
  <symbol id="mm-arrow" viewBox="0 0 24 24"><g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M2.6 12h18.8M7.4 7.2 2.6 12l4.8 4.8m9.2-9.6 4.8 4.8-4.8 4.8" stroke="#2b1203" stroke-opacity=".6" stroke-width="5.6"/><path d="M2.6 12h18.8M7.4 7.2 2.6 12l4.8 4.8m9.2-9.6 4.8 4.8-4.8 4.8" stroke="#fff6cf" stroke-width="3"/></g></symbol>
  <symbol id="mm-bomb" viewBox="0 0 24 24"><circle cx="11.2" cy="13.6" r="8.6" fill="currentColor"/><circle cx="11.2" cy="13.6" r="8.6" fill="url(#mm-bomb-shade)"/><ellipse cx="8.2" cy="10.2" rx="2.8" ry="1.8" fill="#fff" opacity=".6" transform="rotate(-35 8.2 10.2)"/><rect x="14.6" y="4.4" width="4.2" height="3.6" rx="1" fill="#4b3a60" transform="rotate(45 16.7 6.2)"/><path d="M18.2 4.6c.7-1.6 2-2.3 3.3-1.8" fill="none" stroke="#e0c08f" stroke-width="1.4" stroke-linecap="round"/></symbol>
  <symbol id="mm-wings" viewBox="0 0 36 24"><g stroke="#b45be0" stroke-width=".9"><path d="M17 11C14 4 7 0 3.6 2.2 1 4 3 10 17 11.6Z" fill="#ffd9f6"/><path d="M17 12.6c-7 0-11 3.4-9.4 7.4 1.4 3 6.6.8 9.4-7.4Z" fill="#f3b6ff"/><path d="M19 11c3-7 10-11 13.4-8.8C35 4 33 10 19 11.6Z" fill="#ffd9f6"/><path d="M19 12.6c7 0 11 3.4 9.4 7.4-1.4 3-6.6.8-9.4-7.4Z" fill="#f3b6ff"/></g></symbol>
  <symbol id="mm-chevron" viewBox="0 0 24 24"><path d="m8.5 4.5 7.5 7.5-7.5 7.5" fill="none" stroke="#fff3c4" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="mm-hand" viewBox="0 0 24 24"><path d="M8.6 13.4V4.2a1.7 1.7 0 0 1 3.4 0v6.2l.2-.6a1.6 1.6 0 0 1 3.1.6v.4a1.6 1.6 0 0 1 3.1.4v.5a1.6 1.6 0 0 1 3 .8v3.1c0 4-2.8 6.6-6.6 6.6h-1.4c-2.1 0-3.5-.8-4.8-2.4l-3.6-4.6a1.7 1.7 0 0 1 2.6-2.2Z" fill="#fff8ec" stroke="#2d1742" stroke-width="1.3" stroke-linejoin="round"/></symbol>
</defs></svg>`;

/** How to Play. With reduced motion (OS or in-game setting) every mini-board shows one still frame that explains the swipe. */
export function howToPlayMarkup(still = false): string {
  const row = (graphic: string, title: string, copy: string) => `<li>${icon(graphic)}<div><strong>${title}</strong><p>${copy}</p></div></li>`;
  const cards = miniCards.map(card => `<li class="play-guide__special" data-special-card="${card.id}">${miniBoard(card)}<div><strong>${icon(card.graphic)} ${escape(card.title)}</strong><p>${escape(card.caption)}</p></div></li>`).join('');
  return dialogMarkup('How to Play', 'Puzzle guide', `${miniSprites}<ol class="play-guide${still ? ' play-guide--still' : ''}">
    ${row('swap', 'Make a match', 'Swipe a gem or tap two neighbours. Line up three gems of the same shape in a row or column.')}
    ${cards}
    ${row('deliver', 'Reach the goal', 'Complete each goal above the board before your moves run out. For deliveries, clear a path between the creature and a marked exit.')}
    ${row('spark', 'Turn gravity', 'When Realm Shift is ready, choose a direction. Your next valid match and every cascade from it fall that way.')}
  </ol>`, button('dismiss', 'Back to the board', { tone: 'gold', graphic: 'check' }));
}

/** First-time special tips: Lumi names a special the first time it sits on the board. */
export type TipKind = Special | 'combo';
const tipText: Record<TipKind, string> = {
  'lightning-row': 'An Arrow! Swipe it any way to break the whole row.',
  'lightning-column': 'An Arrow! Swipe it any way to break the whole column.',
  bomb: 'A Bomb! Swipe it to blast everything around it.',
  butterfly: 'A Butterfly! Swipe it and it flies to your goal.',
  rainbow: 'A Rainbow Orb! Swipe it into a gem to clear that whole colour.',
  combo: 'Swipe two specials together for a giant combo!',
};

/** The specials a level's own lesson already teaches, so their first-time tips count as seen. */
export function tipsTaughtBy(lesson: string): TipKind[] {
  const taught: TipKind[] = [];
  if (/\bArrows?\b/.test(lesson)) taught.push('lightning-row', 'lightning-column');
  if (/\bBombs?\b/.test(lesson)) taught.push('bomb');
  if (/\bButterfl(y|ies)\b/.test(lesson)) taught.push('butterfly');
  if (/\bRainbow Orbs?\b/.test(lesson)) taught.push('rainbow');
  if (/\bcombos?\b/i.test(lesson)) taught.push('combo');
  return taught;
}

/** The next tip to show: a special made this move first, then any on the board, then two specials side by side. */
export function nextSpecialTip(board: Board, fresh: readonly number[], unseen: (kind: TipKind) => boolean): { kind: TipKind; cells: Position[] } | undefined {
  const found = board.flatMap((line, row) => line.flatMap((tile, col) => tile?.kind === 'gem' && tile.special ? [{ id: tile.id, kind: tile.special, at: { row, col } }] : []));
  const single = [...found.filter(item => fresh.includes(item.id)), ...found].find(item => unseen(item.kind));
  if (single) return { kind: single.kind, cells: [single.at] };
  if (!unseen('combo')) return undefined;
  for (const item of found) {
    const partner = found.find(other => other.at.row === item.at.row && other.at.col === item.at.col + 1
      || other.at.col === item.at.col && other.at.row === item.at.row + 1);
    if (partner) return { kind: 'combo', cells: [item.at, partner.at] };
  }
  return undefined;
}

export function specialTipMarkup(kind: TipKind, cosmetic: string): string {
  return `<div class="special-tip" data-tip="${kind}"><span class="special-tip__ring"></span>
    <div class="special-tip__bubble"><img class="lumi-avatar" data-cosmetic="${escape(cosmetic)}" src="${artUrl('lumi.webp')}" alt="" />
    <p class="special-tip__copy"><b>Lumi</b> <span data-special-tip-text>${escape(tipText[kind])}</span></p></div></div>`;
}

/** The finale's share of a win: the score gained after the finale event, and the moves the player had left. */
export interface FinaleResult { bonus: number; movesLeft: number }

export function victorySummary({ rating, score, starsEarned, goldEarned, next, finale }: {
  rating?: number; score: number; starsEarned: number; goldEarned: number; next?: string; finale?: FinaleResult;
}): string {
  const bonus = finale?.bonus ? `<p class="victory-finale" data-finale-bonus>${icon('arrow-row')}<span>Finale bonus <strong>+${format(finale.bonus)}</strong></span><span class="victory-finale__moves">${finale.movesLeft} ${finale.movesLeft === 1 ? 'move' : 'moves'} left</span></p>` : '';
  return `${rating === undefined ? '' : stars(rating, 'result-stars')}${bonus}<div class="victory-totals"><span>Score <strong>${format(score)}</strong></span>${starsEarned ? `<span>${icon('star')} <strong>+${starsEarned}</strong> ${starsEarned === 1 ? 'Star' : 'Stars'}</span>` : ''}${goldEarned ? `<span>${icon('coin')} <strong>+${goldEarned}</strong> Gold</span>` : ''}</div>${next ? `<p class="victory-next">Up next <strong>${escape(next)}</strong></p>` : ''}`;
}

function page(
  name: string, label: string, deck: string, html: string, graphic = 'spark', action = '',
): string {
  return `<section class="page"><header class="page-head"><div><p class="kicker">${icon(graphic)} ${escape(label)}</p><h1 class="page-title">${escape(name)}</h1><p class="page-deck">${escape(deck)}</p></div>${action}</header>${html}</section>`;
}

function card(title: string, text: string, graphic: string, action = ''): string {
  return `<article class="card"><span class="card__icon">${icon(graphic)}</span><div class="card__body"><h2 class="card__title">${escape(title)}</h2><p class="card__text">${escape(text)}</p></div>${action ? `<div class="card__action">${action}</div>` : ''}</article>`;
}

export function dailyPage(profile: PlayerProfile): string {
  const daily = dailyForDate();
  const claimable = !Object.hasOwn(profile.claimedRewards, `visit:${daily.date}`);
  const archive = Object.entries(profile.daily).filter(([date]) => date !== daily.date).sort(([a], [b]) => b.localeCompare(a));
  const resume = profile.runs.daily?.dailyDate === daily.date;
  const best = profile.daily[daily.date]?.bestScore;
  return page('Daily Challenge', 'Daily', 'A seeded puzzle each UTC day. Replay for a personal best after the first clear.', `
    <div class="card-grid">
      ${card(daily.name, `${daily.date} · ${best ? `Best ${format(best)} · ` : ''}${daily.reward} Gold on first clear`, 'sun', button('select-daily', resume ? 'Continue puzzle' : 'View puzzle', { value: daily.date, tone: 'gold', graphic: 'play' }))}
      ${card('Daily Gift', `${DAILY_REWARD_GOLD} Gold each day${profile.settings.trackStreaks ? ` · ${profile.dailyReward.currentStreak} day streak` : ''}`, 'chest', button('daily-gift', claimable ? 'Open chest' : 'Gift claimed', { value: daily.date, disabled: !claimable, graphic: claimable ? 'chest' : 'check' }))}
    </div>
    ${archive.length ? `<h2 class="section-heading">Played challenges</h2><div class="card-grid">${archive.map(([date, record]) => card(date, record.completed ? `Best score ${format(record.bestScore)}` : 'First clear still available', 'trophy', button('select-daily', 'Replay', { value: date, graphic: 'play' }))).join('')}</div>` : ''}`, 'sun');
}

export function expeditionPage(profile: PlayerProfile): string {
  const unlocked = profile.unlockedLevel > FOREST_FINALE;
  const featured = featuredExpedition();
  return page('Expeditions', 'Replay', unlocked ? 'Take on three seeded boards in a row and improve your route record.' : 'Complete the Enchanted Forest campaign to unlock seeded three-board routes.',
    `<h2 class="section-heading">Featured route</h2><div class="card-grid">${card(featured.name, featured.description, 'compass',
      button('select-route', 'View route', { value: featured.id, tone: 'gold', disabled: !unlocked, graphic: unlocked ? 'compass' : 'lock' }))}</div>
      <h2 class="section-heading">Route archive</h2><div class="card-grid">${expeditions.map(route => {
        const best = profile.expeditions[route.id];
        const isActive = profile.runs.expedition?.routeId === route.id;
        return card(route.name, `Tier ${route.tier} · ${best ? `Best ${format(best.bestScore)}` : 'Three boards'}`, 'compass',
          button('select-route', isActive ? 'Continue route' : 'View route', { value: route.id, disabled: !unlocked, graphic: unlocked ? 'play' : 'lock' }));
      }).join('')}</div>`, 'compass');
}

export function inventoryPage(profile: PlayerProfile): string {
  return page('Booster Inventory', 'Inventory', 'Choose a booster during play, or buy more with earned Gold.', `<div class="card-grid">${BOOSTER_IDS.map(id => {
    const booster = BOOSTERS[id];
    return card(booster.name, `${profile.inventory[id]} owned · ${booster.description}`, id,
      button('buy-booster', `${booster.price} Gold`, { value: id, graphic: 'coin', disabled: profile.gold < booster.price }));
  }).join('')}</div>`, 'chest');
}

export function achievementsPage(profile: PlayerProfile): string {
  return page('Achievements', 'Player', 'Earn fixed rewards for campaign progress, mastery, and replay milestones.', `<div class="card-grid">${ACHIEVEMENTS.map(item => {
    const progress = profile.achievements[item.id];
    const reward = [`${item.gold} Gold`, item.booster && BOOSTERS[item.booster].name, item.cosmetic && 'Lumi cosmetic'].filter(Boolean).join(' + ');
    const text = progress?.claimed ? 'Claimed' : progress ? 'Claim chest' : 'Locked';
    return card(item.name, `${item.description} Reward: ${reward}.`, 'trophy', button('claim-achievement', text, { value: item.id, graphic: progress?.claimed ? 'check' : progress ? 'chest' : 'lock', disabled: !progress || progress.claimed }));
  }).join('')}</div>`, 'trophy', button('nav', 'Profile', { value: 'profile', graphic: 'player' }));
}

export const cosmeticNames: Record<string, string> = {
  lumi: 'Forest Lumi', 'lumi-firefly': 'Firefly Lumi', 'lumi-default': 'Forest Lumi', 'lumi-classic': 'Forest Lumi', 'lumi-starlight': 'Starlight Lumi',
  'lumi-heartgrove': 'Heartgrove Lumi', 'lumi-traveler': 'Traveler Lumi',
  'lumi-trail-ember': 'Trail Ember', 'lumi-trail-aurora': 'Trail Aurora', 'lumi-trail-crown': 'Trail Crown',
  'lumi-frostlight': 'Frostlight Lumi', 'lumi-tidekeeper': 'Tidekeeper Lumi',
};

export function profilePage(profile: PlayerProfile): string {
  const mastery = Object.values(profile.levels).filter(progress => progress.mastered).length;
  const high = Math.max(0, ...Object.values(profile.levels).map(progress => progress.bestScore));
  const metrics = [
    ['Lifetime Stars', profile.lifetimeStars], ['Levels cleared', Object.keys(profile.levels).length],
    ['Mastered', mastery], ['High score', high],
  ] as const;
  return page('Player Profile', 'MIRTHMORA', 'Your adventure, records, and companion cosmetics stay on this device.',
    `<div class="info-band">${metrics.map(([label, value]) => `<div class="panel"><span class="section-label">${escape(label)}</span><div class="stat-number">${format(value)}</div></div>`).join('')}</div>
    <h2 class="section-heading">Lumi cosmetics</h2><div class="card-grid">${profile.cosmetics.map(id => card(cosmeticNames[id] ?? 'Lumi cosmetic',
      profile.selectedCosmetic === id ? 'Equipped' : 'Unlocked', 'spark', button('equip-cosmetic', profile.selectedCosmetic === id ? 'Equipped' : 'Equip', { value: id, disabled: profile.selectedCosmetic === id, graphic: 'spark' }))).join('')}</div>`,
    'player', button('nav', 'Achievements', { value: 'achievements', graphic: 'trophy' }));
}

const settingLabels: Record<Exclude<keyof Settings, 'quality' | 'musicVolume' | 'soundVolume'>, string> = {
  music: 'Music', sound: 'Sound effects', haptics: 'Haptic feedback', reducedMotion: 'Reduced motion',
  reducedFlashing: 'Reduced flashing', trackStreaks: 'Track optional daily gift streak',
};

export function settingsPage(profile: PlayerProfile): string {
  const volume = (key: 'musicVolume' | 'soundVolume', label: string) =>
    `<label class="setting-row setting-range"><span>${label}</span><input data-setting="${key}" type="range" min="0" max="100" step="1" value="${profile.settings[key]}"></label>`;
  return page('Settings', 'Player', 'Adjust audio, graphics, and accessibility for your device.',
    `<div class="switch-list">${Object.entries(settingLabels).map(([key, label]) => `<label class="setting-row"><span>${escape(label)}</span><input data-setting="${key}" type="checkbox"${profile.settings[key as keyof Settings] === true ? ' checked' : ''}></label>${key === 'music' ? volume('musicVolume', 'Music volume') : key === 'sound' ? volume('soundVolume', 'Sound effects volume') : ''}`).join('')}
      <label class="setting-row"><span>Graphics quality</span><select data-setting="quality"><option value="high"${profile.settings.quality === 'high' ? ' selected' : ''}>High</option><option value="low"${profile.settings.quality === 'low' ? ' selected' : ''}>Low</option></select></label>
      </div><div class="story-actions">${button('settings-back', 'Done', { tone: 'gold', graphic: 'check' })}${arcadeLink()}</div>`, 'gear');
}

export function dialogMarkup(title: string, label: string, body: string, actions: string, options: { result?: boolean; dismiss?: boolean } = {}): string {
  return `<div class="dialog-content${options.result ? ' dialog-result' : ''}">
    <div class="dialog-head"><div><p class="kicker">${icon('spark')} ${escape(label)}</p><h2 class="dialog-title" id="dialog-title">${escape(title)}</h2></div>
      ${options.dismiss !== false ? iconButton('dismiss', 'Close', 'close') : ''}</div>
    ${body}
    ${actions ? `<div class="dialog-actions">${actions}</div>` : ''}
  </div>`;
}

export function modalText(value: string): string {
  return `<p class="dialog-copy">${escape(value)}</p>`;
}
