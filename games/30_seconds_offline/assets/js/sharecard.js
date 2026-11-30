const PartyShare = (() => {
    let frame;
    let confetti;

    function qr(canvas, value) {
        try {
            const code = qrcode(0, 'M');
            code.addData(value);
            code.make();
            const margin = 4;
            const count = code.getModuleCount();
            const pixels = 6;
            canvas.width = canvas.height = (count + margin * 2) * pixels;
            const context = canvas.getContext('2d');
            context.fillStyle = '#fff8ff';
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.fillStyle = '#21122d';
            for (let y = 0; y < count; y++) {
                for (let x = 0; x < count; x++) {
                    if (code.isDark(y, x)) context.fillRect((x + margin) * pixels, (y + margin) * pixels, pixels, pixels);
                }
            }
            return true;
        } catch {
            return false;
        }
    }

    function poster(match) {
        const teams = PartyGame.ranked(match.teams);
        const champions = PartyGame.winners(teams);
        const visible = teams.slice(0, 8);
        const canvas = document.createElement('canvas');
        canvas.width = 720;
        canvas.height = 459 + visible.length * 60;
        const ctx = canvas.getContext('2d');
        const gradient = ctx.createLinearGradient(0, 0, 720, canvas.height);
        gradient.addColorStop(0, '#572775');
        gradient.addColorStop(1, '#21122d');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#d9b2ff49';
        for (let y = 9; y < canvas.height; y += 20) {
            for (let x = 9; x < canvas.width; x += 20) ctx.fillRect(x, y, 1.25, 1.25);
        }

        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffe36a';
        ctx.font = 'italic 900 90px "Barlow Condensed", Impact, sans-serif';
        ctx.fillText('30 SECONDS PARTY!', 40, 86, 640);
        ctx.fillStyle = '#e9caff';
        ctx.font = 'bold 20px "Space Grotesk", sans-serif';
        ctx.fillText(champions.length > 1 ? 'SHARED WIN' : 'THE WINNERS', 44, 175);
        ctx.fillStyle = '#fff3fc';
        ctx.font = 'bold 44px "Space Grotesk", sans-serif';
        ctx.fillText(champions.length > 1 ? champions.length + ' teams tied' : champions[0].name, 40, 223, 640);
        ctx.font = 'italic 900 77px "Barlow Condensed", Impact, sans-serif';
        ctx.fillStyle = '#ffdd67';
        ctx.fillText(teams[0].score + ' points', 41, 298, 640);
        visible.forEach((team, index) => {
            const y = 357 + 60 * index;
            ctx.fillStyle = index < champions.length ? '#6b4186' : '#402951';
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(40, y, 640, 51, 8);
            else ctx.rect(40, y, 640, 51);
            ctx.fill();
            ctx.fillStyle = '#fff4fc';
            ctx.font = 'bold 24px "Space Grotesk", sans-serif';
            ctx.fillText(team.name, 59, y + 26, 524);
            ctx.font = 'bold 24px "Space Grotesk", sans-serif';
            ctx.textAlign = 'right';
            ctx.fillText(team.score, 660, y + 26);
            ctx.textAlign = 'left';
        });
        ctx.fillStyle = '#d9b2ff';
        ctx.font = 'bold 18px "Space Grotesk", sans-serif';
        ctx.fillText('RELATIVES ARCADE', 43, canvas.height - 45);
        if (teams.length > visible.length) ctx.fillText('+' + (teams.length - visible.length) + ' more', 565, canvas.height - 45);
        return canvas;
    }

    async function share(match) {
        const canvas = poster(match);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) return 'The image couldn’t be saved.';
        const file = new File([blob], '30-seconds-party.png', { type: blob.type });
        const data = { title: '30 Seconds Party results', files: [file] };
        if (navigator.canShare?.(data)) {
            try {
                await navigator.share(data);
                return 'Results shared.';
            } catch (error) {
                if (error.name === 'AbortError') return '';
            }
        }
        const url = URL.createObjectURL(file);
        const download = document.createElement('a');
        download.href = url;
        download.download = file.name;
        download.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return 'Results image downloaded.';
    }

    function stopConfetti() {
        cancelAnimationFrame(frame);
        if (confetti) confetti.hidden = true;
    }

    function celebrate(canvas) {
        stopConfetti();
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        confetti = canvas;
        canvas.hidden = false;
        const width = canvas.width = innerWidth;
        const height = canvas.height = innerHeight;
        const ctx = canvas.getContext('2d');
        const colors = ['#ffe36a', '#ff8abc', '#b2f5cf', '#d9bcff'];
        const particles = Array.from({ length: 84 }, (_, index) => ({
            x: width * (.3 + Math.random() * .4), y: height * .28,
            dx: (Math.random() - .5) * .45, dy: -.18 - Math.random() * .32,
            color: colors[index % colors.length], size: 3 + Math.random() * 7
        }));
        const start = performance.now();
        function draw(now) {
            const elapsed = now - start;
            if (elapsed >= 1450) { stopConfetti(); return; }
            ctx.clearRect(0, 0, width, height);
            ctx.globalAlpha = Math.min(1, (1450 - elapsed) / 360);
            for (const { x, y, dx, dy, color, size } of particles) {
                ctx.save();
                ctx.translate(x + elapsed * dx, y + elapsed * dy + .00051 * elapsed ** 2);
                ctx.rotate((dx + .6) * elapsed / 132);
                ctx.fillStyle = color;
                ctx.fillRect(-size / 2, -size / 2, size, size * .65);
                ctx.restore();
            }
            frame = requestAnimationFrame(draw);
        }
        frame = requestAnimationFrame(draw);
    }

    return { qr, share, celebrate, stopConfetti };
})();
