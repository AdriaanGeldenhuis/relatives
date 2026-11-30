const MahjongGlyphs = (() => {
    const cache = new Map();
    const boardScale = 2.35;
    let ctx;

    function image(name) {
        if (cache.has(name)) return cache.get(name);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 104;
        ctx = canvas.getContext('2d');
        ctx.translate(52, 52);
        const { color } = MahjongLayouts.symbols[name];
        const ink = ctx.createLinearGradient(-30, -32, 33, 35);
        ink.addColorStop(0, color + 'd4');
        ink.addColorStop(.44, color);
        ink.addColorStop(1, color);
        ctx.fillStyle = ink;
        ctx.strokeStyle = color;
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        painters[name](44);
        const source = canvas.toDataURL();
        cache.set(name, source);
        return source;
    }

    function drawCircle(s) {
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.8, 0, Math.PI * 2);
        ctx.fill();
    }

    function drawSquare(s) {
        ctx.fillRect(-s * 0.7, -s * 0.7, s * 1.4, s * 1.4);
    }

    function drawTriangle(s) {
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.9);
        ctx.lineTo(s * 0.85, s * 0.7);
        ctx.lineTo(-s * 0.85, s * 0.7);
        ctx.closePath();
        ctx.fill();
    }

    function drawDiamond(s) {
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.7, 0);
        ctx.lineTo(0, s);
        ctx.lineTo(-s * 0.7, 0);
        ctx.closePath();
        ctx.fill();
    }

    function drawStar(s) {
        ctx.beginPath();
        for (var i = 0; i < 5; i++) {
            var angle = (i * 144 - 90) * Math.PI / 180;
            var r = s * 0.9;
            if (i === 0) ctx.moveTo(Math.cos(angle) * r, Math.sin(angle) * r);
            else ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
        }
        ctx.closePath();
        ctx.fill();
    }

    function drawHeart(s) {
        ctx.beginPath();
        ctx.moveTo(0, s * 0.8);
        ctx.bezierCurveTo(-s, s * 0.2, -s, -s * 0.5, 0, -s * 0.2);
        ctx.bezierCurveTo(s, -s * 0.5, s, s * 0.2, 0, s * 0.8);
        ctx.fill();
    }

    function drawHexagon(s) {
        ctx.beginPath();
        for (var i = 0; i < 6; i++) {
            var angle = (i * 60 - 90) * Math.PI / 180;
            var x = Math.cos(angle) * s * 0.85;
            var y = Math.sin(angle) * s * 0.85;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
    }

    function drawCross(s) {
        ctx.fillRect(-s * 0.25, -s * 0.85, s * 0.5, s * 1.7);
        ctx.fillRect(-s * 0.85, -s * 0.25, s * 1.7, s * 0.5);
    }

    function drawCrescent(s) {
        ctx.beginPath();
        ctx.arc(0, 0, s * .83, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        ctx.arc(s * .39, -s * .23, s * .68, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    // Nature drawings
    function drawSun(s) {
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.5, 0, Math.PI * 2);
        ctx.fill();
        for (var i = 0; i < 8; i++) {
            var angle = i * 45 * Math.PI / 180;
            ctx.beginPath();
            ctx.moveTo(Math.cos(angle) * s * 0.6, Math.sin(angle) * s * 0.6);
            ctx.lineTo(Math.cos(angle) * s * 0.95, Math.sin(angle) * s * 0.95);
            ctx.lineWidth = 3 * boardScale;
            ctx.stroke();
        }
    }

    function drawMoon(s) {
        drawCrescent(s * .88);
        const x = s * .55, y = -s * .35, r = s * .29;
        ctx.beginPath();
        ctx.moveTo(x, y - r);
        ctx.lineTo(x + r * .28, y - r * .29);
        ctx.lineTo(x + r, y);
        ctx.lineTo(x + r * .28, y + r * .29);
        ctx.lineTo(x, y + r);
        ctx.lineTo(x - r * .28, y + r * .29);
        ctx.lineTo(x - r, y);
        ctx.lineTo(x - r * .28, y - r * .29);
        ctx.closePath();
        ctx.fill();
    }

    function drawLeaf(s) {
        ctx.save();
        ctx.rotate(Math.PI / 4);
        ctx.beginPath();
        ctx.moveTo(0, -s * .97);
        ctx.bezierCurveTo(s * .9, -s * .28, s * .52, s * .60, 0, s * .78);
        ctx.bezierCurveTo(-s * .68, s * .35, -s * .61, -s * .33, 0, -s * .97);
        ctx.fill();
        ctx.strokeStyle = '#f7e9bdc9';
        ctx.lineWidth = s * .065;
        ctx.beginPath();
        ctx.moveTo(0, s * .82);
        ctx.quadraticCurveTo(-s * .12, s * .1, 0, -s * .7);
        ctx.moveTo(-s * .03, s * .19);
        ctx.lineTo(s * .3, -s * .12);
        ctx.moveTo(-s * .07, -s * .03);
        ctx.lineTo(-s * .27, -s * .23);
        ctx.stroke();
        ctx.restore();
    }

    function drawFlower(s) {
        for (var i = 0; i < 5; i++) {
            var angle = (i * 72 - 90) * Math.PI / 180;
            ctx.beginPath();
            ctx.ellipse(Math.cos(angle) * s * 0.4, Math.sin(angle) * s * 0.4, s * 0.45, s * 0.3, angle, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.25, 0, Math.PI * 2);
        ctx.fill();
    }

    function drawTree(s) {
        ctx.fillRect(-s * 0.15, s * 0.3, s * 0.3, s * 0.6);
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.9);
        ctx.lineTo(s * 0.7, s * 0.4);
        ctx.lineTo(-s * 0.7, s * 0.4);
        ctx.closePath();
        ctx.fill();
    }

    function drawCloud(s) {
        ctx.beginPath();
        ctx.arc(-s * 0.3, s * 0.1, s * 0.45, 0, Math.PI * 2);
        ctx.arc(s * 0.25, s * 0.1, s * 0.5, 0, Math.PI * 2);
        ctx.arc(0, -s * 0.25, s * 0.4, 0, Math.PI * 2);
        ctx.fill();
    }

    function drawDrop(s) {
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.9);
        ctx.quadraticCurveTo(s * 0.8, s * 0.2, 0, s * 0.9);
        ctx.quadraticCurveTo(-s * 0.8, s * 0.2, 0, -s * 0.9);
        ctx.fill();
    }

    function drawFlame(s) {
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.9);
        ctx.quadraticCurveTo(s * 0.5, -s * 0.3, s * 0.4, s * 0.3);
        ctx.quadraticCurveTo(s * 0.2, s * 0.1, 0, s * 0.9);
        ctx.quadraticCurveTo(-s * 0.2, s * 0.1, -s * 0.4, s * 0.3);
        ctx.quadraticCurveTo(-s * 0.5, -s * 0.3, 0, -s * 0.9);
        ctx.fill();
    }

    function drawSnowflake(s) {
        ctx.lineWidth = 2.5 * boardScale;
        for (var i = 0; i < 6; i++) {
            var angle = i * 60 * Math.PI / 180;
            ctx.save();
            ctx.rotate(angle);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(0, -s * 0.85);
            ctx.moveTo(0, -s * 0.5);
            ctx.lineTo(-s * 0.2, -s * 0.7);
            ctx.moveTo(0, -s * 0.5);
            ctx.lineTo(s * 0.2, -s * 0.7);
            ctx.stroke();
            ctx.restore();
        }
    }

    // Object drawings
    function drawCrown(s) {
        ctx.beginPath();
        ctx.moveTo(-s * 0.8, s * 0.5);
        ctx.lineTo(-s * 0.8, -s * 0.1);
        ctx.lineTo(-s * 0.4, s * 0.2);
        ctx.lineTo(0, -s * 0.7);
        ctx.lineTo(s * 0.4, s * 0.2);
        ctx.lineTo(s * 0.8, -s * 0.1);
        ctx.lineTo(s * 0.8, s * 0.5);
        ctx.closePath();
        ctx.fill();
    }

    function drawBell(s) {
        ctx.beginPath();
        ctx.moveTo(-s * 0.6, s * 0.5);
        ctx.quadraticCurveTo(-s * 0.6, -s * 0.2, 0, -s * 0.7);
        ctx.quadraticCurveTo(s * 0.6, -s * 0.2, s * 0.6, s * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0, s * 0.7, s * 0.2, 0, Math.PI * 2);
        ctx.fill();
    }

    function drawGem(s) {
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.9);
        ctx.lineTo(s * 0.7, -s * 0.3);
        ctx.lineTo(s * 0.5, s * 0.9);
        ctx.lineTo(-s * 0.5, s * 0.9);
        ctx.lineTo(-s * 0.7, -s * 0.3);
        ctx.closePath();
        ctx.fill();
    }

    function drawKey(s) {
        ctx.beginPath();
        ctx.arc(0, -s * 0.5, s * 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f5f0e6';
        ctx.beginPath();
        ctx.arc(0, -s * 0.5, s * 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillRect(-s * 0.12, -s * 0.2, s * 0.24, s * 1.1);
        ctx.fillRect(s * 0.12, s * 0.5, s * 0.25, s * 0.15);
        ctx.fillRect(s * 0.12, s * 0.75, s * 0.18, s * 0.12);
    }

    function drawBolt(s) {
        ctx.beginPath();
        ctx.moveTo(s * 0.2, -s * 0.9);
        ctx.lineTo(-s * 0.3, s * 0.1);
        ctx.lineTo(s * 0.1, s * 0.1);
        ctx.lineTo(-s * 0.2, s * 0.9);
        ctx.lineTo(s * 0.3, -s * 0.1);
        ctx.lineTo(-s * 0.1, -s * 0.1);
        ctx.closePath();
        ctx.fill();
    }

    function drawApple(s) {
        ctx.beginPath();
        ctx.arc(-s * 0.25, s * 0.15, s * 0.55, 0, Math.PI * 2);
        ctx.arc(s * 0.25, s * 0.15, s * 0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#22c55e';
        ctx.fillRect(-s * 0.08, -s * 0.9, s * 0.16, s * 0.4);
    }

    function drawCherry(s) {
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 2 * boardScale;
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.7);
        ctx.quadraticCurveTo(-s * 0.3, -s * 0.3, -s * 0.4, s * 0.2);
        ctx.moveTo(0, -s * 0.7);
        ctx.quadraticCurveTo(s * 0.3, -s * 0.3, s * 0.4, s * 0.2);
        ctx.stroke();
        ctx.fillStyle = ctx.fillStyle;
        ctx.beginPath();
        ctx.arc(-s * 0.4, s * 0.45, s * 0.4, 0, Math.PI * 2);
        ctx.arc(s * 0.4, s * 0.45, s * 0.4, 0, Math.PI * 2);
        ctx.fill();
    }

    function drawGrape(s) {
        var positions = [
            {x: 0, y: -s * 0.5}, {x: -s * 0.35, y: -s * 0.15}, {x: s * 0.35, y: -s * 0.15},
            {x: 0, y: -s * 0.15}, {x: -s * 0.18, y: s * 0.25}, {x: s * 0.18, y: s * 0.25}, {x: 0, y: s * 0.6}
        ];
        positions.forEach(function(p) {
            ctx.beginPath();
            ctx.arc(p.x, p.y, s * 0.28, 0, Math.PI * 2);
            ctx.fill();
        });
    }

    function drawLemon(s) {
        ctx.beginPath();
        ctx.ellipse(0, 0, s * 0.9, s * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(s * 0.75, 0);
        ctx.lineTo(s * 1, -s * 0.15);
        ctx.lineTo(s * 0.85, 0);
        ctx.closePath();
        ctx.fill();
    }

    // Symbol drawings
    function drawPlus(s) {
        ctx.fillRect(-s * 0.2, -s * 0.8, s * 0.4, s * 1.6);
        ctx.fillRect(-s * 0.8, -s * 0.2, s * 1.6, s * 0.4);
    }

    function drawMinus(s) {
        ctx.fillRect(-s * 0.8, -s * 0.2, s * 1.6, s * 0.4);
    }

    function drawMultiply(s) {
        ctx.save();
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-s * 0.18, -s * 0.8, s * 0.36, s * 1.6);
        ctx.fillRect(-s * 0.8, -s * 0.18, s * 1.6, s * 0.36);
        ctx.restore();
    }

    function drawSpiral(s) {
        ctx.lineWidth = 3 * boardScale;
        ctx.beginPath();
        for (var i = 0; i < 720; i += 10) {
            var angle = i * Math.PI / 180;
            var r = s * 0.1 + (i / 720) * s * 0.7;
            var x = Math.cos(angle) * r;
            var y = Math.sin(angle) * r;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
    }

    function drawWave(s) {
        ctx.lineWidth = 4 * boardScale;
        ctx.beginPath();
        ctx.moveTo(-s * 0.9, 0);
        ctx.quadraticCurveTo(-s * 0.45, -s * 0.6, 0, 0);
        ctx.quadraticCurveTo(s * 0.45, s * 0.6, s * 0.9, 0);
        ctx.stroke();
    }

    function drawInfinity(s) {
        ctx.lineWidth = 4 * boardScale;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(s * 0.5, -s * 0.6, s * 0.9, -s * 0.3, s * 0.9, 0);
        ctx.bezierCurveTo(s * 0.9, s * 0.3, s * 0.5, s * 0.6, 0, 0);
        ctx.bezierCurveTo(-s * 0.5, -s * 0.6, -s * 0.9, -s * 0.3, -s * 0.9, 0);
        ctx.bezierCurveTo(-s * 0.9, s * 0.3, -s * 0.5, s * 0.6, 0, 0);
        ctx.stroke();
    }

    function drawTarget(s) {
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.85, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f5f0e6';
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.35, 0, Math.PI * 2);
        ctx.fill();
    }

    function drawEye(s) {
        ctx.beginPath();
        ctx.moveTo(-s * 0.9, 0);
        ctx.quadraticCurveTo(0, -s * 0.7, s * 0.9, 0);
        ctx.quadraticCurveTo(0, s * 0.7, -s * 0.9, 0);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.2, 0, Math.PI * 2);
        ctx.fill();
    }

    const painters = {
        circle: drawCircle, square: drawSquare, triangle: drawTriangle,
        diamond: drawDiamond, star: drawStar, heart: drawHeart,
        hexagon: drawHexagon, cross: drawCross, crescent: drawCrescent,
        sun: drawSun, moon: drawMoon, leaf: drawLeaf,
        flower: drawFlower, tree: drawTree, cloud: drawCloud,
        drop: drawDrop, flame: drawFlame, snowflake: drawSnowflake,
        crown: drawCrown, bell: drawBell, gem: drawGem,
        key: drawKey, bolt: drawBolt, apple: drawApple,
        cherry: drawCherry, grape: drawGrape, lemon: drawLemon,
        plus: drawPlus, minus: drawMinus, multiply: drawMultiply,
        spiral: drawSpiral, wave: drawWave, infinity: drawInfinity,
        target: drawTarget, eye: drawEye,
    };

    return { image };
})();
