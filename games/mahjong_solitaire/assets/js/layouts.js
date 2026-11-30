const MahjongLayouts = (() => {
    const symbols = Object.fromEntries([
        ['circle', '#b34550'], ['square', '#335887'], ['triangle', '#267459'], ['diamond', '#744783'],
        ['star', '#a45e24'], ['heart', '#b94c73'], ['hexagon', '#725243'], ['cross', '#2b766c'], ['crescent', '#475888'],
        ['sun', '#a75c1e'], ['moon', '#514778'], ['leaf', '#257255'], ['flower', '#b3426d'], ['tree', '#32675c'],
        ['cloud', '#3f789b'], ['drop', '#356799'], ['flame', '#b04a33'], ['snowflake', '#307991'],
        ['crown', '#a86525'], ['bell', '#9e7032'], ['gem', '#7658a0'], ['key', '#756243'], ['bolt', '#a46f1b'],
        ['apple', '#aa3b42'], ['cherry', '#aa4662'], ['grape', '#725293'], ['lemon', '#81701e'],
        ['plus', '#297d74'], ['minus', '#a3485a'], ['multiply', '#6e5088'], ['spiral', '#297785'],
        ['wave', '#2c6590'], ['infinity', '#5a598e'], ['target', '#b7444f'], ['eye', '#376284']
    ].map(([name, color]) => [name, { name, color }]));

    const layouts = {
        simple: {
            name: 'Easy',
            levels: [[180, Infinity, Infinity], [150, Infinity, Infinity], [120, Infinity, Infinity]],
            layers: [[5, 4, 0, 0], [4, 3, .5, .5], [2, 2, 1.5, 1]],
            symbols: ['circle', 'square', 'triangle', 'star', 'heart', 'diamond']
        },
        medium: {
            name: 'Medium',
            levels: [[240, 50, Infinity], [210, 30, Infinity], [180, 20, Infinity]],
            layers: [[6, 6, 0, 0], [5, 4, .5, 1], [4, 3, 1, 1.5], [2, 2, 2, 2]],
            symbols: ['sun', 'moon', 'leaf', 'flower', 'cloud', 'drop', 'flame', 'snowflake', 'crown', 'bell', 'gem', 'bolt']
        },
        turtle: {
            name: 'Classic',
            levels: [[600, 10, 5], [480, 5, 3], [360, 3, 2]],
            layers: [[9, 8, 0, 0], [8, 5, .5, 1.5], [6, 4, 1.5, 2], [4, 2, 2.5, 3]],
            symbols: Object.keys(symbols)
        }
    };

    function getLayout(id = 'simple', level = 1) {
        const key = Object.hasOwn(layouts, id) ? id : 'simple';
        const layout = layouts[key];
        const currentLevel = Math.max(1, Math.min(layout.levels.length, Number.isInteger(level) ? level : 1));
        const [seconds, hints, shuffles] = layout.levels[currentLevel - 1];
        const positions = [];
        layout.layers.forEach(([cols, rows, left, top], z) => {
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) positions.push({ id: positions.length, x: x + left, y: y + top, z });
            }
        });
        return { key, name: layout.name, positions, symbols: layout.symbols, currentLevel, maxLevels: layout.levels.length,
            limit: seconds * 1000, hints, shuffles };
    }

    return { getLayout, symbols };
})();
