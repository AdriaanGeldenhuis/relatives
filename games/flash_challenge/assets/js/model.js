const FlashModel = (() => {
    const duration = 30000;
    const stamp = date => new Date(date + 'T12:00:00Z');
    const dateLabel = (date, options = { day: 'numeric', month: 'long', year: 'numeric' }) =>
        new Intl.DateTimeFormat('en-ZA', { timeZone: 'Africa/Johannesburg', ...options }).format(stamp(date));
    const times = ms => (ms / 1000).toFixed(1) + 's';
    const normalize = text => text.normalize('NFKC').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

    function number(text) {
        const clean = text.trim().replace('−', '-');
        const match = /^([+-]?)(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/.exec(clean);
        if (!match) {
            const words = normalize(clean);
            return /\p{N}/u.test(words) ? clean : words;
        }
        const whole = match[2].replace(/,/g, '').replace(/^0+/, '') || '0';
        const fraction = (match[3] || '').replace(/0+$/, '');
        const sign = match[1] === '-' && (whole !== '0' || fraction) ? '-' : '';
        return sign + whole + (fraction ? '.' + fraction : '');
    }

    function score(verdict, elapsed) {
        const base_score = verdict === 'correct' ? 100 : verdict === 'partial' ? 60 : 0;
        const speed_bonus = base_score ? Math.floor(Math.max(0, duration - elapsed) / duration * 20) : 0;
        return { base_score, speed_bonus, score: base_score + speed_bonus };
    }

    function practiceGrade(card, answer, elapsed) {
        const key = card.answer_type === 'number' ? number : normalize;
        const guess = key(answer);
        const correct = Boolean(answer) && card.answers.some(word => word === answer || Boolean(guess) && key(word) === guess);
        const verdict = correct ? 'correct' : 'incorrect';
        const timed_out = elapsed >= duration && answer === '';
        return {
            ...score(verdict, elapsed), verdict, timed_out, answer_text: answer, answered_in_ms: elapsed,
            reason: correct ? 'Accepted answer.' : timed_out ? 'Time ran out before you entered an answer.' : 'The answer didn’t match.',
            correct_answers: card.answers.slice(0, 1)
        };
    }

    class Round {
        constructor(challenge, kind, deadline, answer = '') {
            this.challenge = challenge;
            this.kind = kind;
            this.deadline = deadline;
            this.answer = answer;
        }

        remaining(now) { return Math.max(0, Math.min(duration, this.deadline - now)); }

        draft(answer, now) {
            if (this.closed || this.remaining(now) === 0) return false;
            this.answer = answer;
            return true;
        }

        finish(now) {
            if (this.closed) return null;
            this.closed = true;
            return { answer: this.answer.trim(), elapsed: duration - this.remaining(now) };
        }
    }

    return { duration, dateLabel, times, score, practiceGrade, Round };
})();
