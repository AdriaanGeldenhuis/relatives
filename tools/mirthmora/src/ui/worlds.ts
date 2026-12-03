import { campaignLevels, getWorld, worlds } from '../levels';
import type { LandmarkDefinition, WorldDefinition, WorldId } from '../levels';
import type { PlayerProfile } from '../storage';
import { restorationArtwork, worldArtwork, worldForLevel, worldLandmarks, worldPresentation } from '../world/presentation';
import { icon } from './icons';
import { button, escape, stars } from './screens';
import './worlds.css';

function worldNav(profile: PlayerProfile, current: WorldId): string {
  return `<nav class="world-nav" aria-label="Adventure worlds">${worlds.map(world => {
    const visual = worldPresentation[world.id];
    const unlocked = profile.unlockedLevel >= world.firstLevel;
    const selected = current === world.id;
    const detail = unlocked ? `Levels ${world.firstLevel}–${world.lastLevel}` : `Unlocks after level ${world.firstLevel - 1}`;
    return `<button type="button" class="world-tab" data-action="world" data-value="${world.id}"${selected ? ' aria-current="page"' : ''}${unlocked ? '' : ' disabled'} style="--world-light:${visual.tint}">
      <span class="world-tab-symbol">${icon(unlocked ? visual.graphic : 'lock')}</span><span><strong>${escape(world.name)}</strong><small>${detail}</small></span>
    </button>`;
  }).join('')}</nav>`;
}

function worldPage(profile: PlayerProfile, world: WorldDefinition, title: string, summary: string, body: string, action: string): string {
  const visual = worldPresentation[world.id];
  return `<section class="page adventure-page" data-world="${world.id}" style="--world-light:${visual.tint}">
    <header class="page-head"><div><p class="kicker">${icon(visual.graphic)} Adventure</p><h1 class="page-title">${escape(title)}</h1><p class="page-deck">${escape(summary)}</p></div>${action}</header>
    ${worldNav(profile, world.id)}${body}</section>`;
}

export function mapPage(profile: PlayerProfile, withMap = true, requested = worldForLevel(profile.unlockedLevel)): string {
  const world = getWorld(requested)!;
  const visual = worldPresentation[world.id];
  const sites = worldLandmarks(world.id);
  const restoredCount = sites.filter(site => profile.restored.includes(site.id)).length;
  const map = withMap ? `<div class="world-map" data-world="${world.id}" style="--world-art:url('${worldArtwork(world.id)}')">
    <div id="forest-scene" class="world-scene" aria-hidden="true"></div>
    <div class="world-overlay">${sites.map((site, index) => {
      const [x, y] = visual.markers[index]!;
      const restored = profile.restored.includes(site.id);
      const unlocked = profile.unlockedLevel > site.level;
      return `<button type="button" class="world-marker" style="--x:${x}%;--y:${y}%" data-action="landmark" data-value="${site.id}" data-restored="${restored}">${icon(restored ? 'check' : unlocked ? 'star' : 'lock')} ${escape(site.name)}</button>`;
    }).join('')}
      <div class="world-map-caption">${restoredCount} / ${sites.length} landmarks restored</div>
    </div></div>` : '';
  const grid = `<div class="chapter-list">${world.chapters.map(chapter => `<section class="panel adventure-chapter"><h2 class="panel-title">${escape(chapter.name)}</h2><p>${escape(chapter.focus)}</p><div class="level-grid">${campaignLevels.filter(level => level.worldId === world.id && level.chapter === chapter.number).map(level => {
    const saved = profile.levels[level.id];
    const locked = level.number > profile.unlockedLevel;
    return `<button type="button" class="level-node" data-action="select-level" data-value="${level.number}" data-current="${level.number === profile.unlockedLevel}" aria-label="Level ${level.number}, ${escape(level.name)}${locked ? ', locked' : ''}"${locked ? ' disabled' : ''}><span>${locked ? icon('lock') : String(level.number).padStart(2, '0')}</span>${saved ? stars(saved.stars) : !locked ? icon('spark') : ''}</button>`;
  }).join('')}</div></section>`).join('')}</div>`;
  return worldPage(profile, world, withMap ? world.name : `Choose a level · ${world.name}`, visual.summary, map + grid,
    button('nav', withMap ? 'Levels' : 'World Map', { value: withMap ? 'levels' : 'map', graphic: 'map' }));
}

export function landmarkScene(site: LandmarkDefinition, restored: boolean, reveal = false): string {
  const index = worldLandmarks(site.worldId).findIndex(candidate => candidate.id === site.id);
  const current = restorationArtwork(site.worldId, index, restored);
  const alt = `${site.name} ${restored ? 'after' : 'before'} restoration`;
  const before = reveal && restored ? `<img class="landmark-before" src="${restorationArtwork(site.worldId, index, false)}" alt="" aria-hidden="true">` : '';
  return `<figure class="landmark-scene" data-restored="${restored}" style="--world-light:${worldPresentation[site.worldId].tint}"><img src="${current}" alt="${escape(alt)}" width="512" height="512">${before}</figure>`;
}

export function restorationPage(profile: PlayerProfile, requested = worldForLevel(profile.unlockedLevel)): string {
  const world = getWorld(requested)!;
  const cards = worldLandmarks(world.id).map(site => {
    const restored = profile.restored.includes(site.id);
    const unlocked = profile.unlockedLevel > site.level;
    const text = restored ? site.restoredDescription : site.description;
    const label = restored ? 'View landmark' : unlocked ? `Restore for ${site.cost} Stars` : `Complete level ${site.level}`;
    return `<article class="card restoration-card">${landmarkScene(site, restored)}<div class="card__body"><h2 class="card__title">${escape(site.name)}</h2><p class="card__text">${escape(text)}</p></div><div class="card__action">${button('landmark', label, { value: site.id, graphic: restored ? 'check' : unlocked ? 'star' : 'lock' })}</div></article>`;
  }).join('');
  return worldPage(profile, world, `Restore ${world.name}`, `${profile.stars} Stars available to spend. Restore landmarks as you complete their levels.`,
    `<div class="card-grid restoration-grid">${cards}</div>`, button('nav', 'World Map', { value: 'map', graphic: 'map' }));
}
