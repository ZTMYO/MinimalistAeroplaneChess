// 自定义头像涂鸦面板：单色笔刷，画完编码成短字符串交给调用方
import {
    AVATAR_GRID,
    MAX_AVATAR_STROKES,
    encodeStrokes,
    decodeStrokes,
    simplifyStroke,
    fitStrokesToLimit
} from './avatarBrush.js';

const CANVAS_SIZE = 288;
const PEN_WIDTH = 2.8; // 以 48 网格为单位
const MIN_POINT_GAP = 0.35;

/**
 * 打开涂鸦面板
 * @param {object} options
 * @param {string|null} options.initialValue 上次保存的 brush 字符串
 * @param {string} options.colorVar 玩家颜色 CSS 变量名，如 --player-3-color
 * @param {(value: string|null) => void} options.onSave 保存回调，空画布传 null
 */
export function openAvatarBrushPanel(options = {}) {
    const { initialValue = null, colorVar = '--player-1-color', onSave = null } = options;

    const rootStyle = getComputedStyle(document.documentElement);
    const stageColor = (rootStyle.getPropertyValue(colorVar) || '').trim() || '#a6d8b7';

    const strokes = decodeStrokes(initialValue).map((stroke) => stroke.map((point) => ({ ...point })));
    let activeStroke = null;
    let activePointerId = null;

    const overlay = document.createElement('div');
    overlay.className = 'brush-overlay';
    overlay.innerHTML = `
        <div class="brush-panel" role="dialog" aria-modal="true" aria-label="自定义头像">
            <div class="brush-panel-head">
                <span class="brush-panel-title">涂鸦头像</span>
                <span class="brush-panel-sub">在圆形内绘制</span>
            </div>
            <div class="brush-stage">
                <canvas class="brush-canvas" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}"></canvas>
            </div>
            <div class="brush-panel-actions">
                <button type="button" data-brush-action="undo">撤销</button>
                <button type="button" data-brush-action="clear">清空</button>
                <button type="button" data-brush-action="cancel">取消</button>
                <button type="button" data-brush-action="save" class="brush-save">保存</button>
            </div>
        </div>
    `;

    const stage = overlay.querySelector('.brush-stage');
    const canvas = overlay.querySelector('.brush-canvas');
    const saveButton = overlay.querySelector('[data-brush-action="save"]');
    const context = canvas.getContext('2d');
    const scale = canvas.width / AVATAR_GRID;

    stage.style.background = stageColor;

    const drawStroke = (stroke) => {
        if (!stroke.length) return;
        context.strokeStyle = '#ffffff';
        context.fillStyle = '#ffffff';
        context.lineWidth = PEN_WIDTH * scale;
        context.lineCap = 'round';
        context.lineJoin = 'round';

        if (stroke.length === 1) {
            context.beginPath();
            context.arc(stroke[0].x * scale, stroke[0].y * scale, context.lineWidth / 2, 0, Math.PI * 2);
            context.fill();
            return;
        }

        context.beginPath();
        context.moveTo(stroke[0].x * scale, stroke[0].y * scale);
        // 与 SVG 输出保持一致：折线绘制，尖角不会在画的时候被磨圆
        for (let i = 1; i < stroke.length; i += 1) {
            context.lineTo(stroke[i].x * scale, stroke[i].y * scale);
        }
        context.stroke();
    };

    const redraw = () => {
        context.clearRect(0, 0, canvas.width, canvas.height);
        for (const stroke of strokes) drawStroke(stroke);
        if (activeStroke) drawStroke(activeStroke);
        saveButton.disabled = !activeStroke && strokes.length === 0;
    };

    const toGridPoint = (event) => {
        const rect = canvas.getBoundingClientRect();
        const x = ((event.clientX - rect.left) / rect.width) * AVATAR_GRID;
        const y = ((event.clientY - rect.top) / rect.height) * AVATAR_GRID;
        return {
            x: Math.max(0, Math.min(AVATAR_GRID, x)),
            y: Math.max(0, Math.min(AVATAR_GRID, y))
        };
    };

    const handlePointerDown = (event) => {
        if (activeStroke || strokes.length >= MAX_AVATAR_STROKES) return;
        activePointerId = event.pointerId;
        try {
            canvas.setPointerCapture(event.pointerId);
        } catch {
            // 忽略不支持指针捕获的环境
        }
        activeStroke = [toGridPoint(event)];
        redraw();
    };

    const handlePointerMove = (event) => {
        if (!activeStroke || event.pointerId !== activePointerId) return;
        const point = toGridPoint(event);
        const last = activeStroke[activeStroke.length - 1];
        if (Math.hypot(point.x - last.x, point.y - last.y) < MIN_POINT_GAP) return;
        activeStroke.push(point);
        redraw();
    };

    const finishStroke = () => {
        if (!activeStroke) return;
        const simplified = simplifyStroke(activeStroke, 0.2);
        if (simplified.length) strokes.push(simplified);
        activeStroke = null;
        activePointerId = null;
        redraw();
    };

    const close = () => {
        document.removeEventListener('keydown', handleKeyDown);
        overlay.remove();
    };

    function handleKeyDown(event) {
        if (event.key === 'Escape') close();
    }

    canvas.addEventListener('pointerdown', handlePointerDown);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerup', finishStroke);
    canvas.addEventListener('pointercancel', finishStroke);
    canvas.addEventListener('lostpointercapture', finishStroke);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());

    overlay.addEventListener('click', (event) => {
        const actionButton = event.target.closest('[data-brush-action]');
        if (actionButton) {
            const action = actionButton.getAttribute('data-brush-action');
            if (action === 'undo') {
                strokes.pop();
                redraw();
            } else if (action === 'clear') {
                strokes.length = 0;
                activeStroke = null;
                activePointerId = null;
                redraw();
            } else if (action === 'cancel') {
                close();
            } else if (action === 'save') {
                const fitted = fitStrokesToLimit(strokes);
                const value = encodeStrokes(fitted);
                if (typeof onSave === 'function') onSave(value || null);
                close();
            }
            return;
        }
        if (event.target === overlay) close();
    });

    document.addEventListener('keydown', handleKeyDown);
    document.body.appendChild(overlay);
    redraw();
}
