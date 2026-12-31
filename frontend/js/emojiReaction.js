export const CHAT_EMOJIS = [
    '👋', '🙏', '👊', '😎', '🤗', '🤭',
    '😄', '😜', '😂', '🤣', '😍', '🙂',
    '🖕', '👍', '👎', '🥺', '🤮', '🙁',
    '🐷', '💢', '😭', '😤', '😡', '🤬'
];

const EMOJI_SET = new Set(CHAT_EMOJIS);
const COMBO_WINDOW_MS = 800;
const LAYER_ID = 'emojiParticleLayer';
const combos = new Map();
const active = new Set();
let layer = null;

export function isReactionEmoji(value) {
    return EMOJI_SET.has(String(value == null ? '' : value).trim());
}

function getLayer() {
    if (layer && layer.isConnected) return layer;
    layer = document.getElementById(LAYER_ID);
    if (!layer) {
        layer = document.createElement('div');
        layer.id = LAYER_ID;
        layer.className = 'emoji-particle-layer';
        document.body.appendChild(layer);
    }
    return layer;
}

function findAvatarRect(playerNumber) {
    const nodes = document.querySelectorAll(`.player-${playerNumber}-avatar`);
    for (const node of nodes) {
        const rect = node.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return rect;
    }
    return null;
}

export function playEmojiReaction(playerNumber, emoji) {
    if (!isReactionEmoji(emoji)) return false;
    const player = Number(playerNumber);
    if (!Number.isInteger(player)) return false;
    const rect = findAvatarRect(player);
    if (!rect) return false;

    const now = performance.now();
    const previous = combos.get(player);
    const streak = previous && now - previous.at <= COMBO_WINDOW_MS ? previous.streak + 1 : 1;
    combos.set(player, { streak, at: now });

    const compact = window.matchMedia('(max-width: 695px)').matches;
    const maxPerClick = compact ? 4 : 6;
    const maxActive = compact ? 20 : 32;
    const count = streak <= 1 ? 1 : Math.min(streak, maxPerClick);
    const host = getLayer();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const spreadX = rect.width * 0.7;
    const spreadY = rect.height * 0.4;
    const maxRise = Math.max(42, Math.min(96, rect.top + rect.height * 0.4));

    for (let i = 0; i < count; i += 1) {
        if (active.size >= maxActive) break;
        const node = document.createElement('span');
        node.className = 'emoji-particle';
        node.textContent = emoji;
        const size = (compact ? 18 : 20) + Math.random() * (compact ? 13 : 16);
        const startX = (Math.random() * 2 - 1) * spreadX;
        const startY = (Math.random() * 2 - 1) * spreadY;
        const drift = (Math.random() * 2 - 1) * 26;
        const rise = maxRise * (0.72 + Math.random() * 0.4);
        const rotStart = (Math.random() * 2 - 1) * 10;
        const rot = rotStart + (Math.random() * 2 - 1) * 14;
        const duration = 950 + Math.random() * 420;
        const delay = i * 28 + Math.random() * 25;
        node.style.left = `${cx}px`;
        node.style.top = `${cy}px`;
        node.style.fontSize = `${size.toFixed(1)}px`;
        host.appendChild(node);
        active.add(node);

        const anim = node.animate([
            { transform: `translate(-50%, -50%) translate(${startX}px, ${startY}px) scale(0.45) rotate(${rotStart}deg)`, opacity: 0 },
            { offset: 0.16, transform: `translate(-50%, -50%) translate(${startX + drift * 0.15}px, ${startY - rise * 0.16}px) scale(1.06) rotate(${rotStart + (rot - rotStart) * 0.3}deg)`, opacity: 1 },
            { offset: 0.68, transform: `translate(-50%, -50%) translate(${startX + drift * 0.72}px, ${startY - rise * 0.72}px) scale(1) rotate(${rotStart + (rot - rotStart) * 0.8}deg)`, opacity: 0.95 },
            { transform: `translate(-50%, -50%) translate(${startX + drift}px, ${startY - rise}px) scale(0.82) rotate(${rot}deg)`, opacity: 0 }
        ], { duration, delay, easing: 'cubic-bezier(0.18, 0.72, 0.28, 1)', fill: 'both' });

        let finished = false;
        let timer = null;
        const cleanup = () => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            active.delete(node);
            node.remove();
        };
        timer = setTimeout(cleanup, duration + delay + 200);
        anim.onfinish = cleanup;
        anim.oncancel = cleanup;
    }
    return true;
}
