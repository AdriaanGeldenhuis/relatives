import { BoardEngine } from '../core/BoardEngine';
import { OBSTACLE_RULES, positionKey, samePosition } from '../core/rules';
import { BOOSTERS, DIRECTIONS, GEM_COLORS, OBSTACLES, SPECIALS } from '../core/types';
import type {
  Booster, Direction, GemColor, LevelDefinition, ObjectiveDefinition,
  ObstacleKind, Position, Special, SpecialTarget, StartingCell,
} from '../core/types';
import { campaignLevels, world } from '../levels';
import { parseLevel, validateLevel } from '../levels/validation';
import { icon } from './icons';
import { describeObjective, escape } from './screens';
import './editor.css';

type Matrix<T> = T[][];
type ObjectiveKind = ObjectiveDefinition['kind'];
type ObjectiveField = 'kind' | 'target' | 'filter';
type EditableLevel = LevelDefinition & { mask: boolean[][]; startingBoard: StartingCell[][] };
type Option = readonly [string, string];

const difficulties = ['tutorial', 'easy', 'medium', 'hard', 'expert'] as const;
const objectiveKinds: Option[] = [
  ['collect', 'Collect gems'], ['destroy', 'Destroy obstacles'], ['score', 'Target score'],
  ['rescue', 'Rescue creatures'], ['deliver', 'Deliver creatures'], ['activate', 'Fire specials'],
];
const specialLabels: Record<Special, string> = {
  'lightning-row': 'Row Arrow', 'lightning-column': 'Column Arrow', butterfly: 'Butterfly', bomb: 'Bomb', rainbow: 'Rainbow Orb',
};
const specialOptions: Option[] = SPECIALS.map((special) => [special, specialLabels[special]] as const);
const obstacleMarks: Record<ObstacleKind, string> = {
  ice: 'I', crate: 'C', stone: 'S', vines: 'V', chain: 'L', treasure: 'T', barrier: 'B',
};
let retainedDraft: EditableLevel | undefined;

function matrix<T>(rows: number, cols: number, getCell: (row: number, col: number) => T): Matrix<T> {
  return Array.from({ length: rows }, (_, row) => Array.from({ length: cols }, (_, col) => getCell(row, col)));
}

function editable(level: LevelDefinition): EditableLevel {
  const clone = structuredClone(level);
  return {
    ...clone,
    mask: clone.mask ?? matrix(clone.rows, clone.cols, () => true),
    startingBoard: clone.startingBoard ?? matrix(clone.rows, clone.cols, () => null),
  };
}

function blankLevel(): EditableLevel {
  return editable({
    id: 'draft-forest-puzzle',
    worldId: world.id,
    name: 'New puzzle',
    rows: 8,
    cols: 8,
    moves: 20,
    seed: 24011,
    colors: [...GEM_COLORS],
    objectives: [{ kind: 'collect', color: 'ruby', target: 14 }],
    starThresholds: [0, 1000, 2500],
    difficulty: 'medium',
  });
}

function title(value: string): string {
  return value.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

function options(items: readonly (string | Option)[], value: string): string {
  return items.map((item) => {
    const [key, label] = typeof item === 'string' ? [item, title(item)] : item;
    return `<option value="${escape(key)}"${key === value ? ' selected' : ''}>${escape(label)}</option>`;
  }).join('');
}

function checked(value: boolean): string {
  return value ? ' checked' : '';
}

function toggle<T>(items: readonly T[], value: T): T[] {
  return items.includes(value) ? items.filter((item) => item !== value) : [...items, value];
}

function togglePosition(items: readonly Position[], at: Position): Position[] {
  return items.some((item) => samePosition(item, at))
    ? items.filter((item) => !samePosition(item, at))
    : [...items, at];
}

function contains(items: readonly Position[] | undefined, at: Position): boolean {
  return items?.some((item) => samePosition(item, at)) ?? false;
}

function defaultObjective(kind: ObjectiveKind, color: GemColor): ObjectiveDefinition {
  switch (kind) {
    case 'collect': return { kind, color, target: 12 };
    case 'score': return { kind, target: 1200 };
    case 'destroy':
    case 'rescue':
    case 'deliver':
    case 'activate': return { kind, target: 1 };
  }
}

function changeFilter(goal: ObjectiveDefinition, filter: string): ObjectiveDefinition {
  switch (goal.kind) {
    case 'collect': return { ...goal, color: filter as GemColor };
    case 'destroy': return filter ? { ...goal, obstacle: filter as ObstacleKind } : { kind: goal.kind, target: goal.target };
    case 'activate': return filter ? { ...goal, special: filter as SpecialTarget } : { kind: goal.kind, target: goal.target };
    case 'deliver':
    case 'rescue': return filter.trim() ? { ...goal, objectId: filter.trim() } : { kind: goal.kind, target: goal.target };
    case 'score': return goal;
  }
}

function inspectBoard(draft: LevelDefinition): string[] {
  const errors = validateLevel(draft);
  if (errors.length) return errors;
  try {
    new BoardEngine(draft);
    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

export function mountEditor(host: HTMLElement, onPlay: (level: LevelDefinition) => void): void {
  let draft = retainedDraft ?? blankLevel();
  let selected: Position = { row: 0, col: 0 };
  let template = '';
  host.innerHTML = `<section class="page level-editor">
    <header class="level-editor__header">
      <div><span class="eyebrow">Developer tools</span><h1>Level editor</h1><p>Author a puzzle, check its opening board, and play it without changing your campaign.</p></div>
      <button type="button" class="btn btn--gold" data-editor-action="play">${icon('play')} <span>Playtest</span></button>
    </header>
    <div class="level-editor__workbench">
      <section class="panel level-editor__panel"><h2 class="panel-title">Board layout</h2>
        <label>Start from a template <select data-editor-field="template"></select></label>
        <p class="level-editor__hint">Select a cell to place tiles, obstacles, exits, and directional spawns.</p>
        <div class="level-editor__cells" data-editor-grid role="group" aria-label="Board layout"></div>
        <div class="level-editor__legend"><span>R · rescue</span><span>◇ · exit</span><span>↧ · spawn</span><span>• · seeded gem</span></div>
        <div class="level-editor__inspector" data-editor-inspector></div>
      </section>
      <section class="panel level-editor__panel" data-editor-rules></section>
    </div>
    <section class="panel level-editor__panel">
      <div class="level-editor__section-heading"><h2 class="panel-title">Objectives</h2><button type="button" class="btn" data-editor-action="add-goal">Add objective</button></div>
      <div class="level-editor__objectives" data-editor-objectives></div>
    </section>
    <section class="panel level-editor__panel">
      <div class="level-editor__section-heading"><h2 class="panel-title">Validate and export</h2>
        <div class="level-editor__buttons"><button type="button" class="btn" data-editor-action="validate">Validate</button>
        <button type="button" class="btn" data-editor-action="export">Export JSON</button>
        <button type="button" class="btn" data-editor-action="download">Download JSON</button></div>
      </div>
      <div class="level-editor__status" data-editor-status aria-live="polite"></div>
      <label>Level JSON <textarea data-editor-json spellcheck="false" rows="8" placeholder="Export the draft or paste a level definition to import."></textarea></label>
      <button type="button" class="btn" data-editor-action="import">Import JSON</button>
    </section>
  </section>`;

  const grid = host.querySelector<HTMLDivElement>('[data-editor-grid]')!;
  const inspector = host.querySelector<HTMLDivElement>('[data-editor-inspector]')!;
  const rules = host.querySelector<HTMLElement>('[data-editor-rules]')!;
  const goals = host.querySelector<HTMLElement>('[data-editor-objectives]')!;
  const status = host.querySelector<HTMLElement>('[data-editor-status]')!;
  const json = host.querySelector<HTMLTextAreaElement>('[data-editor-json]')!;
  const templates = host.querySelector<HTMLSelectElement>('[data-editor-field="template"]')!;

  function showStatus(message: string, errors: readonly string[] = []): void {
    const intro = document.createElement('p');
    intro.textContent = message;
    status.replaceChildren(intro);
    status.dataset.invalid = String(errors.length > 0);
    if (errors.length) {
      const list = document.createElement('ul');
      for (const error of errors) {
        const item = document.createElement('li');
        item.textContent = error;
        list.append(item);
      }
      status.append(list);
    }
  }

  function drawGrid(): void {
    const current = positionKey(selected);
    const blockByCell = new Map(draft.obstacles?.map((item) => [positionKey(item), item]));
    grid.style.gridTemplateColumns = `repeat(${draft.cols}, minmax(0, 1fr))`;
    grid.innerHTML = draft.mask.flatMap((line, row) => line.map((playable, col) => {
      const at = { row, col };
      const key = positionKey(at);
      const tile = draft.startingBoard[row][col];
      const obstacle = blockByCell.get(key);
      const exit = contains(draft.exits, at);
      const spawned = DIRECTIONS.some((direction) => contains(draft.spawns?.[direction], at));
      const color = typeof tile === 'string' ? tile : tile && 'color' in tile ? tile.color : undefined;
      const creature = tile && typeof tile !== 'string' && 'objectId' in tile;
      const description = [
        `Row ${row + 1}, column ${col + 1}`, playable ? color ?? (creature ? 'creature' : 'seeded gem') : 'hole',
        obstacle?.kind, exit ? 'exit' : '', spawned ? 'spawn' : '',
      ].filter(Boolean).join(', ');
      const face = !playable ? '×' : creature ? 'D' : color?.charAt(0).toUpperCase() ?? '•';
      return `<button type="button" class="level-editor__cell" data-editor-cell="${key}" data-playable="${playable}" data-gem="${color ?? ''}" aria-pressed="${current === key}" aria-label="${escape(description)}">${face}
        ${obstacle ? `<span class="level-editor__obstacle">${obstacleMarks[obstacle.kind]}${obstacle.hp ?? ''}</span>` : ''}
        ${exit || spawned || obstacle?.rescueId ? `<span class="level-editor__marker">${exit ? '◇' : ''}${spawned ? '↧' : ''}${obstacle?.rescueId ? 'R' : ''}</span>` : ''}</button>`;
    })).join('');
  }

  function drawInspector(): void {
    const { row, col } = selected;
    const playable = draft.mask[row][col];
    const obstacle = draft.obstacles?.find((item) => samePosition(item, selected));
    const solid = obstacle && !OBSTACLE_RULES[obstacle.kind].sharesCell;
    const tile = draft.startingBoard[row][col];
    const delivery = tile && typeof tile === 'object' && 'objectId' in tile ? tile : undefined;
    const gem = tile && typeof tile === 'object' && 'color' in tile ? tile : undefined;
    const tint = typeof tile === 'string' ? tile : gem?.color;
    const cellTypes: Option[] = [
      ['', 'Seeded gem'], ...GEM_COLORS.map((color) => [color, title(color)] as const), ['delivery', 'Delivery creature'],
    ];
    inspector.innerHTML = `<h3>Row ${row + 1}, column ${col + 1}</h3>
      <label class="level-editor__check"><input type="checkbox" data-editor-field="playable"${checked(playable)}> Playable cell</label>
      ${playable ? `<div class="level-editor__fields">
        <label>Obstacle <select data-editor-field="obstacle">${options([['', 'None'], ...OBSTACLES], obstacle?.kind ?? '')}</select></label>
        <label>Starting tile <select data-editor-field="tile"${solid ? ' disabled' : ''}>${options(cellTypes, delivery ? 'delivery' : tint ?? '')}</select></label>
        ${tint && !solid ? `<label>Special gem <select data-editor-field="special">${options([['', 'None'], ...specialOptions], gem?.special ?? '')}</select></label>` : ''}
        ${delivery ? `<label>Creature ID <input value="${escape(delivery.objectId)}" data-editor-field="delivery-id"></label>` : ''}
        ${obstacle ? `<label>Obstacle layers <input type="number" min="1" max="12" data-editor-field="hp" value="${obstacle.hp ?? OBSTACLE_RULES[obstacle.kind].hp}"></label>
        <label>Rescue creature ID <input placeholder="Optional" value="${escape(obstacle.rescueId ?? '')}" data-editor-field="rescue-id"></label>` : ''}
      </div>
      <label class="level-editor__check"><input type="checkbox" data-editor-field="exit"${checked(contains(draft.exits, selected))}> Delivery exit</label>
      <div class="level-editor__checks" aria-label="Directional spawns">${DIRECTIONS.map((direction) => `<label class="level-editor__check"><input type="checkbox" data-editor-field="spawn-${direction}"${checked(contains(draft.spawns?.[direction], selected))}> ${title(direction)} spawn</label>`).join('')}</div>` : ''}`;
  }

  function drawRules(): void {
    rules.innerHTML = `<h2 class="panel-title">Level rules</h2>
      <div class="level-editor__fields">
        <label>Name <input data-editor-field="name" value="${escape(draft.name)}"></label>
        <label>Level ID <input data-editor-field="id" value="${escape(draft.id)}"></label>
        <label>Rows <input type="number" min="2" max="20" data-editor-field="rows" value="${draft.rows}"></label>
        <label>Columns <input type="number" min="2" max="20" data-editor-field="cols" value="${draft.cols}"></label>
        <label>Move limit <input type="number" min="1" max="200" data-editor-field="moves" value="${draft.moves}"></label>
        <label>Seed <input type="number" min="0" max="4294967295" data-editor-field="seed" value="${draft.seed}"></label>
        <label>Gravity <select data-editor-field="normalGravity">${options(DIRECTIONS, draft.normalGravity ?? 'down')}</select></label>
        <label>Difficulty <select data-editor-field="difficulty">${options(difficulties, draft.difficulty ?? 'medium')}</select></label>
        <label>Two-Star score <input type="number" min="1" data-editor-field="star-1" value="${draft.starThresholds[1]}"></label>
        <label>Three-Star score <input type="number" min="2" data-editor-field="star-2" value="${draft.starThresholds[2]}"></label>
      </div>
      <fieldset><legend>Allowed gems</legend><div class="level-editor__checks">${GEM_COLORS.map((color) => `<label class="level-editor__check"><input type="checkbox" data-editor-field="color-${color}"${checked(draft.colors.includes(color))}> ${title(color)}</label>`).join('')}</div></fieldset>
      <fieldset><legend>Realm Shift</legend><div class="level-editor__checks">${DIRECTIONS.map((direction) => `<label class="level-editor__check"><input type="checkbox" data-editor-field="shift-${direction}"${checked(draft.realmShift?.includes(direction) ?? false)}> ${title(direction)}</label>`).join('')}</div>
        <label>Starting energy <input type="number" min="0" max="100" data-editor-field="initialEnergy" value="${draft.initialEnergy ?? 0}"></label>
      </fieldset>
      <fieldset><legend>Boosters</legend><div class="level-editor__checks">${BOOSTERS.map((booster) => `<label class="level-editor__check"><input type="checkbox" data-editor-field="booster-${booster}"${checked(draft.boosters?.includes(booster) ?? true)}> ${title(booster)}</label>`).join('')}</div></fieldset>`;
  }

  function drawGoals(): void {
    goals.innerHTML = draft.objectives.map((goal, index) => {
      const selectFilter = (items: readonly (string | Option)[], value: string, label: string) =>
        `<label>${label}<select data-goal-field="filter">${options(items, value)}</select></label>`;
      let filter = '';
      switch (goal.kind) {
        case 'collect': filter = selectFilter(GEM_COLORS, goal.color, 'Gem'); break;
        case 'destroy': filter = selectFilter([['', 'Any'], ...OBSTACLES], goal.obstacle ?? '', 'Obstacle'); break;
        case 'activate': filter = selectFilter([['', 'Any'], ['lightning', 'Any Arrow'], ...specialOptions], goal.special ?? '', 'Special'); break;
        case 'rescue':
        case 'deliver': filter = `<label>Creature ID <input data-goal-field="filter" placeholder="Any" value="${escape(goal.objectId ?? '')}"></label>`; break;
      }
      return `<fieldset class="level-editor__goal" data-goal-index="${index}"><legend>Objective ${index + 1}</legend>
        <label>Type <select data-goal-field="kind">${options(objectiveKinds, goal.kind)}</select></label>
        ${filter}<label>Target <input type="number" min="1" data-goal-field="target" value="${goal.target}"></label>
        <button type="button" class="btn btn--text" data-editor-action="remove-goal" aria-label="Remove objective ${index + 1}: ${escape(describeObjective(goal).title)}">Remove</button>
      </fieldset>`;
    }).join('');
  }

  function redraw(): void {
    templates.innerHTML = options([['', 'Blank forest board'], ...campaignLevels.map(
      (level) => [level.id, `${level.number}. ${level.name}`] as const,
    )], template);
    drawGrid();
    drawInspector();
    drawRules();
    drawGoals();
  }

  function resize(key: 'rows' | 'cols', value: number): boolean {
    if (!Number.isSafeInteger(value) || value < 2 || value > 20) {
      rules.querySelector<HTMLInputElement>(`[data-editor-field="${key}"]`)!.value = String(draft[key]);
      showStatus('Board dimensions must be whole numbers from 2 to 20.');
      return false;
    }
    draft[key] = value;
    const within = (at: Position) => at.row < draft.rows && at.col < draft.cols;
    draft.mask = matrix(draft.rows, draft.cols, (row, col) => draft.mask[row]?.[col] ?? true);
    draft.startingBoard = matrix(draft.rows, draft.cols, (row, col) => draft.startingBoard[row]?.[col] ?? null);
    draft.obstacles = draft.obstacles?.filter(within);
    draft.exits = draft.exits?.filter(within);
    DIRECTIONS.forEach((direction) => {
      if (draft.spawns?.[direction]) draft.spawns[direction] = draft.spawns[direction]?.filter(within);
    });
    if (draft.tutorial?.highlight) draft.tutorial.highlight = draft.tutorial.highlight.filter(within);
    selected = within(selected) ? selected : { row: 0, col: 0 };
    drawGrid();
    drawInspector();
    return true;
  }

  function editCell(field: string, input: HTMLInputElement | HTMLSelectElement): boolean {
    const { row, col } = selected;
    const tile = draft.startingBoard[row][col];
    const index = draft.obstacles?.findIndex((item) => samePosition(item, selected)) ?? -1;
    const obstacle = index >= 0 ? draft.obstacles?.[index] : undefined;
    const value = input.value;
    if (field.startsWith('spawn-')) {
      const direction = field.slice(6) as Direction;
      draft.spawns ??= {};
      draft.spawns[direction] = togglePosition(draft.spawns[direction] ?? [], selected);
    } else switch (field) {
      case 'playable':
        draft.mask[row][col] = (input as HTMLInputElement).checked;
        if (!draft.mask[row][col]) {
          draft.startingBoard[row][col] = null;
          const keep = (at: Position) => !samePosition(at, selected);
          draft.obstacles = draft.obstacles?.filter(keep);
          draft.exits = draft.exits?.filter(keep);
          DIRECTIONS.forEach((direction) => {
            if (draft.spawns?.[direction]) draft.spawns[direction] = draft.spawns[direction]?.filter(keep);
          });
          if (draft.tutorial?.highlight) draft.tutorial.highlight = draft.tutorial.highlight.filter(keep);
        }
        break;
      case 'exit': draft.exits = togglePosition(draft.exits ?? [], selected); break;
      case 'tile':
        draft.startingBoard[row][col] = value === 'delivery' ? { objectId: `creature-${row + 1}-${col + 1}` } : (value || null) as StartingCell;
        break;
      case 'special': {
        const color = typeof tile === 'string' ? tile : (tile && 'color' in tile ? tile.color : null);
        if (color) draft.startingBoard[row][col] = value ? { color, special: value as Special } : color;
        break;
      }
      case 'delivery-id':
        if (tile && typeof tile === 'object' && 'objectId' in tile) tile.objectId = value.trim();
        break;
      case 'obstacle':
        draft.obstacles ??= [];
        if (!value && index >= 0) draft.obstacles.splice(index, 1);
        if (value) {
          const kind = value as ObstacleKind;
          const placement = { ...selected, kind, hp: OBSTACLE_RULES[kind].hp, rescueId: obstacle?.rescueId };
          if (index < 0) draft.obstacles.push(placement);
          else draft.obstacles[index] = placement;
          if (!OBSTACLE_RULES[kind].sharesCell) draft.startingBoard[row][col] = null;
        }
        break;
      case 'hp': if (obstacle) obstacle.hp = Number(value); break;
      case 'rescue-id': if (obstacle) obstacle.rescueId = value.trim() || undefined; break;
      default: return false;
    }
    drawGrid();
    if (['obstacle', 'tile', 'playable'].includes(field)) drawInspector();
    return true;
  }

  function retain(): void {
    retainedDraft = draft;
    showStatus('Draft changed. Validate before sharing the level.');
  }

  function selectCell(key: string): void {
    const [row, col] = key.split(':').map(Number);
    selected = { row, col };
    grid.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    grid.querySelector(`[data-editor-cell="${key}"]`)?.setAttribute('aria-pressed', 'true');
    drawInspector();
  }

  host.onchange = (event: Event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) return;
    const value = input.value;
    const goalField = input.dataset.goalField as ObjectiveField | undefined;
    if (goalField) {
      const index = Number(input.closest<HTMLElement>('[data-goal-index]')?.dataset.goalIndex);
      const goal = draft.objectives[index];
      if (!goal) return;
      if (goalField === 'kind') {
        draft.objectives[index] = defaultObjective(value as ObjectiveKind, draft.colors[0] ?? 'ruby');
        drawGoals();
      } else if (goalField === 'target') goal.target = Number(value);
      else draft.objectives[index] = changeFilter(goal, value);
      retain();
      return;
    }
    const field = input.dataset.editorField;
    if (!field) return;
    if (field === 'template') {
      const source = campaignLevels.find((item) => item.id === value);
      template = value;
      if (source) {
        const { id, number: _number, chapter: _chapter, gold: _gold, mastery: _mastery, ...level } = source;
        draft = editable({ ...level, id: `draft-${id}` });
      } else draft = blankLevel();
      selected = { row: 0, col: 0 };
      redraw();
    } else if (field === 'rows' || field === 'cols') {
      if (!resize(field, Number(value))) return;
    } else if (field === 'name' || field === 'id') {
      draft[field] = value.trim();
    } else if (field === 'moves' || field === 'seed' || field === 'initialEnergy') {
      draft[field] = Number(value);
    } else if (field === 'normalGravity') {
      draft.normalGravity = value as Direction;
    } else if (field === 'difficulty') {
      draft.difficulty = value as (typeof difficulties)[number];
    } else if (field === 'star-1' || field === 'star-2') {
      draft.starThresholds[field === 'star-1' ? 1 : 2] = Number(value);
    } else if (field.startsWith('color-')) {
      draft.colors = toggle(draft.colors, field.slice(6) as GemColor);
    } else if (field.startsWith('shift-')) {
      draft.realmShift = toggle(draft.realmShift ?? [], field.slice(6) as Direction);
    } else if (field.startsWith('booster-')) {
      draft.boosters = toggle(draft.boosters ?? BOOSTERS, field.slice(8) as Booster);
    } else if (!editCell(field, input)) {
      return;
    }
    retain();
  };

  host.onclick = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    const cell = event.target.closest<HTMLButtonElement>('[data-editor-cell]');
    if (cell?.dataset.editorCell) {
      selectCell(cell.dataset.editorCell);
      return;
    }
    const control = event.target.closest<HTMLButtonElement>('[data-editor-action]');
    switch (control?.dataset.editorAction) {
      case 'add-goal':
        draft.objectives.push(defaultObjective('collect', draft.colors[0] ?? 'ruby'));
        drawGoals();
        retain();
        break;
      case 'remove-goal': {
        const index = Number(control?.closest<HTMLElement>('[data-goal-index]')?.dataset.goalIndex);
        if (!Number.isInteger(index)) return;
        draft.objectives.splice(index, 1);
        drawGoals();
        retain();
        break;
      }
      case 'validate':
      case 'play':
      case 'export':
      case 'download': {
        const errors = inspectBoard(draft);
        if (errors.length) {
          showStatus('Fix these issues to continue.', errors);
          status.scrollIntoView({ block: 'nearest' });
          return;
        }
        showStatus('Level JSON and opening board are valid.');
        if (control.dataset.editorAction === 'play') onPlay(structuredClone(draft));
        if (control.dataset.editorAction === 'export' || control.dataset.editorAction === 'download') {
          json.value = JSON.stringify(draft, null, 2);
        }
        if (control.dataset.editorAction === 'download') {
          const url = URL.createObjectURL(new Blob([json.value], { type: 'application/json' }));
          const link = document.createElement('a');
          link.href = url;
          link.download = `${draft.id.replace(/[^a-zA-Z0-9_-]/g, '-')}.json`;
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        break;
      }
      case 'import':
        try {
          draft = editable(parseLevel(JSON.parse(json.value)));
          retainedDraft = draft;
          selected = { row: 0, col: 0 };
          template = '';
          redraw();
          showStatus('Level imported. Validate its opening board before playtesting.');
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          showStatus('Unable to import this level.', message.split('\n'));
        }
        break;
    }
  };

  redraw();
  showStatus('Choose a template or edit the draft board.');
}
