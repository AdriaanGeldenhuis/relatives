(() => {
    if (window.location.hash === '#reveal') {
        document.getElementById('reveal')?.focus({ preventScroll: true });
    }

    const question = document.querySelector('.wdt-editor input[name="question"]');
    document.querySelectorAll('[data-wdt-prompt]').forEach(button => {
        button.hidden = false;
        button.addEventListener('click', () => {
            question.value = button.textContent.trim();
            question.focus();
        });
    });

    document.querySelectorAll('[data-wdt-share]').forEach(section => {
        const field = section.querySelector('[data-wdt-url]');
        const status = section.querySelector('[data-wdt-status]');
        const copy = section.querySelector('[data-wdt-copy]');
        const share = section.querySelector('[data-wdt-native]');
        const data = {
            title: 'Who Did That? on Relatives',
            text: 'I made a round about our family. Can you guess who did it?',
            url: field.value
        };

        copy.hidden = false;
        copy.addEventListener('click', async () => {
            if (navigator.clipboard?.writeText) {
                try {
                    await navigator.clipboard.writeText(field.value);
                    status.textContent = 'Link copied.';
                    return;
                } catch {
                    // Some WebViews expose the API but deny clipboard writes.
                }
            }
            field.focus();
            field.select();
            let copied = false;
            try {
                copied = document.execCommand('copy');
            } catch {
                // The selected link is still available to copy manually.
            }
            status.textContent = copied ? 'Link copied.' : 'Link selected. Use your device’s Copy command.';
        });

        if (typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(data))) {
            share.hidden = false;
            share.addEventListener('click', async () => {
                share.disabled = true;
                status.textContent = '';
                try {
                    await navigator.share(data);
                } catch (error) {
                    if (error?.name !== 'AbortError') {
                        status.textContent = 'Sharing is unavailable. Use Copy link.';
                    }
                } finally {
                    share.disabled = false;
                }
            });
        }
    });
})();
