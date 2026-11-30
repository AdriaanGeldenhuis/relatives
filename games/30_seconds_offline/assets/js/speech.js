const PartyVoice = (() => {
    const BrowserSpeech = window.SpeechRecognition || window.webkitSpeechRecognition;
    const numbers = ['one', 'two', 'three', 'four', 'five'];
    const common = new Set(['the', 'an', 'to', 'it', 'in', 'of', 'is', 'on', 'at', 'my', 'by', 'and', 'or', 'a', 'with', 'your']);
    const normalize = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

    function interpret(text, answer, strict) {
        const transcript = normalize(text);
        const command = /^number (one|two|three|four|five|[1-5])(?: please)?$/.exec(transcript);
        if (command) {
            const index = numbers.indexOf(command[1]);
            return { index: index < 0 ? Number(command[1]) - 1 : index };
        }
        const phrase = normalize(answer);
        const parts = strict ? phrase.split(' ').filter(word => word.length > 1 && !common.has(word)) : [];
        const heard = Boolean(phrase) && [phrase, ...parts].some(word => (' ' + transcript + ' ').includes(' ' + word + ' '));
        return { heard };
    }

    class Listener {
        constructor(onText, onStatus) {
            this.onText = onText;
            this.onStatus = onStatus;
        }

        start() {
            if (!BrowserSpeech || this.speech) return;
            if (!navigator.onLine) {
                this.onStatus('Mic offline. Tap to score.');
                return;
            }
            try {
                const speech = this.speech = new BrowserSpeech();
                speech.continuous = true;
                speech.interimResults = false;
                speech.lang = document.documentElement.lang || 'en';
                speech.onstart = () => this.onStatus('Mic listening');
                speech.onresult = event => {
                    if (speech !== this.speech) return;
                    for (let index = event.resultIndex; index < event.results.length && speech === this.speech; index++) {
                        const result = event.results[index];
                        if (result.isFinal) this.onText(result[0].transcript);
                    }
                };
                speech.onerror = event => {
                    if (speech !== this.speech || event.error === 'no-speech') return;
                    this.stop();
                    this.onStatus('Mic unavailable. Tap to score.');
                };
                speech.onend = () => {
                    if (speech !== this.speech) return;
                    if (!navigator.onLine) {
                        this.stop();
                        this.onStatus('Mic offline. Tap to score.');
                        return;
                    }
                    this.retry = setTimeout(() => {
                        if (speech === this.speech) this.listen();
                    }, 240);
                };
                this.listen();
            } catch {
                this.stop();
                this.onStatus('Mic unavailable. Tap to score.');
            }
        }

        listen() {
            this.onStatus('Starting mic…');
            try { this.speech.start(); } catch {
                this.stop();
                this.onStatus('Mic unavailable. Tap to score.');
            }
        }

        stop() {
            clearTimeout(this.retry);
            const speech = this.speech;
            this.speech = null;
            if (!speech) return;
            speech.onstart = speech.onend = speech.onerror = speech.onresult = null;
            try { speech.abort(); } catch { /* Already stopped. */ }
        }
    }

    return { Listener, interpret, available: Boolean(BrowserSpeech) };
})();
