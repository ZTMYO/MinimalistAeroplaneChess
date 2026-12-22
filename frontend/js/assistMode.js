const STORAGE_KEY = 'flyingChess.assistMode';

function readAssistMode() {
    try {
        return localStorage.getItem(STORAGE_KEY) === '1';
    } catch (error) {
        return false;
    }
}

function updateButton(enabled) {
    const button = document.getElementById('assistModeBtn');
    if (!button) return;
    const label = `醒目模式：${enabled ? '开' : '关'}`;
    button.classList.toggle('is-active', enabled);
    button.setAttribute('aria-pressed', String(enabled));
    button.title = label;
    button.setAttribute('aria-label', label);
}

export function applyAssistMode() {
    const enabled = readAssistMode();
    if (enabled) {
        document.documentElement.dataset.assist = 'on';
    } else {
        delete document.documentElement.dataset.assist;
    }
    updateButton(enabled);
    return enabled;
}

export function setAssistMode(enabled) {
    try {
        localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
    } catch (error) {
        // ignore
    }
    applyAssistMode();
}

function mountAssistToggle() {
    const button = document.getElementById('assistModeBtn');
    if (!button) return;
    button.addEventListener('click', () => {
        setAssistMode(!readAssistMode());
    });
    applyAssistMode();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountAssistToggle);
} else {
    mountAssistToggle();
}
