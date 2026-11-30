'use strict';

(() => {
    const { VIEW_HEIGHT, groundAt, puffPosition } = Rumblejack;
    const colors = {
        fernfall: {
            sky: '#362762', horizon: '#a7e6ca', sun: '#ffce8c', haze: '#f6d992',
            ridges: ['#747aa1', '#53798b', '#3e6979'], details: '#2a565d',
            soil: '#3f645d', deep: '#202937', rim: '#b6e579', edge: '#4e9b72', stone: '#709b7a',
        },
        emberglass: {
            sky: '#2d2047', horizon: '#db8f7d', sun: '#ffd794', haze: '#e9909d',
            ridges: ['#82556f', '#704662', '#563a59'], details: '#49324e',
            soil: '#6c475d', deep: '#2c233c', rim: '#ffd390', edge: '#c87878', stone: '#a77480',
        },
        cloudcap: {
            sky: '#464083', horizon: '#ffd0a4', sun: '#ffe0a3', haze: '#ffd5bb',
            ridges: ['#b17da1', '#927bb2', '#766b9e'], details: '#65558d',
            soil: '#685d94', deep: '#312846', rim: '#c8f2cc', edge: '#7ba8a2', stone: '#998cbb',
        },
    };

    function random(index, offset = 0) {
        const value = Math.sin(index * 78.233 + offset * 41.37) * 43758.5453;
        return value - Math.floor(value);
    }

    function ellipse(ctx, x, y, rx, ry, fill, rotation = 0) {
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
    }

    function poly(ctx, points, color) {
        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        for (let index = 1; index < points.length; index++) ctx.lineTo(...points[index]);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
    }

    function line(ctx, points, color, width) {
        ctx.beginPath();
        ctx.moveTo(...points[0]);
        for (let index = 1; index < points.length; index++) ctx.lineTo(...points[index]);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
    }

    function box(ctx, x, y, width, height, radius, fill) {
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, radius);
        ctx.fillStyle = fill;
        ctx.fill();
    }

    function cloud(ctx, x, y, scale, color) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(scale, scale);
        ctx.beginPath();
        ctx.moveTo(-99, 12);
        ctx.bezierCurveTo(-96, -4, -68, -11, -48, -6);
        ctx.bezierCurveTo(-47, -41, 11, -47, 31, -16);
        ctx.bezierCurveTo(51, -32, 91, -14, 94, 2);
        ctx.bezierCurveTo(132, -7, 155, 6, 158, 13);
        ctx.quadraticCurveTo(21, 29, -99, 12);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.restore();
    }

    function ridge(ctx, width, camera, layer, color, angular) {
        const stride = 205 + layer * 30;
        const offset = camera * (0.09 + 0.10 * layer);
        const base = 198 + layer * 53;
        const from = Math.floor(offset / stride) - 1;
        const to = Math.ceil((offset + width) / stride) + 1;
        const yAt = (index) => base - random(index, layer + 3) * (105 - layer * 10);
        ctx.beginPath();
        ctx.moveTo(from * stride - offset, yAt(from));
        for (let index = from; index < to; index++) {
            const x = index * stride - offset;
            const y = yAt(index);
            const nextY = yAt(index + 1);
            if (angular) {
                ctx.lineTo(x + stride * .51, Math.min(y, nextY) - random(index, layer) * 51);
                ctx.lineTo(x + stride, nextY);
            } else {
                ctx.bezierCurveTo(x + stride * .37, y, x + stride * .64, nextY, x + stride, nextY);
            }
        }
        ctx.lineTo(to * stride - offset, VIEW_HEIGHT);
        ctx.lineTo(from * stride - offset, VIEW_HEIGHT);
        ctx.fillStyle = color;
        ctx.fill();
    }

    function fern(ctx, x, y, scale, stem, leaf) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(scale, scale);
        line(ctx, [[-3, 0], [0, -19], [-4, -35]], stem, 4);
        for (let fan = 0; fan < 5; fan++) {
            ctx.save();
            ctx.translate(-4, -35);
            ctx.rotate((fan - 2) * .57);
            ctx.beginPath();
            ctx.moveTo(0, 3);
            ctx.quadraticCurveTo(-11, -14, 8, -29);
            ctx.quadraticCurveTo(13, -14, 0, 3);
            ctx.fillStyle = leaf;
            ctx.fill();
            line(ctx, [[0, 0], [3, -13], [7, -24]], stem, 1.3);
            ctx.restore();
        }
        ctx.restore();
    }

    function crystal(ctx, x, y, scale, light, shade) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(scale, scale);
        poly(ctx, [[-16, 0], [-23, -22], [-17, -33], [-5, -27], [3, 0]], shade);
        poly(ctx, [[-11, 0], [-6, -49], [5, -59], [17, -45], [12, 0]], light);
        poly(ctx, [[-1, 0], [5, -59], [17, -45], [12, 0]], shade);
        poly(ctx, [[10, 0], [20, -28], [30, -32], [32, -15], [28, 0]], light);
        ctx.restore();
    }

    function landscape(ctx, theme, width, camera, time) {
        const palette = colors[theme];
        const sky = ctx.createLinearGradient(0, 0, 0, 405);
        sky.addColorStop(0, palette.sky);
        sky.addColorStop(.52, palette.horizon);
        sky.addColorStop(1, palette.ridges[2]);
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, width, VIEW_HEIGHT);
        const sunX = width * .72 - Math.sin(camera * .00017) * Math.min(140, width * .14);
        const sunY = theme === 'emberglass' ? 135 : 103;
        const glow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 124);
        glow.addColorStop(0, palette.haze);
        glow.addColorStop(1, `${palette.haze}00`);
        ellipse(ctx, sunX, sunY, 124, 124, glow);
        if (theme !== 'emberglass') ellipse(ctx, sunX, sunY, 39, 39, palette.sun);

        const drift = camera * .08 + time * 5;
        for (let index = Math.floor(drift / 236) - 1; index * 236 - drift < width + 120; index++) {
            const x = index * 236 - drift;
            const y = 48 + random(index, 5) * 113;
            if (theme === 'emberglass') {
                ellipse(ctx, x + 52, y, 3, 3, '#ffd3a3a0');
                ellipse(ctx, x + 130, y - 39, 2, 2, '#ffd3a3a0');
            } else {
                cloud(ctx, x, y, .46 + random(index, 7) * .55, `${palette.haze}62`);
            }
        }
        palette.ridges.forEach((color, index) => ridge(ctx, width, camera, index, color, theme === 'emberglass'));

        const stride = theme === 'fernfall' ? 178 : 225;
        const offset = camera * .46;
        for (let index = Math.floor(offset / stride) - 1; index * stride - offset < width + 120; index++) {
            const x = index * stride - offset + random(index, 8) * 65;
            const y = 216 + random(index, 4) * 83;
            if (theme === 'fernfall') {
                if (index % 4 === 2) {
                    const water = ctx.createLinearGradient(x - 7, 117, x + 41, 420);
                    water.addColorStop(0, '#b7e1c800');
                    water.addColorStop(.29, '#a4e3d1a0');
                    water.addColorStop(1, '#c4f1de20');
                    poly(ctx, [[x - 9, 117], [x + 22, 117], [x + 49, 418], [x - 29, 418]], water);
                    line(ctx, [[x + 4, 146], [x + 5, 254], [x - 9, 371]], '#dbffdd75', 3);
                    line(ctx, [[x + 16, 171], [x + 21, 290], [x + 29, 397]], '#dbffdd55', 2);
                }
                poly(ctx, [[x - 23, 430], [x + 1, y], [x - 8, y - 101], [x + 5, y - 101], [x + 21, y], [x + 39, 430]], palette.details);
                ellipse(ctx, x, y - 99, 66, 24, palette.details);
                ellipse(ctx, x - 34, y - 87, 43, 16, palette.details);
                ellipse(ctx, x + 35, y - 87, 43, 17, palette.details);
                fern(ctx, x + 73, y + 91, .86 + random(index, 6) * .5, '#376b69', '#50897b');
            } else if (theme === 'emberglass') {
                poly(ctx, [[x - 93, 0], [x + 121, 0], [x + 60, y * .42], [x + 28, y * .31], [x - 7, y * .72], [x - 38, y * .34]], palette.details);
                crystal(ctx, x + 36, y + 83, 1.06 + random(index, 6) * 1.24, '#b874a4', '#865a91');
            } else {
                cloud(ctx, x - 76, y + 45, .76, '#ffe3da92');
                const top = y - 63;
                poly(ctx, [[x - 52, top], [x + 53, top - 14], [x + 74, top + 2], [x + 24, top + 63], [x - 1, top + 75], [x - 38, top + 29]], '#655586');
                poly(ctx, [[x - 52, top], [x + 53, top - 14], [x + 74, top + 2], [x + 19, top + 13]], '#abbbc9');
            }
        }

        for (let index = 0; index < 23; index++) {
            const x = ((random(index, 5) * (width + 180) + time * (8 + index % 4) - camera * .33) % (width + 180) + width + 180) % (width + 180) - 80;
            const y = 43 + random(index, 6) * 267 + Math.sin(index + time * 1.1) * 10;
            ellipse(ctx, x, y, index % 4 === 0 ? 2.3 : 1.2, 1.6, `${palette.haze}a0`);
        }
    }

    function terrain(ctx, course, left, right) {
        const palette = colors[course.id];
        const soil = ctx.createLinearGradient(0, 275, 0, VIEW_HEIGHT);
        soil.addColorStop(0, palette.soil);
        soil.addColorStop(1, palette.deep);

        for (const trail of course.trails) {
            const start = trail[0][0];
            const end = trail.at(-1)[0];
            if (end < left || start > right) continue;
            poly(ctx, [...trail, [end + 18, VIEW_HEIGHT + 2], [start - 23, VIEW_HEIGHT + 2]], soil);
            line(ctx, trail.map(([x, y]) => [x, y + 11]), palette.edge, 14);
            line(ctx, trail, palette.rim, 5);

            for (let x = Math.ceil(Math.max(left + 27, start + 35) / 42) * 42; x < Math.min(end - 27, right - 16); x += 42) {
                const y = groundAt(course, x);
                const id = x / 42;
                const rise = 12 + random(id, 5) * 43;
                poly(ctx, [[x - 10, y + rise + 6], [x + 7, y + rise], [x + 13, y + rise + 7], [x - 7, y + rise + 9]], `${palette.stone}9c`);
                if (id % 5 === 2) {
                    if (course.id === 'emberglass') crystal(ctx, x, y, .35, '#ffc38e', '#ac78aa');
                    else fern(ctx, x, y, .38 + random(id, 4) * .23, palette.edge, palette.rim);
                } else if (id % 4 === 0) {
                    ellipse(ctx, x, y - 7, 7, 3, palette.rim, -.51);
                    ellipse(ctx, x + 5, y - 5, 5, 2.3, palette.edge, .19);
                }
            }
        }

        for (const { x, y, width } of course.ledges) {
            if (x + width < left || x > right) continue;
            poly(ctx, [[x, y], [x + width, y], [x + width - 16, y + 21], [x + width * .51, y + 35], [x + 13, y + 17]], palette.soil);
            poly(ctx, [[x + 13, y + 10], [x + width * .62, y + 17], [x + width - 16, y + 13], [x + width * .51, y + 35]], palette.deep);
            line(ctx, [[x, y], [x + width, y]], palette.rim, 4);
            line(ctx, [[x + 5, y + 6], [x + width - 4, y + 6]], palette.edge, 4);
            if (course.id === 'emberglass') crystal(ctx, x + width - 24, y - 1, .32, '#f0bfab', '#be80a7');
            else fern(ctx, x + width - 22, y, .39, palette.edge, palette.rim);
        }
    }

    function seed(ctx, x, y, phase) {
        const flap = .27 * Math.sin(phase * 2.7);
        y += Math.sin(phase) * 3;
        ellipse(ctx, x, y, 18, 17, '#ffbd5140');
        ellipse(ctx, x - 9, y - 6, 9, 3.2, '#ffdf82', .54 + flap);
        ellipse(ctx, x + 9, y - 6, 9, 3.2, '#ffe79a', -.58 - flap);
        ellipse(ctx, x, y, 7.7, 9.9, '#9e5528', .30);
        ellipse(ctx, x, y - 2, 7, 8.1, '#ffbf4d', .30);
        ellipse(ctx, x - 2.5, y - 6, 2.1, 3.2, '#fff2bd', .44);
    }

    function gem(ctx, x, y, phase) {
        y += Math.sin(phase * 1.8) * 4;
        const width = 12 + Math.sin(phase * 1.3) * 3;
        ellipse(ctx, x, y, 26, 25, '#75ffda33');
        poly(ctx, [[x, y - 18], [x + width, y - 4], [x + width, y + 5], [x, y + 17], [x - width, y + 5], [x - width, y - 4]], '#bbffe5');
        poly(ctx, [[x, y - 18], [x + width, y - 4], [x + width, y + 5], [x, y + 17]], '#37bcc0');
        poly(ctx, [[x, y - 18], [x + 4, y - 1], [x, y + 17], [x - 5, y - 2]], '#75f1d4');
        ellipse(ctx, x - 4, y - 6, 2, 4, '#effffb', .47);
        const glintX = x + 17 * Math.cos(phase * 2);
        const glintY = y + 17 * Math.sin(phase * 2);
        line(ctx, [[glintX - 3, glintY], [glintX + 3, glintY]], '#effffb', 1.5);
    }

    function spring(ctx, x, y, time) {
        const top = y - 22 + Math.sin(time * 4 + x) * 2;
        box(ctx, x - 22, y - 8, 44, 11, 4, '#185b65');
        line(ctx, [[x - 10, y - 6], [x + 10, y - 12], [x - 10, y - 16], [x + 10, top], [x - 10, top - 3]], '#aff7d2', 4);
        box(ctx, x - 20, top - 7, 40, 9, 4, '#e5ff81');
        box(ctx, x - 15, top - 7, 30, 3, 2, '#f7ffc8');
    }

    function gust(ctx, course, x, time) {
        const points = [x, x + 35, x + 70].map((position) => [position, groundAt(course, position) - 3]);
        line(ctx, points, '#22354c', 10);
        line(ctx, points, '#63e4cb', 4);
        for (let index = 0; index < 3; index++) {
            const cx = x + 12 + index * 22;
            const cy = groundAt(course, cx) - 9;
            line(ctx, [[cx - 4, cy - 5], [cx + 4, cy], [cx - 4, cy + 5]], Math.floor(time * 5) % 3 === index ? '#f1fff5' : '#a1ffdd', 2.7);
        }
    }

    function checkpoint(ctx, x, y, active, time) {
        const wave = Math.sin(time * 5 + x) * 5;
        const flag = active ? '#dafa7d' : '#d9bdf1';
        box(ctx, x - 14, y - 5, 28, 8, 4, '#322641');
        line(ctx, [[x, y], [x, y - 64]], '#4d345b', 7);
        line(ctx, [[x, y - 3], [x, y - 65]], '#f7d2a8', 3);
        poly(ctx, [[x, y - 63], [x + 34, y - 59 + wave], [x + 25, y - 49 + wave], [x + 36, y - 39 + wave], [x, y - 41]], flag);
        ellipse(ctx, x, y - 65, 5, 5, flag);
        if (active) ellipse(ctx, x, y - 65, 17, 16, '#dafa7d35');
    }

    function mill(ctx, x, y, phase) {
        ellipse(ctx, x, y + 1, 74, 10, '#2118317a');
        poly(ctx, [[x - 58, y], [x - 38, y - 109], [x + 35, y - 109], [x + 55, y]], '#fce5b6');
        poly(ctx, [[x + 12, y - 112], [x + 35, y - 109], [x + 55, y], [x + 29, y]], '#cf9e95');
        poly(ctx, [[x - 48, y - 104], [x - 7, y - 149], [x + 50, y - 104], [x + 37, y - 93], [x - 38, y - 93]], '#a65683');
        line(ctx, [[x - 48, y - 104], [x - 7, y - 149], [x + 50, y - 104]], '#f092a2', 6);
        box(ctx, x - 17, y - 42, 31, 43, [13, 13, 0, 0], '#58375b');
        box(ctx, x - 11, y - 37, 19, 38, [9, 9, 0, 0], '#ffe18c');
        ctx.save();
        ctx.translate(x - 3, y - 108);
        ctx.rotate(phase);
        for (let index = 0; index < 4; index++) {
            poly(ctx, [[-4, 0], [-10, -75], [14, -73], [13, -19], [4, -14]], '#fff0c8');
            poly(ctx, [[4, -14], [5, -73], [14, -73], [13, -19]], '#d7c4c2');
            line(ctx, [[-4, -64], [11, -62]], '#f0be98', 2.5);
            line(ctx, [[-2, -49], [11, -47]], '#f0be98', 2.5);
            ctx.rotate(Math.PI / 2);
        }
        ctx.restore();
        ellipse(ctx, x - 3, y - 108, 8, 8, '#f4bd68');
    }

    function puff(ctx, x, y, time) {
        const bob = Math.sin(time * 8 + x * .1) * 2.5;
        ellipse(ctx, x, y + 1, 22, 4, '#1f193b66');
        ctx.save();
        ctx.translate(x, y - 15 + bob);
        poly(ctx, [[-22, 5], [-28, -4], [-18, -10], [-20, -22], [-9, -19], [-3, -28], [5, -19], [17, -22], [18, -14], [29, -7], [21, 6], [12, 13], [-13, 12]], '#442844');
        ellipse(ctx, 0, -1, 21, 15, '#d56e87');
        ellipse(ctx, -6, -5, 4.7, 5.6, '#fff4d4');
        ellipse(ctx, 7, -5, 4.7, 5.6, '#fff4d4');
        ellipse(ctx, -5, -4, 2, 2.7, '#3b2540');
        ellipse(ctx, 8, -4, 2, 2.7, '#3b2540');
        ellipse(ctx, -10, 8, 5.4, 4.2, '#703d63');
        ellipse(ctx, 12, 8, 5.4, 4.2, '#703d63');
        ctx.restore();
    }

    function hero(ctx, player, time, course) {
        const { x, y, vx, face, floor, whirl, surge, shield } = player;
        const ground = typeof floor === 'object' && floor !== null ? floor.y : groundAt(course, x);
        if (ground !== null && y - 6 <= ground && ground - y < 155) {
            ellipse(ctx, x, ground + 2, 25 - (ground - y) * .12, 5, '#1c16225c');
        }
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(face, 1);
        if (shield > 0) ellipse(ctx, 0, -24, 38, 35, '#ffe0ad32');

        if (whirl > 0) {
            ctx.translate(0, -23);
            ellipse(ctx, 0, 0, 31, 26, '#312139');
            ellipse(ctx, -5, -6, 26, 19, '#594067', -.30);
            for (let index = 0; index < 3; index++) {
                ctx.beginPath();
                ctx.ellipse(0, 0, 43 - index * 6, 13 + index * 4, .27 + index * .53, time * 28 + index, time * 28 + index + 4.5);
                ctx.strokeStyle = ['#96f5df', '#dafa7d', '#e7fff1'][index];
                ctx.lineWidth = 4 - index;
                ctx.stroke();
            }
            ctx.restore();
            return;
        }

        const moving = Math.min(1, Math.abs(vx) / 350);
        const stride = floor === null ? .5 : Math.sin(time * (11 + moving * 13)) * moving;
        const bob = floor === null ? -2 : -Math.abs(stride) * 4;
        ctx.translate(0, bob);
        if (surge > 0 || Math.abs(vx) > 610) {
            line(ctx, [[-52, -19], [-78, -19]], '#d4ffb49c', 2.5);
            line(ctx, [[-46, -32], [-73, -32]], '#fff3a96e', 2);
        }

        ctx.beginPath();
        ctx.moveTo(-14, -28);
        ctx.quadraticCurveTo(-34, -17, -50, -35 - stride * 4);
        ctx.quadraticCurveTo(-56, -40, -55, -48 - stride * 4);
        ctx.quadraticCurveTo(-43, -31, -19, -41);
        ctx.fillStyle = '#38263e';
        ctx.fill();
        poly(ctx, [[-55, -48 - stride * 4], [-46, -38 - stride * 4], [-50, -35 - stride * 4], [-55, -40 - stride * 4]], '#ffe3c5');

        ellipse(ctx, -8 - stride * 12, floor === null ? -7 : -3, 12, 6.4, '#302238', -.18);
        ellipse(ctx, -5, -22, 25, 18, '#3f2d4a', .16);
        ellipse(ctx, -9, -24, 17, 12, '#5d4365', -.2);
        ellipse(ctx, 8 + stride * 11, -3, 12, 7, '#38263f', stride * -.25);
        ellipse(ctx, 12, -19, 10, 12, '#f9dfbc', -.2);
        ellipse(ctx, 23 - stride * 8, -19, 12, 7.3, '#46304c', .26 + stride * .47);
        ellipse(ctx, 27 - stride * 8, -18, 4, 7.2, '#d89542', .26 + stride * .47);

        poly(ctx, [[10, -28], [-4, -36], [-22 - moving * 13, -32 + stride * 4], [-17, -37], [-30 - moving * 10, -47 - stride * 4], [6, -40]], '#afd85b');
        ellipse(ctx, -1, -32, 20, 7, '#d0ee59', -.2);
        ellipse(ctx, 20, -51, 9, 13.1, '#44304d', .28);
        ellipse(ctx, 22, -52, 5.8, 8.5, '#ed8794', .28);
        ellipse(ctx, -5, -53, 11.2, 14.5, '#48314a', -.42);
        ellipse(ctx, -5, -53, 7.8, 10.6, '#e98491', -.42);
        ellipse(ctx, 8, -40, 24, 16, '#573d59', .06);
        poly(ctx, [[-11, -39], [-20, -40], [-12, -30], [-18, -29], [-5, -24], [2, -32]], '#573d59');
        poly(ctx, [[0, -52], [1, -60], [9, -55], [13, -58], [19, -51]], '#573d59');
        ellipse(ctx, 18, -34, 18, 11, '#ffddba', -.14);
        const blink = Math.sin(time * 1.15) < -.992;
        ellipse(ctx, 18, -43, 6.6, blink ? 1.5 : 8.2, '#fff8e8', .21);
        if (!blink) {
            ellipse(ctx, 20, -43, 4, 6.1, '#bc6b3d', .21);
            ellipse(ctx, 21, -43, 2.2, 4.2, '#241d2a');
            ellipse(ctx, 22.4, -45.2, 1.3, 1.6, '#fffbea');
        }
        ellipse(ctx, 32, -36, 6.9, 4.8, '#2b2034', -.15);
        ellipse(ctx, 33, -38, 2.3, 1.1, '#9e7f9b', -.15);
        ctx.beginPath();
        ctx.moveTo(13, -32);
        ctx.quadraticCurveTo(18, -23, 28, -29);
        ctx.lineWidth = 1.7;
        ctx.strokeStyle = '#774b55';
        ctx.stroke();
        ctx.restore();
    }

    function terrainObjects(ctx, course, left, right, time, checkpointIndex = -1, finished = false) {
        for (const { x, y } of course.springs) if (x >= left && x <= right) spring(ctx, x, y, time);
        for (const x of course.pads) if (x >= left - 70 && x <= right) gust(ctx, course, x, time);
        course.checkpoints.forEach(({ x, y }, index) => {
            if (x >= left && x <= right) checkpoint(ctx, x, y, index <= checkpointIndex, time);
        });
        if (course.finish + 80 >= left && course.finish - 80 <= right) {
            mill(ctx, course.finish + 12, course.finishY, finished ? time * 6 : time * .5);
        }
    }

    const particleColors = {
        seed: '#ffda73', gem: '#9ff5e1', jump: '#ffffff', land: '#fff0ca', checkpoint: '#dafa7d',
        spring: '#cfff8e', boost: '#8affdc', whirl: '#b8fff1', bump: '#ffb195', pop: '#ffd2e0',
        finish: '#ffe385', respawn: '#dabffd',
    };

    function burst(particles, event, reducedMotion) {
        const count = reducedMotion ? 3 : ['finish', 'gem', 'pop'].includes(event.type) ? 17 : 6;
        for (let index = 0; index < count; index++) {
            const life = .24 + Math.random() * .38;
            particles.push({
                x: event.x, y: event.y, dx: (Math.random() - .5) * 210, dy: -27 - Math.random() * 155,
                size: 1.7 + Math.random() * 3, life, maxLife: life, color: particleColors[event.type],
            });
        }
        if (particles.length > 180) particles.splice(0, particles.length - 180);
    }

    function advanceParticles(particles, dt) {
        for (let index = particles.length - 1; index >= 0; index--) {
            const particle = particles[index];
            particle.life -= dt;
            if (particle.life <= 0) {
                particles.splice(index, 1);
                continue;
            }
            particle.x += particle.dx * dt;
            particle.y += particle.dy * dt;
            particle.dy += 220 * dt;
        }
    }

    function drawRun(ctx, run, width, camera, time, particles) {
        const { course } = run;
        landscape(ctx, course.id, width, camera, time);
        ctx.save();
        ctx.translate(-camera, 0);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const left = camera - 100;
        const right = camera + width + 100;
        terrain(ctx, course, left, right);
        terrainObjects(ctx, course, left, right, time, run.checkpoint, run.finished);
        course.seeds.forEach(({ x, y }, index) => {
            if (x >= left && x <= right && !run.seeds.has(index)) seed(ctx, x, y, time * 4 + index * .28);
        });
        course.gems.forEach(({ x, y }, index) => {
            if (x >= left && x <= right && !(run.gemMask & (1 << index))) gem(ctx, x, y, time + index);
        });
        course.puffs.forEach((_, index) => {
            if (run.popped.has(index)) return;
            const { x, y } = puffPosition(course, index, run.time);
            if (x >= left && x <= right) puff(ctx, x, y, time);
        });
        hero(ctx, run.player, time, course);
        for (const p of particles) {
            ctx.globalAlpha = p.life / p.maxLife;
            ellipse(ctx, p.x, p.y, p.size, p.size * .7, p.color, .4);
        }
        ctx.restore();
    }

    function drawCard(canvas, course, index) {
        const ctx = canvas.getContext('2d');
        const views = [
            { camera: 1260, top: 132, width: 760 },
            { camera: 3690, top: 131, width: 760 },
            { camera: 6330, top: 125, width: 760 },
        ];
        const { camera, top, width } = views[index];
        const scale = canvas.width / width;
        ctx.setTransform(scale, 0, 0, scale, 0, -top * scale);
        landscape(ctx, course.id, width, camera, 0);
        ctx.translate(-camera, 0);
        ctx.lineCap = 'round';
        const right = camera + width + 75;
        terrain(ctx, course, camera - 75, right);
        terrainObjects(ctx, course, camera - 75, right, 0);
        course.seeds.forEach(({ x, y }) => {
            if (x > camera && x < right) seed(ctx, x, y, x * .1);
        });
    }

    Object.assign(Rumblejack, { burst, advanceParticles, drawRun, drawCard });
})();
