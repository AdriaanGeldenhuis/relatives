import type { BoardSnapshot, Direction, GemColor, LevelDefinition, ObjectiveDefinition, ObjectiveProgress } from '../core/types';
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
const specials: Record<string, string> = { lightning: 'Lightning Crystals', 'lightning-row': 'Row Lightning', 'lightning-column': 'Column Lightning', butterfly: 'Mystic Butterflies', bomb: 'Nova Bombs', rainbow: 'Rainbow Orbs' };

export function describeObjective(definition: ObjectiveDefinition): { title: string; detail: string; graphic: string; color?: GemColor } {
  switch (definition.kind) {
    case 'collect': return { title: `Collect ${gems[definition.color][0]}`, detail: 'Match these gems', graphic: 'spark', color: definition.color };
    case 'destroy': return { title: `Clear ${definition.obstacle ? spirits[definition.obstacle] : 'Obstacles'}`, detail: 'Break every layer', graphic: definition.obstacle === 'ice' ? 'snow' : 'hammer' };
    case 'score': return { title: 'Earn points', detail: 'Make matches and cascades', graphic: 'trophy' };
    case 'rescue': return { title: definition.objectId ? `Rescue the ${creatureName(definition.objectId)}` : 'Rescue creatures', detail: 'Break the obstacle holding them', graphic: 'rescue' };
    case 'deliver': return { title: definition.objectId ? `Guide the ${creatureName(definition.objectId)} to an exit` : 'Guide creatures to an exit', detail: 'Guide the creature through its gate', graphic: 'deliver' };
    case 'activate': return { title: definition.special ? `Activate ${specials[definition.special]}` : 'Activate specials', detail: 'Set off special gems', graphic: 'cross' };
  }
}

function objectiveIcon(details: ReturnType<typeof describeObjective>): string {
  const symbol = details.color
    ? `<svg class="gem-symbol" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${gems[details.color][1]}"></path></svg>`
    : icon(details.graphic);
  return `<span class="objective-orb"${details.color ? ` data-gem="${details.color}"` : ''}>${symbol}</span>`;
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

function moveCount(data: BoardSnapshot): string {
  return `<div class="move-count" data-move-count aria-live="polite" aria-atomic="true"><strong data-testid="moves" data-low="${data.movesRemaining <= 4}">${data.movesRemaining}</strong> <span class="move-unit">${data.movesRemaining === 1 ? 'move' : 'moves'}<span class="move-left"> left</span></span></div>`;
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
    ${playHud(label, state, level)}
    <div class="board-area">
      <div class="board-slot">
        <div class="board-frame">
          <div id="board-host" class="board-host" style="${ratio}"></div>
          ${options.intro ? levelIntro(worldName, level.name, levelText(label)) : ''}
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

/** Level title card shown over the board for a moment when a level starts or resumes. */
function levelIntro(world: string, name: string, number: string): string {
  return `<div class="level-intro" aria-hidden="true">
    <span class="level-intro__world">${icon('leaf')} ${escape(world)}</span>
    <strong class="level-intro__name">${escape(name)}</strong>
    <span class="level-intro__number">${escape(number)}</span>
  </div>`;
}

export function howToPlayMarkup(): string {
  const rules = [
    ['swap', 'Make a match', 'Swipe a gem or tap two neighbors. Line up three gems of the same shape in a row or column.'],
    ['cross', 'Create specials', 'Match four in a line for Lightning, four in a square for a Butterfly, a T or L for a Bomb, or five in a line for a Rainbow Orb. Swap two specials together to combine them.'],
    ['deliver', 'Reach the goal', 'Complete each goal above the board before your moves run out. For deliveries, clear a path between the creature and a marked exit.'],
    ['spark', 'Turn gravity', 'When Realm Shift is ready, choose a direction. Your next valid match and every cascade from it fall that way.'],
  ];
  return dialogMarkup('How to Play', 'Puzzle guide', `<ol class="play-guide">${rules.map(([graphic, title, copy]) => `<li>${icon(graphic)}<div><strong>${title}</strong><p>${copy}</p></div></li>`).join('')}</ol>`,
    button('dismiss', 'Back to the board', { tone: 'gold', graphic: 'check' }));
}

export function victorySummary({ rating, score, starsEarned, goldEarned, next }: {
  rating?: number; score: number; starsEarned: number; goldEarned: number; next?: string;
}): string {
  return `${rating === undefined ? '' : stars(rating, 'result-stars')}<div class="victory-totals"><span>Score <strong>${format(score)}</strong></span>${starsEarned ? `<span>${icon('star')} <strong>+${starsEarned}</strong> ${starsEarned === 1 ? 'Star' : 'Stars'}</span>` : ''}${goldEarned ? `<span>${icon('coin')} <strong>+${goldEarned}</strong> Gold</span>` : ''}</div>${next ? `<p class="victory-next">Up next <strong>${escape(next)}</strong></p>` : ''}`;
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
