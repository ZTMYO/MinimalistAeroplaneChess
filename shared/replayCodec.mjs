/**
 * 回放档案的紧凑编解码（前端与后端共用）：动作压成 [玩家, 动作码, 参数…]，
 * 例如 [1, 1, 2] 就是「玩家1 移动第3颗棋子」；不认识的动作用 9 号兜底原样带上。
 */
import { ITEMS, normalizeEnabledItems } from './items.mjs';

export const REPLAY_FORMAT = 1;

const ACTION_CODES = { roll: 0, move: 1, item: 2, skip: 3, teleport: 4, shield: 5, drone: 6, trap: 7, freeze: 8 };
const ACTION_NAMES = ['roll', 'move', 'item', 'skip', 'teleport', 'shield', 'drone', 'trap', 'freeze'];
const RAW_CODE = 9;

// 号位由注册表声明：既有 1~4 不能挪动，新道具只能往后追加
const ITEM_CODES = Object.fromEntries(ITEMS.map((item) => [item.id, item.code]));
const ITEM_NAMES = (() => {
    const names = [null];
    for (const item of ITEMS) names[item.code] = item.id;
    return names;
})();
const REASON_CODES = { mysteryBox: 1 };
const REASON_NAMES = [null, 'mysteryBox'];

export function encodeReplayAction(action = {}) {
    return trimTrailingZeros(buildActionTuple(action));
}

function buildActionTuple(action = {}) {
    const code = ACTION_CODES[action.type];
    if (code === undefined) return [RAW_CODE, action];

    switch (action.type) {
        case 'roll':
            // noBonus 与 maxDice 同进同出，解码时按 maxDice 还原，省一个字段
            return [0, action.value || 0, action.maxDice || 0, ITEM_CODES[action.item] || 0];
        case 'move':
        case 'shield':
            return [code, action.chessIndex || 0];
        case 'teleport':
            // -1 表示传送目标是无人机，正常棋子索引不会为负
            return [code, action.drone ? -1 : (action.chessIndex || 0)];
        case 'drone':
            return [code];
        case 'trap':
            return [code, action.cell || 0];
        case 'freeze':
            return [code, action.targetPlayer || 0, action.chessIndex || 0];
        case 'item':
            return [2, ITEM_CODES[action.item] || 0];
        case 'skip':
            return [3, REASON_CODES[action.reason] || 0];
        default:
            return [RAW_CODE, action];
    }
}

export function decodeReplayAction(tuple = []) {
    const [code, a = 0, b = 0, c = 0] = tuple;
    if (code === RAW_CODE) return a;
    switch (ACTION_NAMES[code]) {
        case 'roll': {
            const action = { type: 'roll' };
            if (a) action.value = a;
            if (b) {
                action.maxDice = b;
                action.noBonus = true;
            }
            if (c && ITEM_NAMES[c]) action.item = ITEM_NAMES[c];
            return action;
        }
        case 'move':
            return { type: 'move', chessIndex: a };
        case 'teleport':
            return a === -1 ? { type: 'teleport', drone: true } : { type: 'teleport', chessIndex: a };
        case 'shield':
            return { type: 'shield', chessIndex: a };
        case 'drone':
            return { type: 'drone' };
        case 'trap':
            return { type: 'trap', cell: a };
        case 'freeze':
            return { type: 'freeze', targetPlayer: a, chessIndex: b };
        case 'item':
            // 未知号位返回 null，由调用方当作「这一手读不出来」跳过；绝不能降级成取消道具
            return ITEM_NAMES[a] ? { type: 'item', item: ITEM_NAMES[a] } : null;
        case 'skip': {
            const action = { type: 'skip' };
            if (REASON_NAMES[a]) action.reason = REASON_NAMES[a];
            return action;
        }
        default:
            return null;
    }
}

/* 尾部补零没有信息量，去掉；解码时缺的段按 0 处理。
   keep 是保底长度：动作码本身可能是 0（掷骰），连它一起削掉整手就读不出来了 */
function trimTrailingZeros(tuple, keep = 1) {
    let end = tuple.length;
    while (end > keep && tuple[end - 1] === 0 && typeof tuple[end - 1] === 'number') end -= 1;
    return tuple.slice(0, end);
}

/** 原始档案 → 紧凑档案（元组数组） */
export function encodeArchive(archive) {
    if (!archive) return null;
    if (archive.format === REPLAY_FORMAT) return archive;
    return {
        format: REPLAY_FORMAT,
        engineVersion: archive.engineVersion,
        mode: archive.mode || '',
        seed: archive.seed,
        colors: archive.colors,
        pieceCount: archive.pieceCount,
        happy: archive.happy ? 1 : 0,
        skillMode: archive.skillMode ? 1 : 0,
        startEnergy: archive.startEnergy || 0,
        maxEnergy: archive.maxEnergy || 0,
        // 本局启用的道具集合；老档案没这个字段时按默认前 4 个
        enabledItems: normalizeEnabledItems(archive.enabledItems),
        players: (archive.players || []).map((player) => [player.color, player.nickname, player.isAI ? 1 : 0, player.emoji || '']),
        finished: archive.finished ? 1 : 0,
        winner: archive.winner || 0,
        turn: archive.turn || 0,
        actionCount: (archive.actions || []).length,
        actions: (archive.actions || []).map((item) => trimTrailingZeros([item.p, ...encodeReplayAction(item.a)], 2))
    };
}

/** 紧凑档案 → 原始档案；已经是原始格式的原样返回 */
export function decodeArchive(packed) {
    if (!packed || packed.format !== REPLAY_FORMAT) return packed;
    return {
        engineVersion: packed.engineVersion,
        mode: packed.mode || '',
        seed: packed.seed,
        colors: packed.colors,
        pieceCount: packed.pieceCount,
        happy: Boolean(packed.happy),
        skillMode: Boolean(packed.skillMode),
        startEnergy: packed.startEnergy || 0,
        maxEnergy: packed.maxEnergy || 0,
        // 旧档案没有该字段：normalize 会补成默认前 4 个
        enabledItems: normalizeEnabledItems(packed.enabledItems),
        players: (packed.players || []).map((player) => ({
            color: player[0],
            nickname: player[1],
            isAI: Boolean(player[2]),
            emoji: player[3] || null
        })),
        finished: Boolean(packed.finished),
        winner: packed.winner || null,
        turn: packed.turn || 0,
        actionCount: (packed.actions || []).length,
        // 早先的裁剪把「裸掷骰」削成了只剩玩家号，缺动作码时按掷骰补回来
        actions: (packed.actions || []).map((item) => {
            const rest = item.slice(1);
            return { p: item[0], a: decodeReplayAction(rest.length ? rest : [0]) };
        })
    };
}
