const FlashShare = (() => {
    function draw(canvas, result) {
        const ctx = canvas.getContext('2d');
        const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
        gradient.addColorStop(0, '#2f495e');
        gradient.addColorStop(1, '#101725');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.strokeStyle = '#f4c67880';
        ctx.strokeRect(15, 15, canvas.width - 30, canvas.height - 30);
        ctx.fillStyle = '#f9dfac';
        ctx.font = '700 20px "Space Grotesk", sans-serif';
        ctx.fillText('RELATIVES ARCADE', 42, 58);
        ctx.fillStyle = '#fff3dd';
        ctx.font = 'italic 900 77px "Arcade Display", Impact, sans-serif';
        ctx.fillText('FLASH CHALLENGE', 40, 142, 640);
        ctx.fillStyle = '#ffd27b';
        ctx.font = 'italic 900 137px "Arcade Display", Impact, sans-serif';
        const points = String(result.attempt.score);
        const scoreWidth = ctx.measureText(points).width;
        ctx.fillText(points, 40, 291);
        ctx.font = '700 29px "Space Grotesk", sans-serif';
        ctx.fillText('/ 120', 56 + scoreWidth, 291);
        ctx.fillStyle = '#eccfad';
        ctx.font = '700 21px "Space Grotesk", sans-serif';
        ctx.fillText(result.label, 44, 341, 630);
        ctx.fillStyle = '#dceaf3';
        ctx.font = '500 18px "Space Grotesk", sans-serif';
        ctx.fillText('relatives.co.za/games/flash_challenge/', 44, 377);
    }

    function save(canvas) {
        return new Promise(resolve => canvas.toBlob(blob => {
            if (!blob) { resolve(false); return; }
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.download = 'flash-challenge-score.png';
            link.href = url;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            resolve(true);
        }, 'image/png'));
    }

    return { draw, save };
})();
