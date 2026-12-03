import './trail.css';
import { BoardEngine } from '../core/BoardEngine';
import type { BoardSnapshot } from '../core/types';
import { getTrailBoard, TRAIL_MILESTONES, TRAIL_UNLOCK_LEVEL, trailChoices } from '../levels/trail';
import type { TrailBoard } from '../levels/trail';
import type { PlayerProfile } from '../storage';
import { icon } from './icons';
import { showBoardPreview } from './preview';
import { button, describeObjective, escape, format } from './screens';

const difficulties = ['Gentle', 'Winding', 'Wild'];

function boardCard(board: TrailBoard, checkpoint?: BoardSnapshot): string {
  const { level, tier, trial } = board;
  const moves = checkpoint ? checkpoint.movesRemaining : level.moves;
  const goals = checkpoint?.objectives ?? level.objectives.map(definition => ({ definition, progress: 0 }));
  return `<article class="trail-board" data-testid="trail-board" aria-labelledby="${escape(level.id)}-title">
    <div class="trail-board__header">
      <h3 id="${escape(level.id)}-title">${escape(level.name)}</h3>
      <p>${trial ? 'Trial' : difficulties[tier - 1]} · ${moves} ${checkpoint ? 'moves left' : 'moves'}</p>
      ${level.exits?.length ? `<p>Falls ${escape(checkpoint?.queuedShift ?? level.normalGravity ?? 'down')}${level.realmShift?.length ? ' · Realm Shift' : ''}</p>` : ''}
    </div>
    <div data-trail-preview="${escape(level.id)}" class="trail-board__preview" style="--board-ratio:${level.cols} / ${level.rows}" aria-hidden="true"></div>
    <ul class="trail-goals" aria-label="Board goals">
      ${goals.map(({ definition, progress }) => {
        const goal = describeObjective(definition);
        const complete = progress >= definition.target;
        return `<li data-complete="${complete}">${icon(complete ? 'check' : goal.graphic)}<span>${escape(goal.title)}</span><strong>${checkpoint ? `${format(Math.min(progress, definition.target))}/` : ''}${format(definition.target)}</strong></li>`;
      }).join('')}
    </ul>
    ${checkpoint
      ? button('trail-resume', 'Resume board', { tone: 'gold', graphic: 'play' })
      : button('trail-choose', 'Choose board', { tone: 'gold', graphic: 'play', value: level.id })}
  </article>`;
}

export function trailPage(profile: PlayerProfile): string {
  const { active, records } = profile.trail;
  const unlocked = profile.unlockedLevel > TRAIL_UNLOCK_LEVEL;
  const saved = profile.runs.trail;
  const savedBoard = saved && getTrailBoard(saved.levelId);
  const stage = (active?.stagesCleared ?? 0) + 1;
  const choices = active && !saved ? trailChoices(active) : [];
  const intro = unlocked
    ? 'Keep clearing boards to see how far you can go. Each stage offers two paths, each with its own moves.'
    : 'Clear level 10 in Enchanted Forest to unlock Endless Trail.';
  const run = !unlocked
    ? button('nav', 'World Map', { value: 'map', graphic: 'map', tone: 'gold' })
    : !active
      ? button('trail-start', records.length ? 'Start a new Trail' : 'Start Endless Trail', { tone: 'gold', graphic: 'play', large: true })
      : '';
  return `<section class="page trail-page">
    <header class="trail-hero">
      <div class="trail-hero__copy"><h1 class="page-title">Endless Trail</h1>
        <p>${active ? `<strong data-testid="trail-stage">Stage ${stage}</strong> · ${format(active.score)} run score` : intro}</p>
        ${run}
      </div>
    </header>
    ${active ? `<section class="trail-route" aria-labelledby="trail-route-title">
      <h2 id="trail-route-title">${saved ? 'Your saved board' : stage % 5 === 0 ? 'Choose a trial' : 'Choose your path'}</h2>
      <div class="trail-choices">
        ${saved && savedBoard ? boardCard(savedBoard, saved.snapshot) : choices.map(choice => boardCard(choice)).join('')}
      </div>
    </section>` : ''}
    <div class="trail-extra">
      <section class="trail-panel" aria-labelledby="trail-rewards-title">
        <h2 id="trail-rewards-title">Lumi rewards</h2>
        <ul class="trail-milestones">${TRAIL_MILESTONES.map(({ stage, id, name }) => {
          const earned = profile.cosmetics.includes(id);
          return `<li data-earned="${earned}">${icon(earned ? 'check' : 'star')}<span><strong>${name}</strong><small>${earned ? 'Unlocked' : `Clear stage ${stage}`}</small></span></li>`;
        }).join('')}</ul>
      </section>
      <section class="trail-panel" aria-labelledby="trail-records-title">
        <h2 id="trail-records-title">Personal best runs</h2>
        ${records.length ? `<table class="trail-records" data-testid="trail-records">
          <thead><tr><th scope="col">Rank</th><th scope="col">Stages cleared</th><th scope="col">Score</th></tr></thead>
          <tbody>${records.slice(0, 10).map((record, index) => `<tr><td>${index + 1}</td><td>${format(record.stagesCleared)}</td><td>${format(record.score)}</td></tr>`).join('')}</tbody>
        </table>` : '<p>Finished runs appear here, ranked by stages cleared and then score.</p>'}
      </section>
    </div>
  </section>`;
}

export function mountTrailPreviews(container: Element, profile: PlayerProfile): void {
  const saved = profile.runs.trail;
  for (const host of container.querySelectorAll<HTMLElement>('[data-trail-preview]')) {
    const levelId = host.dataset.trailPreview;
    const board = levelId && getTrailBoard(levelId);
    if (!board) continue;
    const { level } = board;
    const snapshot = saved?.levelId === levelId ? saved.snapshot : new BoardEngine(level).getSnapshot();
    showBoardPreview(host, snapshot, level);
  }
}
