/* =============================================
   BLOCKFORGE - Piece Definitions & Bag System
   ============================================= */

var BlockPieces = (function() {
    'use strict';

    const SHAPES = JSON.parse(document.getElementById('forge-shapes').textContent);
    const COLORS = { I: '#55d9ee', O: '#ffd46c', T: '#bd91fc', S: '#83e592', Z: '#ff797e', J: '#7499fc', L: '#ff9b57' };

    // Wall kick data (SRS)
    var WALL_KICKS = {
        normal: [
            [[0,0],[-1,0],[-1,1],[0,-2],[-1,-2]],
            [[0,0],[1,0],[1,-1],[0,2],[1,2]],
            [[0,0],[1,0],[1,1],[0,-2],[1,-2]],
            [[0,0],[-1,0],[-1,-1],[0,2],[-1,2]]
        ],
        I: [
            [[0,0],[-2,0],[1,0],[-2,-1],[1,2]],
            [[0,0],[2,0],[-1,0],[2,1],[-1,-2]],
            [[0,0],[-1,0],[2,0],[-1,2],[2,-1]],
            [[0,0],[1,0],[-2,0],[1,-2],[-2,1]]
        ]
    };

    var PIECE_NAMES = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

    // Seeded RNG (mulberry32)
    function createRNG(seed) {
        var state = seed;
        return function() {
            state |= 0;
            state = state + 0x6D2B79F5 | 0;
            var t = Math.imul(state ^ (state >>> 15), 1 | state);
            t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    // 7-bag randomizer
    function createBag(rng) {
        var bag = [];

        function refill() {
            var pieces = PIECE_NAMES.slice();
            for (var i = pieces.length - 1; i > 0; i--) {
                var j = Math.floor(rng() * (i + 1));
                var tmp = pieces[i];
                pieces[i] = pieces[j];
                pieces[j] = tmp;
            }
            bag = bag.concat(pieces);
        }

        function next() {
            if (bag.length < 7) {
                refill();
            }
            return bag.shift();
        }

        function peek(count) {
            while (bag.length < count + 7) {
                refill();
            }
            return bag.slice(0, count);
        }

        refill();

        return {
            next: next,
            peek: peek
        };
    }

    // Create a piece instance
    function createPiece(name) {
        return { name, rotation: 0, x: 0, y: 0 };
    }

    function getShape(name, rotation) {
        return SHAPES[name][rotation % 4];
    }

    function getKicks(name, fromRot, toRot) {
        var kickTable = name === 'I' ? WALL_KICKS.I : WALL_KICKS.normal;
        return kickTable[fromRot];
    }

    function getColor(name) {
        return COLORS[name];
    }

    function hashSeed(str) {
        var hash = 0;
        for (var i = 0; i < str.length; i++) {
            var chr = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + chr;
            hash |= 0;
        }
        return Math.abs(hash);
    }

    return {
        SHAPES: SHAPES,
        PIECE_NAMES: PIECE_NAMES,
        createRNG: createRNG,
        createBag: createBag,
        createPiece: createPiece,
        getShape: getShape,
        getKicks: getKicks,
        getColor: getColor,
        hashSeed: hashSeed
    };
})();
