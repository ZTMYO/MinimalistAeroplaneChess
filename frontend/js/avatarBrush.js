// 自定义头像（涂鸦）的编解码
// 存储格式：brush:v1:<笔画1>|<笔画2>...
// 每个点固定 4 个字符：x、y 各两位 36 进制（网格 0~48），保证紧凑且只含 [0-9a-z|]
const PREFIX = 'brush:v1:';

// 自定义头像在 localStorage 中的唯一存储键（人机 / 联机共用同一份）
export const CUSTOM_AVATAR_KEY = 'aeroplaneChess_customAvatar';

export const AVATAR_GRID = 48;
export const MAX_AVATAR_STROKES = 24;
const MAX_AVATAR_POINTS = 220;
const MAX_AVATAR_LENGTH = 900;

const encodeCoord = (value) => {
    const clamped = Math.max(0, Math.min(AVATAR_GRID, Math.round(Number(value) || 0)));
    return clamped.toString(36).padStart(2, '0');
};

const decodeCoord = (text) => parseInt(text, 36);

export function isBrushAvatar(value) {
    return typeof value === 'string'
        && value.length <= MAX_AVATAR_LENGTH
        && value.startsWith(PREFIX);
}

export function encodeStrokes(strokes) {
    if (!Array.isArray(strokes)) return '';
    const parts = [];
    let total = 0;
    for (const stroke of strokes) {
        if (!Array.isArray(stroke) || stroke.length === 0) continue;
        let text = '';
        for (const point of stroke) {
            // 与 decodeStrokes 的点数上限保持一致，避免存下的图案尾部读不出来
            if (total >= MAX_AVATAR_POINTS) break;
            text += encodeCoord(point.x) + encodeCoord(point.y);
            total += 1;
        }
        if (!text) continue;
        parts.push(text);
        if (parts.length >= MAX_AVATAR_STROKES || total >= MAX_AVATAR_POINTS) break;
    }
    return parts.length ? PREFIX + parts.join('|') : '';
}

export function decodeStrokes(value) {
    if (!isBrushAvatar(value)) return [];
    const body = value.slice(PREFIX.length);
    // 只接受数字/字母/分隔符，杜绝任何标签内容被拼进 SVG
    if (!/^[0-9a-z|]*$/.test(body)) return [];

    const strokes = [];
    let total = 0;
    for (const chunk of body.split('|')) {
        if (!chunk || chunk.length % 4 !== 0) continue;
        const stroke = [];
        for (let i = 0; i < chunk.length; i += 4) {
            const x = decodeCoord(chunk.slice(i, i + 2));
            const y = decodeCoord(chunk.slice(i + 2, i + 4));
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            stroke.push({
                x: Math.min(AVATAR_GRID, Math.max(0, x)),
                y: Math.min(AVATAR_GRID, Math.max(0, y))
            });
            total += 1;
            if (total >= MAX_AVATAR_POINTS) break;
        }
        if (stroke.length) strokes.push(stroke);
        if (strokes.length >= MAX_AVATAR_STROKES || total >= MAX_AVATAR_POINTS) break;
    }
    return strokes;
}

// 点到线段距离的平方，用于 Douglas-Peucker 简化
function pointSegmentDistanceSq(point, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (dx === 0 && dy === 0) {
        const px = point.x - start.x;
        const py = point.y - start.y;
        return px * px + py * py;
    }
    let t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy);
    t = Math.max(0, Math.min(1, t));
    const nearestX = start.x + t * dx;
    const nearestY = start.y + t * dy;
    const px = point.x - nearestX;
    const py = point.y - nearestY;
    return px * px + py * py;
}

function rdp(points, first, last, toleranceSq, output) {
    let maxDistanceSq = 0;
    let index = -1;
    for (let i = first + 1; i < last; i += 1) {
        const distanceSq = pointSegmentDistanceSq(points[i], points[first], points[last]);
        if (distanceSq > maxDistanceSq) {
            maxDistanceSq = distanceSq;
            index = i;
        }
    }
    if (maxDistanceSq > toleranceSq && index !== -1) {
        rdp(points, first, index, toleranceSq, output);
        output.push(points[index]);
        rdp(points, index, last, toleranceSq, output);
    }
}

export function simplifyStroke(points, tolerance = 0.2) {
    if (!Array.isArray(points)) return [];
    if (points.length <= 2) return points.slice();
    const output = [points[0]];
    rdp(points, 0, points.length - 1, tolerance * tolerance, output);
    output.push(points[points.length - 1]);
    return output;
}

// 编码超长时逐步加大简化力度，保证最终不突破 MAX_AVATAR_LENGTH
export function fitStrokesToLimit(strokes) {
    let tolerance = 0.2;
    let current = strokes.map((stroke) => simplifyStroke(stroke, tolerance));
    let encoded = encodeStrokes(current);
    let guard = 0;

    while (encoded.length > MAX_AVATAR_LENGTH && guard < 10) {
        tolerance *= 1.6;
        current = strokes.map((stroke) => simplifyStroke(stroke, tolerance));
        encoded = encodeStrokes(current);
        guard += 1;
    }

    // 仍然超长就隔点抽稀，兜底保证有界
    while (encoded.length > MAX_AVATAR_LENGTH && guard < 30) {
        current = current
            .map((stroke) => stroke.filter((_, index) => index % 2 === 0 || index === stroke.length - 1))
            .filter((stroke) => stroke.length > 0);
        encoded = encodeStrokes(current);
        guard += 1;
    }

    return current;
}

const formatNumber = (value) => String(Math.round(value * 10) / 10);

const hashValue = (text) => {
    let hash = 5381;
    for (let i = 0; i < text.length; i += 1) {
        hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
    }
    return hash.toString(36);
};

// 笔画按折线输出：采样点足够密，直线段能忠实保留 Z / M 这类字母的尖角，
// 二次贝塞尔那种「到中点」的平滑会把转角磨圆
function buildPathData(strokes) {
    const parts = [];
    for (const stroke of strokes) {
        if (!stroke || stroke.length === 0) continue;
        const first = stroke[0];
        if (stroke.length === 1) {
            parts.push(`M${formatNumber(first.x)} ${formatNumber(first.y)}L${formatNumber(first.x)} ${formatNumber(first.y)}`);
            continue;
        }
        parts.push(`M${formatNumber(first.x)} ${formatNumber(first.y)}`);
        for (let i = 1; i < stroke.length; i += 1) {
            const point = stroke[i];
            parts.push(`L${formatNumber(point.x)} ${formatNumber(point.y)}`);
        }
    }
    return parts.join('');
}

// 生成可直接插入 innerHTML 的 SVG；颜色走 currentColor，跟随玩家配色
// 图案按圆形裁剪，和头像圆盘保持一致
export function avatarSvg(value) {
    const strokes = decodeStrokes(value);
    if (!strokes.length) return '';
    const pathData = buildPathData(strokes);
    const clipId = `brushClip${hashValue(value)}`;
    const center = AVATAR_GRID / 2;
    return `<svg class="brush-avatar" width="20" height="20" viewBox="0 0 ${AVATAR_GRID} ${AVATAR_GRID}" fill="none" xmlns="http://www.w3.org/2000/svg">`
        + `<defs><clipPath id="${clipId}"><circle cx="${center}" cy="${center}" r="${center}"/></clipPath></defs>`
        + `<g clip-path="url(#${clipId})">`
        + `<path d="${pathData}" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`
        + `</g></svg>`;
}
