import type { BoardSnapshot, GemColor, LevelDefinition, ObjectiveDefinition, ObjectiveProgress } from '../core/types';
import { campaignLevels, dailyForDate, expeditions, featuredExpedition, landmarks } from '../levels';
import { ACHIEVEMENTS, BOOSTER_IDS, BOOSTERS, DAILY_REWARD_GOLD } from '../storage';
import type { PlayerProfile, Settings } from '../storage';
import { icon } from './icons';

export type Screen = 'home' | 'game' | 'map' | 'levels' | 'daily' | 'expeditions' | 'inventory' | 'restoration' | 'achievements' | 'settings' | 'profile' | 'editor';
type ButtonOptions = { value?: string | number; graphic?: string; tone?: 'gold' | 'text' | 'danger'; large?: boolean; disabled?: boolean };

export const artUrl = (file: string) => `${import.meta.env.BASE_URL}art/${file}`;
export const arcadeLink = () => import.meta.env.BASE_URL === '/games/mirthmora/'
  ? `<a class="btn btn--text" href="/games/">${icon('back')} Family Arcade</a>` : '';
export const escape = (value: string | number) => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
export const format = (number: number) => number.toLocaleString();

export function button(action: string, text: string, options: ButtonOptions = {}): string {
  return `<button type="button" class="btn${options.tone ? ` btn--${options.tone}` : ''}${options.large ? ' btn--large' : ''}" data-action="${action}"${options.value !== undefined ? ` data-value="${escape(options.value)}"` : ''}${options.disabled ? ' disabled' : ''}>${options.graphic ? icon(options.graphic) : ''}<span>${escape(text)}</span></button>`;
}

export function iconButton(action: string, label: string, graphic: string, extra = ''): string {
  return `<button type="button" class="icon-button ${extra}" data-action="${action}" aria-label="${label}" title="${label}">${icon(graphic)}</button>`;
}

export function stars(rating: number, css = ''): string {
  return `<span class="stars-inline ${css}" aria-label="${rating} of 3 Stars">${[1, 2, 3].map(value => icon('star', value <= rating ? 'earned' : '')).join('')}</span>`;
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
const specials: Record<string, string> = { lightning: 'Lightning Crystals', 'lightning-row': 'Row Lightning', 'lightning-column': 'Column Lightning', butterfly: 'Mystic Butterflies', bomb: 'Nova Bombs', rainbow: 'Rainbow Orbs' };

export function describeObjective(definition: ObjectiveDefinition): { title: string; detail: string; graphic: string; color?: GemColor } {
  switch (definition.kind) {
    case 'collect': return { title: gems[definition.color][0], detail: 'Collect these gems', graphic: 'spark', color: definition.color };
    case 'destroy': return { title: definition.obstacle ? spirits[definition.obstacle] : 'Obstacles', detail: 'Clear the barriers', graphic: definition.obstacle === 'ice' ? 'snow' : 'hammer' };
    case 'score': return { title: 'Target score', detail: 'Build your score', graphic: 'trophy' };
    case 'rescue': return { title: 'Rescue creatures', detail: 'Break the obstacle holding them', graphic: 'rescue' };
    case 'deliver': return { title: 'Reach an exit', detail: 'Guide the creature through its gate', graphic: 'deliver' };
    case 'activate': return { title: definition.special ? specials[definition.special] : 'Activate specials', detail: 'Set off special gems', graphic: 'cross' };
  }
}

export function objectives(items: ObjectiveProgress[], id = ''): string {
  return `<div class="objectives"${id ? ` data-testid="${id}" aria-live="polite"` : ''}>${items.map(({ definition, progress }) => {
    const details = describeObjective(definition);
    const done = progress >= definition.target;
    const symbol = details.color
      ? `<svg class="gem-symbol" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${gems[details.color][1]}"></path></svg>`
      : icon(details.graphic);
    return `<div class="objective-card"><span class="objective-orb"${details.color ? ` data-gem="${details.color}"` : ''}>${symbol}</span><div><div class="objective-name">${details.title}</div><div class="objective-sub">${details.detail}</div></div><span class="progress-counter${done ? ' progress-counter--done' : ''}">${done ? icon('check') : ''} ${format(progress)}/${format(definition.target)}</span></div>`;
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
      <div class="bottomline"${screen === 'home' ? ' aria-hidden="true"' : ''}>${screen === 'home' ? '' : `${icon('tiny')}<span>Match. Unleash. Transform.</span>${icon('tiny')}`}</div>
      <nav class="bottom-mobile" aria-label="Mobile game modes">${primaryNav}${nav('Profile', 'profile', 'player', screen === 'profile')}</nav>
    </div>
    <dialog class="dialog" id="game-dialog" aria-labelledby="dialog-title"></dialog>
    <div class="toast-stack" id="toast-stack" aria-live="polite"></div>`;
}

export function boardStats(levelLabel: string, data: BoardSnapshot, level: LevelDefinition, preview: boolean): string {
  const [, second, third] = level.starThresholds;
  const rating = data.score >= third ? 3 : data.score >= second ? 2 : (data.phase === 'VICTORY' || data.score > 0 && data.score >= level.starThresholds[0]) ? 1 : 0;
  const percent = Math.min(100, Math.max(0, data.score / Math.max(1, third) * 100));
  return `<div class="board-stat"><span class="board-stat__label">Level</span><span class="board-stat__value">${escape(levelLabel)}</span></div>
    <div class="board-stat"><span class="board-stat__label">Moves left</span><span class="board-stat__value" data-testid="moves" data-low="${data.movesRemaining <= 4}">${data.movesRemaining}</span></div>
    <div class="board-stat"><span class="board-stat__label">Score</span><div class="score-line"><span class="board-stat__value" data-testid="score">${format(data.score)}</span>${stars(rating)}</div><div class="thin-progress" aria-hidden="true"><span style="--progress:${percent}%"></span></div></div>
    ${preview ? iconButton('preview-play', 'Play preview level', 'play', 'board-pause') : iconButton('pause', 'Pause', 'pause', 'board-pause')}`;
}

export function boardControls(profile: PlayerProfile, state: BoardSnapshot, level: LevelDefinition, preview: boolean, tool?: string): string {
  const ready = state.energy >= 100 && Boolean(level.realmShift?.length);
  const energy = Math.min(100, state.energy);
  const toolButtons = (['hammer', 'cross', 'swap', 'shuffle', 'rainbow'] as const).map(id => {
    const count = profile.inventory[id];
    return `<button type="button" class="icon-button tool-button" data-action="${preview ? 'inventory' : 'booster'}" data-value="${id}" data-tool="${id}" data-empty="${count === 0}" data-active="${tool === id}" aria-label="${BOOSTERS[id].name}, ${count} available" title="${BOOSTERS[id].name}">${icon(id)}<span class="tool-count">${count}</span></button>`;
  }).join('');
  return `<button class="realm" type="button" data-action="realm" data-ready="${ready}" aria-label="Realm Shift, ${energy} of 100 energy">
      <span class="realm-glyph">${icon(state.queuedShift ?? 'spark')}</span>
      <span class="realm-copy"><span class="realm-top">Realm Shift <span class="realm-energy">${state.queuedShift ? escape(state.queuedShift.toUpperCase()) : `${energy} / 100`}</span></span>
      <span class="thin-progress" style="display:block"><span style="--progress:${energy}%"></span></span></span>
    </button><div class="quick-tools">${toolButtons}${iconButton('inventory', 'Booster inventory', 'chest', 'tool-button')}</div>`;
}

function lumiMessage(message: string, cosmetic: string): string {
  return `<div class="lumi-tip"><img class="lumi-avatar" data-cosmetic="${escape(cosmetic)}" src="${artUrl('lumi.webp')}" alt="" /><div><b>Lumi</b> <span data-lumi-message>${escape(message)}</span></div></div>`;
}

export function gameLayout(profile: PlayerProfile, state: BoardSnapshot, level: LevelDefinition, label: string, preview: boolean, tool?: string, tutorialMessage?: string): string {
  const story = preview
    ? `<section class="story story--home">
      <p class="kicker">${icon('leaf')} Enchanted Forest</p>
      <h1 class="hero-title">MIRTHMORA</h1>
      <p class="slogan">Match. Unleash. Transform.</p>
      <p class="lore">The forest has fallen silent. Turn gravity, free its creatures, and bring the light back.</p>
      <div class="story-actions">${button('play', profile.runs.campaign ? 'Continue Adventure' : 'Play Adventure', { graphic: 'play', tone: 'gold', large: true })}${button('nav', 'World Map', { value: 'map', graphic: 'map', large: true })}</div>
      <div class="arcade-return">${arcadeLink()}</div>
      <div class="story-rule"></div><p class="section-label home-preview-label">Your next objective</p>
      ${objectives(state.objectives)}
      ${lumiMessage('The forest is waiting for you.', profile.selectedCosmetic)}
      <div id="lumi-scene" class="hero-lumi" role="img" aria-label="Lumi the magical fox"><img data-cosmetic="${escape(profile.selectedCosmetic)}" src="${artUrl('lumi.webp')}" alt="" /></div>
    </section>`
    : `<section class="story story--game">
      <p class="kicker">${icon('leaf')} ${escape(label === 'Daily' ? 'Daily Challenge' : label.startsWith('R') ? 'Expedition' : 'Enchanted Forest')}</p>
      <h1 class="game-title">${escape(level.name)}</h1>
      ${level.tutorial?.title && level.tutorial.title.toLowerCase() !== level.name.toLowerCase() ? `<p class="lore">${escape(level.tutorial.title)}</p>` : ''}
      <div class="story-rule"></div><p class="section-label">Objectives</p>
      <div data-objectives>${objectives(state.objectives, 'objectives')}</div>
      ${tutorialMessage ? lumiMessage(tutorialMessage, profile.selectedCosmetic) : ''}
      <div class="story-actions desktop-story-actions">${button('hint', 'Show a move', { graphic: 'hint', tone: 'text' })}</div>
    </section>`;
  return `<div class="stage game-stage">${story}<section class="game-column" aria-label="${preview ? 'Preview board' : 'Game board'}">
    <div class="board-header" data-board-stats>${boardStats(label, state, level, preview)}</div>
    <div class="board-frame">
      <div id="board-host" class="board-host" style="--board-ratio:${level.cols} / ${level.rows}"></div>
      ${preview ? '<div class="board-preview"></div>' : ''}
    </div>
    <div class="game-control-strip" data-board-tools>${boardControls(profile, state, level, preview, tool)}</div>
    <div class="input-note" data-input-note>${preview ? 'An offline match-3 adventure' : button('hint', 'Hint', { graphic: 'hint', tone: 'text' })}</div>
  </section></div>`;
}

function page(
  name: string, label: string, deck: string, html: string, graphic = 'spark', action = '',
): string {
  return `<section class="page"><header class="page-head"><div><p class="kicker">${icon(graphic)} ${escape(label)}</p><h1 class="page-title">${escape(name)}</h1><p class="page-deck">${escape(deck)}</p></div>${action}</header>${html}</section>`;
}

function card(title: string, text: string, graphic: string, action = ''): string {
  return `<article class="card"><span class="card__icon">${icon(graphic)}</span><div class="card__body"><h2 class="card__title">${escape(title)}</h2><p class="card__text">${escape(text)}</p></div>${action ? `<div class="card__action">${action}</div>` : ''}</article>`;
}

const chapters = ['Lantern Hollow', 'Whisperbridge', 'The Crystal Crossing', 'The Turning Glade', 'The Hidden Paths', 'Heartgrove'];

export function mapPage(profile: PlayerProfile, withMap = true): string {
  const map = `<div class="world-map">
    <div id="forest-scene" class="world-scene" aria-hidden="true"></div>
    <div class="world-overlay">
      ${landmarks.map((site, index) => `<button type="button" class="world-marker" style="--x:${[34, 66, 51][index]}%;--y:${[59, 47, 31][index]}%" data-action="landmark" data-value="${site.id}" data-restored="${profile.restored.includes(site.id)}">${icon(profile.restored.includes(site.id) ? 'check' : 'star')} ${escape(site.name)}</button>`).join('')}
      <div class="world-map-caption">${profile.restored.length} / ${landmarks.length} landmarks restored</div>
    </div>
  </div>`;
  const grid = `<div class="chapter-list">${chapters.map((chapter, index) => `<section class="panel"><h2 class="panel-title">${escape(chapter)}</h2><div class="level-grid">${campaignLevels.filter(level => level.chapter === index + 1).map(level => {
    const saved = profile.levels[level.id];
    const locked = level.number > profile.unlockedLevel;
    return `<button type="button" class="level-node" data-action="select-level" data-value="${level.number}" data-current="${level.number === profile.unlockedLevel}" aria-label="Level ${level.number}: ${escape(level.name)}${locked ? ', locked' : ''}"${locked ? ' disabled' : ''}><span>${locked ? icon('lock') : String(level.number).padStart(2, '0')}</span>${saved ? stars(saved.stars) : !locked ? icon('spark') : ''}</button>`;
  }).join('')}</div></section>`).join('')}</div>`;
  return page(withMap ? 'Enchanted Forest' : 'Choose a level', 'Adventure', withMap ? 'Open a trail on the map. Spend earned Stars to bring the forest back to life.' : 'Select a level to see its objectives and your personal record.', (withMap ? map : '') + grid, 'map',
    withMap ? button('nav', 'Levels', { value: 'levels', graphic: 'map' }) : button('nav', 'World Map', { value: 'map', graphic: 'map' }));
}

export function restorationPage(profile: PlayerProfile): string {
  return page('Restore the Forest', 'Adventure', `${profile.stars} Stars available to spend. Your lifetime Star count stays in your profile.`,
    `<div class="card-grid">${landmarks.map(site => {
      const restored = profile.restored.includes(site.id);
      return card(site.name, restored ? site.restoredDescription : site.description, restored ? 'check' : 'leaf', button('landmark', restored ? 'View landmark' : `Restore for ${site.cost} Stars`, { value: site.id, graphic: 'star' }));
    }).join('')}</div>`, 'leaf', button('nav', 'World Map', { value: 'map', graphic: 'map' }));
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
  const unlocked = profile.unlockedLevel > campaignLevels.length;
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
};

export function profilePage(profile: PlayerProfile): string {
  const mastery = Object.values(profile.levels).filter(progress => progress.mastered).length;
  const high = Math.max(0, ...Object.values(profile.levels).map(progress => progress.bestScore));
  const metrics = [
    ['Lifetime Stars', profile.lifetimeStars], ['Levels cleared', Object.keys(profile.levels).length],
    ['Mastered', mastery], ['High score', high],
  ] as const;
  return page('Player Profile', 'MIRTHMORA', 'Your forest, records, and companion cosmetics stay with this device.',
    `<div class="info-band">${metrics.map(([label, value]) => `<div class="panel"><span class="section-label">${escape(label)}</span><div class="stat-number">${format(value)}</div></div>`).join('')}</div>
    <h2 class="section-heading">Lumi cosmetics</h2><div class="card-grid">${profile.cosmetics.map(id => card(cosmeticNames[id] ?? 'Lumi cosmetic',
      profile.selectedCosmetic === id ? 'Equipped' : 'Unlocked', 'spark', button('equip-cosmetic', profile.selectedCosmetic === id ? 'Equipped' : 'Equip', { value: id, disabled: profile.selectedCosmetic === id, graphic: 'spark' }))).join('')}</div>`,
    'player', button('nav', 'Achievements', { value: 'achievements', graphic: 'trophy' }));
}

const settingLabels: Record<Exclude<keyof Settings, 'quality'>, string> = {
  music: 'Music', sound: 'Sound effects', haptics: 'Haptic feedback', reducedMotion: 'Reduced motion',
  reducedFlashing: 'Reduced flashing', trackStreaks: 'Track optional daily gift streak',
};

export function settingsPage(profile: PlayerProfile): string {
  return page('Settings', 'Player', 'Adjust audio, graphics, and accessibility for your device.',
    `<div class="switch-list">${Object.entries(settingLabels).map(([key, label]) => `<label class="setting-row"><span>${escape(label)}</span><input data-setting="${key}" type="checkbox"${profile.settings[key as keyof Settings] === true ? ' checked' : ''}></label>`).join('')}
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
