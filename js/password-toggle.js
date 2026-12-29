(() => {
    'use strict';

    function init() {
        document.querySelectorAll('input[type="password"]').forEach(input => {
            const wrapper = document.createElement('div');
            wrapper.className = 'input-group';

            input.before(wrapper);
            wrapper.appendChild(input);

            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn btn-outline-secondary';
            button.setAttribute('aria-label', 'Mostrar senha');
            button.setAttribute('aria-pressed', 'false');

            const eye = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';

            button.innerHTML = eye;
            wrapper.appendChild(button);

            button.addEventListener('click', () => {
                const visible = input.type === 'password';
                input.type = visible ? 'text' : 'password';

                button.setAttribute('aria-pressed', String(visible));
                button.setAttribute('aria-label',
                    visible ? 'Ocultar senha' : 'Mostrar senha');

                button.innerHTML = visible
                    ? eye.replace('</svg>', '<path d="M3 3l18 18"/></svg>')
                    : eye;
            });
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
