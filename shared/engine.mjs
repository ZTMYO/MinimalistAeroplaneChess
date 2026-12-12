/**
 * 极简飞行棋规则引擎
 *
 * 纯函数模块，前端与后端共用同一份规则实现。
 * 输入 (state, playerId, action) → 输出 (state, events)，不产生任何副作用。
 */

import { ITEMS, DEFAULT_ENABLED_ITEMS, normalizeEnabledItems, isItemEnabled } from './items.mjs';

export const BASE = -1;
export const LAUNCH = 0;
export const RING_LEN = 52;
export const RUNWAY_START = 51;
export const TRACK_END = 56;
export const RUNWAY_BASE = 100;
export const CROSS_BASE = 900;
export const HOME = 999;

// 规则版本：回放档案里记一份，规则大改后据此判断旧动作流还能不能原样重放
export const ENGINE_VERSION = 1;

/** 可复现的随机数：同一颗种子给出同一串数，回放靠它复现骰子与随机落点 */
export function makeRng(seed, resumeState = null) {
  let value = (Number(resumeState ?? seed) >>> 0) || 1;
  const rng = () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
  // 续局要用：把内部状态存下来，下次从同一位置接着摇
  rng.current = () => value;
  return rng;
}

export const PLAYERS = [1, 2, 3, 4];
export const PIECES_PER_PLAYER = 4;

// -------------------------- 道具模式积分 --------------------------
// 积分只在道具模式里存在，规则一律由引擎算：前后端同一份，客户端不再自己记账再上报。
export const ENERGY_MAX = 100;              // 默认积分上限（未配置时）
export const ENERGY_CAP_MIN = 100;          // 可配置积分上限的下界
export const ENERGY_CAP_MAX = 500;          // 可配置积分上限的上界
export const ENERGY_BASE = 15;              // 击败保底积分
export const ENERGY_PROGRESS_COEF = 0.85;   // 按对手损失的完成度加成
export const HAPPY_BONUS_PER_ENEMY = 20;    // 欢乐模式每撞一颗给的分
export const MYSTERY_BOX_MAX = 40;          // 盲盒开出 0~40
export const DRONE_BOUNTY = 60;            // 击落无人机的固定积分

/** 积分上限归一：非法值回落到默认 100，超出范围夹紧 */
export function normalizeEnergyCap(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return ENERGY_MAX;
    return Math.max(ENERGY_CAP_MIN, Math.min(ENERGY_CAP_MAX, Math.round(num)));
}

// 道具价目表由注册表派生（保持导出名不变，AI 决策与界面提示都读它）
export const ITEM_COSTS = Object.fromEntries(ITEMS.map((item) => [item.id, item.cost]));

// 注册表随引擎一起透出，调用方不用再多引一个模块
export { ITEMS, DEFAULT_ENABLED_ITEMS, normalizeEnabledItems, isItemEnabled };

const PIECE_COUNT_MULTIPLIERS = { 2: 1.35, 3: 1.15, 4: 1.0 };

/** 单颗棋子的完成度百分比（0~100）：外圈 0-50 + 终点航道 51-56，共 57 格 */
export function chessProgress(pos, finished = false) {
    if (finished) return 100;
    if (pos === BASE) return 0;
    const steps = TRACK_END + 1;
    return Math.min(100, Math.max(0, (Math.min(pos, TRACK_END) / steps) * 100));
}

/** 击败积分：(基础积分 + 完成度加成) × 棋子数量系数，封顶 */
export function beatReward(state, victimPos) {
    const pieceCount = state.players[state.order[0]].chesses.length;
    const multiplier = PIECE_COUNT_MULTIPLIERS[pieceCount] || 1.0;
    const raw = (ENERGY_BASE + chessProgress(victimPos) * ENERGY_PROGRESS_COEF) * multiplier;
    return Math.round(Math.min(raw, ENERGY_MAX));
}

const RING_ENTRY = { 1: 1, 2: 14, 3: 27, 4: 40 };
const OPPOSITE = { 1: 3, 2: 4, 3: 1, 4: 2 };
const JUMP_RELS = [2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46];
const JUMP_STEP = 4;
const FLY_ENTRY = 18;
const FLY_EXIT = 30;
const CROSS_STEP = 3;

/**
 * 终点通道交叉点：1/3 号玩家共用一个，2/4 号玩家共用另一个。
 * 旧实现把所有玩家的第 3 格都当成同一个绝对位置，会让不相干的两对玩家互相阻挡。
 */
export function crossCellOf(player) {
    return CROSS_BASE + (player === 1 || player === 3 ? 0 : 1);
}

/** 相对位置 → 全体玩家共用的格子编号；返回 null 表示该位置不参与同格判定（基地） */
export function cellOf(player, rel) {
    if (rel === BASE) return null;
    if (rel === LAUNCH) return LAUNCH;
    if (rel >= 1 && rel <= 50) return ((RING_ENTRY[player] - 1 + (rel - 1)) % RING_LEN) + 1;
    if (rel >= RUNWAY_START && rel <= TRACK_END) return runwayCell(player, rel - RUNWAY_START + 1);
    return null;
}

function runwayCell(player, step) {
    if (step === CROSS_STEP) return crossCellOf(player);
    if (step === 6) return HOME;
    return RUNWAY_BASE + (player - 1) * 10 + step;
}

function beatable(cell, allowCross = false) {
    if (cell === null) return false;
    if (allowCross && cell >= CROSS_BASE && cell < CROSS_BASE + 2) return true;
    // LAUNCH 只是「相对位置 0」的哨兵，所有玩家的起飞点都映射到它；
    // 它不在主环上，不能当成真实格子做击败判定（否则弹回起飞点会打到别人家的起飞点棋子）
    return cell > LAUNCH && cell <= RING_LEN;
}

export function isJumpRel(rel) {
    return JUMP_RELS.includes(rel);
}

export function nextJumpRel(rel) {
    return isJumpRel(rel) ? rel + JUMP_STEP : null;
}

export function createState({
    players = PLAYERS,
    piecesPerPlayer = PIECES_PER_PLAYER,
    happy = false,
    skillMode = false,
    startEnergy = 0,
    maxEnergy = ENERGY_MAX,
    enabledItems = DEFAULT_ENABLED_ITEMS,
} = {}) {
    const energyCap = normalizeEnergyCap(maxEnergy);
    const state = {
        order: [...players],
        currentIndex: 0,
        currentPlayer: players[0],
        phase: 'rolling',
        dice: null,
        // 本次点数的来源道具：false 为普通骰子，否则是道具 id（如 'remote-dice'）
        diceItem: false,
        // 已买下、还没落地（选点/选子）的道具：回合结束或改用别的动作即失效
        pendingItem: null,
        // 中立无人机：场上最多一架，位置是主环上的绝对格号 1~52
        drone: null,
        // 隐身陷阱：{ owner, cell, order }；同格允许多人叠加，order 决定先触发谁
        traps: [],
        trapOrder: 0,
        consecutiveSixes: 0,
        turn: 0,
        winner: null,
        happy,
        skillMode,
        // 本局积分上限（道具模式可配置）：前后端与回放都按它夹紧
        maxEnergy: energyCap,
        // 本局启用的道具集合（默认前 4 个）：引擎只接受集合内的道具
        enabledItems: normalizeEnabledItems(enabledItems),
        players: {},
        energy: {},
    };
    for (const id of players) {
        state.players[id] = {
            id,
            chesses: Array.from({ length: piecesPerPlayer }, () => ({ pos: BASE, finished: false, shield: false, freeze: 0 })),
            totalDistance: 0,
            defeats: 0,
        };
        state.energy[id] = Math.min(Math.max(0, startEnergy), energyCap);
    }
    return state;
}

export function movableChess(state, playerId, dice) {
    const canLaunch = dice % 2 === 0;
    const out = [];
    state.players[playerId].chesses.forEach((chess, index) => {
        if (chess.finished) return;
        if (chess.pos === BASE) {
            if (canLaunch) out.push(index);
        } else if (chess.pos >= LAUNCH && chess.pos < TRACK_END) {
            out.push(index);
        }
    });
    return out;
}

function stackAtCell(state, cell) {
    if (cell === null) return null;
    for (const id of state.order) {
        const cells = [];
        state.players[id].chesses.forEach((chess, index) => {
            if (chess.finished || chess.pos === BASE) return;
            if (cellOf(id, chess.pos) === cell) cells.push({ player: id, index });
        });
        if (cells.length >= 2) return { player: id, cell, cells, count: cells.length };
    }
    return null;
}

/**
 * 某格上带护盾的敌方棋子：护盾对对手等同[叠子]，但只挡别人、不挡自己人。
 * 只有一颗棋子能带盾，因此返回的就是那颗棋子。
 */
function shieldAtCell(state, cell, byPlayer) {
    if (cell === null || cell === LAUNCH || cell === HOME) return null;
    for (const id of state.order) {
        if (id === byPlayer) continue;
        const chesses = state.players[id].chesses;
        for (let index = 0; index < chesses.length; index++) {
            const chess = chesses[index];
            if (!chess.shield || chess.finished || chess.pos === BASE) continue;
            if (cellOf(id, chess.pos) === cell) return { player: id, index, cell };
        }
    }
    return null;
}

/** 摘掉某颗棋子的护盾（移动、被弹开、同归于尽时都要收掉） */
function clearShield(state, player, index) {
    const chess = state.players[player] && state.players[player].chesses[index];
    if (chess && chess.shield) chess.shield = false;
}

function enemyAtCell(state, cell, excludePlayer) {
    if (cell === null || cell === LAUNCH) return null;
    for (const id of state.order) {
        if (id === excludePlayer) continue;
        const chesses = state.players[id].chesses;
        for (let index = 0; index < chesses.length; index++) {
            const chess = chesses[index];
            if (chess.finished || chess.pos === BASE) continue;
            if (cellOf(id, chess.pos) === cell) return { player: id, index };
        }
    }
    return null;
}

/** 同一格上某位对手的全部棋子（欢乐模式按颗数算奖励，因此要拿全） */
function enemiesAtCell(state, cell, excludePlayer) {
    if (cell === null || cell === LAUNCH) return [];
    for (const id of state.order) {
        if (id === excludePlayer) continue;
        const found = [];
        state.players[id].chesses.forEach((chess, index) => {
            if (chess.finished || chess.pos === BASE) return;
            if (cellOf(id, chess.pos) === cell) found.push({ player: id, index });
        });
        if (found.length) return found;
    }
    return [];
}

/** 目标格是否已被任意棋子占用（传送门要求落点为空位） */
function cellOccupied(state, cell) {
    if (cell === null) return false;
    for (const id of state.order) {
        for (const chess of state.players[id].chesses) {
            if (chess.finished || chess.pos === BASE) continue;
            if (cellOf(id, chess.pos) === cell) return true;
        }
    }
    return false;
}

function trapAtCell(state, cell) {
    return (state.traps || []).some((trap) => trap.cell === cell);
}

function ringBehind(cell, step) {
    return ((cell - 1 - step + RING_LEN * 2) % RING_LEN) + 1;
}

function completionOf(state, player) {
    return state.players[player].chesses.reduce((sum, chess) => sum + chessProgress(chess.pos, chess.finished), 0);
}

function mainTrackChesses(state, player) {
    const out = [];
    state.players[player].chesses.forEach((chess, index) => {
        if (!chess.finished && chess.pos >= 1 && chess.pos < RUNWAY_START) out.push({ chess, index });
    });
    return out;
}

export function planDroneDeployment(state, playerId) {
    const legal = [];
    for (let cell = 1; cell <= RING_LEN; cell++) {
        if (state.drone && state.drone.cell === cell) continue;
        if (trapAtCell(state, cell)) continue;
        if (!cellOccupied(state, cell)) legal.push(cell);
    }
    const legalSet = new Set(legal);

    const ranked = state.order
        .filter((id) => id !== playerId)
        .sort((a, b) => completionOf(state, b) - completionOf(state, a));
    let target = null;
    for (const id of ranked) {
        const list = mainTrackChesses(state, id);
        if (!list.length) continue;
        const piece = list.reduce((best, item) => (item.chess.pos > best.chess.pos ? item : best));
        target = { player: id, index: piece.index, pos: piece.chess.pos, cell: cellOf(id, piece.chess.pos) };
        break;
    }

    const ownRear = new Set();
    for (const { chess } of mainTrackChesses(state, playerId)) {
        const cell = cellOf(playerId, chess.pos);
        for (let step = 1; step <= 6; step++) ownRear.add(ringBehind(cell, step));
    }

    const directedAll = [];
    if (target) {
        for (let step = 1; step <= 6; step++) {
            const cell = ringBehind(target.cell, step);
            if (legalSet.has(cell)) directedAll.push(cell);
        }
    }
    const directed = directedAll.filter((cell) => !ownRear.has(cell));
    const global = legal.filter((cell) => !ownRear.has(cell));

    return { target, directed, directedAll, ownRear: [...ownRear], global, legal };
}

/** 无人机投放：优先定向，定向池空时全局随机 */
function deployDrone(state, playerId, rng) {
    const { directed, global, legal } = planDroneDeployment(state, playerId);
    const allRing = Array.from({ length: RING_LEN }, (_, index) => index + 1)
        .filter((cell) => !trapAtCell(state, cell));
    let pool;
    if (directed.length) pool = directed;
    else if (global.length) pool = global;
    else if (legal.length) pool = legal;
    else pool = allRing;
    const cell = pool[Math.floor(rng() * pool.length)];
    state.drone = { cell };
    return cell;
}

function sendHome(state, player, index) {
    const chess = state.players[player].chesses[index];
    chess.pos = BASE;
    chess.finished = false;
    chess.shield = false;
    chess.freeze = 0;
}

/** 传送门可选落点：空位，按距离由近到远 */
export function teleportSpots(state, playerId, from) {
    const spots = [];
    for (let to = 1; to <= 50; to++) {
        if (to === from) continue;
        const cell = cellOf(playerId, to);
        if (cellOccupied(state, cell)) continue;
        // 无人机占着格子就不算空位：传送门不能落到它头上白拿赏金
        if (state.drone && state.drone.cell === cell) continue;
        if (trapAtCell(state, cell)) continue;
        spots.push({ to, distance: Math.abs(to - from) });
    }
    return spots.sort((a, b) => a.distance - b.distance);
}

/** 传送门落点：三段加权随机（近 5 / 中 3 / 远 2） */
function teleportSpot(state, playerId, from, rng) {
    const spots = teleportSpots(state, playerId, from);
    if (!spots.length) return null;

    const segment = Math.ceil(spots.length / 3);
    const weightOf = (index) => (index < segment ? 5 : index < segment * 2 ? 3 : 2);
    let roll = rng() * spots.reduce((sum, spot, index) => sum + weightOf(index), 0);
    for (let index = 0; index < spots.length; index++) {
        roll -= weightOf(index);
        if (roll <= 0) return spots[index].to;
    }
    return spots[spots.length - 1].to;
}

/** 加积分并返回实际到账数（封顶后的增量），道具模式下才有 */
function grantEnergy(state, player, amount) {
    if (!state.skillMode || amount <= 0) return 0;
    const cap = state.maxEnergy || ENERGY_MAX;
    const before = state.energy[player] || 0;
    const after = Math.min(before + amount, cap);
    state.energy[player] = after;
    return after - before;
}

/** 无人机被击落：固定赏金给击落者，遥控骰子也照给 */
function destroyDrone(state, player, cell, events) {
    if (!state.drone || state.drone.cell !== cell) return false;
    state.drone = null;
    const gain = grantEnergy(state, player, DRONE_BOUNTY);
    events.push({ type: 'drone_down', player, cell, reward: DRONE_BOUNTY, energy: gain });
    return true;
}

function beatAtCell(state, cell, byPlayer, events, { allowCross = false } = {}) {
    // 欢乐模式没有击败：落在对手格上走 happyCollision（奖励前进），不做任何送人回基地
    if (state.happy) return null;
    // 任意玩家停在无人机格都会击落它
    destroyDrone(state, byPlayer, cell, events);
    if (!beatable(cell, allowCross)) return null;
    const target = enemyAtCell(state, cell, byPlayer);
    if (!target) return null;
    // 被击败棋子当时的落点：击败积分按对手损失的完成度算，得在送回基地之前量下来
    const victimPos = state.players[target.player].chesses[target.index].pos;
    sendHome(state, target.player, target.index);
    state.players[byPlayer].defeats += 1;
    // 遥控骰子能指定点数，击败不给积分（避免刷分）；多面骰子照常计分
    const isRemoteDice = state.diceItem === 'remote-dice';
    const reward = isRemoteDice ? 0 : beatReward(state, victimPos);
    const gain = isRemoteDice ? 0 : grantEnergy(state, byPlayer, reward);
    events.push({ type: 'beat', player: byPlayer, targetPlayer: target.player, chess: target.index, cell, itemRoll: state.diceItem, reward, energy: gain });
    return target;
}

/** 欢乐模式允许的连锁次数上限，避免极端情况下绕不完 */
const HAPPY_CHAIN_LIMIT = 32;

/** 某个「停下」的格子上的碰撞：有人就记账（击败、积分）并给出一条事件，没有返回 null */
function takeHappyCollision(state, player, rel) {
    const cell = cellOf(player, rel);
    const enemies = enemiesAtCell(state, cell, player);
    if (!enemies.length) return null;

    state.players[player].defeats += enemies.length;
    // 撞几颗给几份积分：reward 是规则该得的分（封顶前），energy 是实际入账，各端战报读 reward；
    // 遥控骰子指定的点数撞到人一律不给分（和常规击败同一口径）
    const reward = state.skillMode && state.diceItem !== 'remote-dice'
        ? HAPPY_BONUS_PER_ENEMY * enemies.length
        : 0;
    return {
        type: 'collision_bonus',
        player,
        targetPlayer: enemies[0].player,
        targetChess: enemies[0].index,
        cell,
        enemyCount: enemies.length,
        steps: Math.max(2, enemies.length * 2),
        reward,
        energy: reward > 0 ? grantEnergy(state, player, reward) : 0,
    };
}

/**
 * 欢乐模式的落点结算：不送人回基地，改为[碰撞奖励]——落点、跳子终点、飞棋终点
 * 每个「停下」的格子各判一次（每颗敌方棋子 2 步，至少 2 步），奖励步数攒到
 * 跳子/飞棋走完之后一起走，走到的新落点上再撞就继续连锁。
 * 碰撞事件就报在撞上的那一刻，粒子不会等跳子/飞棋演完才冒出来。
 */
function happyCollision(state, player, index, events) {
    for (let guard = 0; guard < HAPPY_CHAIN_LIMIT; guard++) {
        const chess = state.players[player].chesses[index];
        if (chess.finished) return;

        let steps = 0;
        const landed = takeHappyCollision(state, player, state.players[player].chesses[index].pos);
        if (landed) {
            events.push(landed);
            steps += landed.steps;
        }

        const mark = events.length;
        handleSpecialPositions(state, player, index, state.players[player].chesses[index].pos, events);

        // 跳子终点、飞棋终点上的碰撞，补在把棋子送过去的那条动作后面。
        // 记账按「停下」的先后顺序（积分封顶要看先后），事件倒着插回去，免得搅乱已经记下的下标
        const stops = [];
        for (let i = mark; i < events.length; i += 1) {
            const event = events[i];
            if (event.type === 'jump' || event.type === 'fly') stops.push({ at: i, rel: event.to });
        }
        for (const stop of stops) {
            const hit = takeHappyCollision(state, player, stop.rel);
            if (!hit) continue;
            stop.hit = hit;
            steps += hit.steps;
        }
        for (let i = stops.length - 1; i >= 0; i -= 1) {
            if (stops[i].hit) events.splice(stops[i].at + 1, 0, stops[i].hit);
        }

        if (!steps) return;

        const fromRel = state.players[player].chesses[index].pos;
        if (walk(state, player, index, { fromRel, forward: steps, back: 0 }, events)) return;

        // 奖励步数走完恰好落在敌方护盾上：同归于尽（欢乐模式下护盾照常生效）
        const landedShield = shieldAtCell(state, cellOf(player, state.players[player].chesses[index].pos), player);
        if (landedShield) {
            shieldCrash(state, player, index, landedShield, events);
            return;
        }
    }
}

function emitStack(state, player, rel, events) {
    const cell = cellOf(player, rel);
    if (cell === null || cell === HOME) return;
    // 起飞点上的「叠子」只是几颗还没进环的自家棋子：那里谁都走不到、谁也拦不住，
    // 不产生任何交互与影响，所以不算叠子、也不播报
    if (cell === LAUNCH) return;
    const chesses = [];
    state.players[player].chesses.forEach((chess, index) => {
        if (chess.finished || chess.pos === BASE) return;
        if (cellOf(player, chess.pos) === cell) chesses.push(index);
    });
    if (chesses.length >= 2) events.push({ type: 'stack', player, cell, chesses, count: chesses.length });
}

function opponentStackAtCross(state, player) {
    const stack = stackAtCell(state, crossCellOf(player));
    return stack && stack.player === OPPOSITE[player] ? stack : null;
}

/**
 * 行进路径上最近的敌方阻挡物。[叠子]与[护盾]规则一致，都按「越过程度」结算；
 * happy 模式下叠子不阻挡，因此只查护盾。
 */
function stackInMovePath(state, player, fromRel, steps, { onlyShield = false } = {}) {
    if (fromRel < LAUNCH || fromRel >= RUNWAY_START) return null;
    for (let step = 1; step <= steps; step++) {
        const rel = fromRel + step;
        if (rel > 50) break;
        const cell = cellOf(player, rel);
        if (!onlyShield) {
            const stack = stackAtCell(state, cell);
            if (stack && stack.player !== player) {
                return {
                    rel,
                    cell,
                    distance: step,
                    remaining: steps - step,
                    isExactHit: step === steps,
                    needsBounce: step < steps,
                    player: stack.player,
                    cells: stack.cells,
                };
            }
        }
        const shield = shieldAtCell(state, cell, player);
        if (shield) {
            return {
                rel,
                cell,
                distance: step,
                remaining: steps - step,
                isExactHit: step === steps,
                needsBounce: step < steps,
                player: shield.player,
                cells: [{ player: shield.player, index: shield.index }],
                shield: true,
            };
        }
    }
    return null;
}

function stackInJumpPath(state, player, fromRel, toRel) {
    if (fromRel <= LAUNCH || toRel <= LAUNCH) return null;
    const lo = Math.min(fromRel, toRel);
    const hi = Math.max(fromRel, toRel);
    for (let rel = lo + 1; rel < hi; rel++) {
        const cell = cellOf(player, rel);
        const stack = stackAtCell(state, cell);
        if (stack && stack.player !== player) return { rel, cell, player: stack.player };
        const shield = shieldAtCell(state, cell, player);
        if (shield) return { rel, cell, player: shield.player, shield: true };
    }
    return null;
}

function walk(state, player, index, { fromRel, forward, back, bounceReason = null, blocker = null, blockerShield = false }, events) {
    const chess = state.players[player].chesses[index];
    const path = [];
    let rel = fromRel;

    for (let i = 0; i < forward; i++) {
        rel += 1;
        path.push({ rel, cell: cellOf(player, rel) });
    }

    const finished = rel === TRACK_END && back === 0;

    for (let i = 0; i < back && rel > LAUNCH; i++) {
        rel -= 1;
        path.push({ rel, cell: cellOf(player, rel) });
    }

    chess.pos = rel;
    events.push({ type: 'walk', player, chess: index, from: fromRel, to: rel, path, bounced: back > 0, bounceReason, bounceSteps: back, blocker, shield: blockerShield });

    if (finished) {
        chess.finished = true;
        chess.shield = false;
        chess.freeze = 0;
        events.push({ type: 'finish', player, chess: index });
    }
    return finished;
}

/** 敌方停在护盾格上：护盾与来者同归于尽，积分口径与撞上[叠子]一致 */
function shieldCrash(state, player, index, target, events) {
    const victimChess = state.players[target.player].chesses[target.index];
    const victimPos = victimChess.pos;
    let reward = 0;
    let gain = 0;
    // 欢乐模式没有击败积分；遥控骰子撞的也不给分（与常规击败同一口径）
    if (!state.happy && state.diceItem !== 'remote-dice') {
        reward = beatReward(state, victimPos);
        gain = grantEnergy(state, player, reward);
    }
    sendHome(state, player, index);
    sendHome(state, target.player, target.index);
    events.push({
        type: 'collide',
        player,
        targetPlayer: target.player,
        cell: target.cell,
        chesses: [{ player: target.player, index: target.index }],
        reward,
        energy: gain,
        shield: true,
    });
}

/** 同格陷阱按部署顺序排好；先部署的先生效 */
function trapsAtCell(state, cell) {
    return (state.traps || [])
        .filter((trap) => trap.cell === cell)
        .sort((a, b) => a.order - b.order);
}

/** 棋子踩中异方陷阱：移除陷阱 + 按普通击败结算（积分/击败/称号都走同一条线） */
function triggerTrapAt(state, player, index, cell, events) {
    const trap = trapsAtCell(state, cell).find((item) => item.owner !== player);
    if (!trap) return false;
    state.traps = state.traps.filter((item) => item !== trap);
    events.push({ type: 'trap_trigger', player: trap.owner, targetPlayer: player, chess: index, cell, order: trap.order });
    const victimPos = state.players[player].chesses[index].pos;
    sendHome(state, player, index);
    state.players[trap.owner].defeats += 1;
    const isRemoteDice = state.diceItem === 'remote-dice';
    const reward = isRemoteDice ? 0 : beatReward(state, victimPos);
    const gain = isRemoteDice ? 0 : grantEnergy(state, trap.owner, reward);
    events.push({ type: 'beat', player: trap.owner, targetPlayer: player, chess: index, cell, itemRoll: state.diceItem, reward, energy: gain, trap: true });
    return true;
}

/** 无人机踩中陷阱：陷阱消失、无人机清除，赏金按击落无人机结算 */
function triggerTrapForDrone(state, cell, events) {
    const trap = trapsAtCell(state, cell)[0];
    if (!trap) return false;
    state.traps = state.traps.filter((item) => item !== trap);
    state.drone = null;
    events.push({ type: 'trap_trigger', player: trap.owner, targetPlayer: null, cell, order: trap.order, drone: true });
    const reward = DRONE_BOUNTY;
    const gain = grantEnergy(state, trap.owner, reward);
    events.push({ type: 'drone_down', player: trap.owner, cell, reward, energy: gain, trap: true });
    return true;
}

function resolveMove(state, player, index, events) {
    const chess = state.players[player].chesses[index];
    const dice = state.dice;

    if (chess.pos === BASE) {
        chess.pos = LAUNCH;
        state.players[player].totalDistance += 1;
        events.push({ type: 'launch', player, chess: index, to: LAUNCH });
        emitStack(state, player, LAUNCH, events);
        return;
    }

    const fromRel = chess.pos;
    let moveDice = dice;
    const freezeBefore = Number(chess.freeze) || 0;
    if (freezeBefore > 0) {
        const spent = Math.min(freezeBefore, dice);
        chess.freeze = freezeBefore - spent;
        moveDice = dice - spent;
        events.push({
            type: 'thaw',
            player,
            chess: index,
            from: fromRel,
            cell: cellOf(player, fromRel),
            spent,
            freeze: chess.freeze,
            remaining: moveDice,
        });
        if (moveDice === 0) return;
    }
    // 自己移动这颗棋子的那一刻，护盾就失效了（护盾是「钉在原地」的防守道具）
    if (chess.shield) chess.shield = false;
    state.players[player].totalDistance += moveDice;

    // 欢乐模式下[叠子]不阻挡，但[护盾]照常生效，因此这里只查护盾
    const stack = stackInMovePath(state, player, fromRel, moveDice, { onlyShield: state.happy });
    const stackCrash = Boolean(stack && stack.isExactHit);
    const stackBounce = Boolean(stack && stack.needsBounce);
    // 欢乐模式不做终点反弹，超出就停在终点
    const overshootRaw = fromRel + moveDice > TRACK_END ? fromRel + moveDice - TRACK_END : 0;
    const overshoot = state.happy ? 0 : overshootRaw;

    let forward = moveDice;
    if (stackCrash || stackBounce) forward = stack.distance;
    else if (overshootRaw) forward = TRACK_END - fromRel;

    let back = 0;
    if (stackBounce) back = Math.min(stack.remaining, fromRel + forward - LAUNCH);
    else if (overshoot) back = overshoot;

    const bounceReason = stackBounce ? (stack.shield ? 'shield' : 'stack') : (overshoot ? 'overshoot' : null);
    const blocker = stackBounce ? stack.player : null;
    const blockerShield = Boolean(stackBounce && stack.shield);
    const finished = walk(state, player, index, { fromRel, forward, back, bounceReason, blocker, blockerShield }, events);
    if (finished) {
        if (state.players[player].chesses.every((c) => c.finished)) state.winner = player;
        return;
    }

    if (!state.happy && triggerTrapAt(state, player, index, cellOf(player, chess.pos), events)) return;

    if (stackCrash) {
        // 被撞回家的每颗棋子都按击败结算给撞的人加分（落点要在送回基地之前量）。
        // 遥控骰子撞的同样不给分，和单颗击败一致；累计值另记一份未截断的 reward 供显示
        let gain = 0;
        let reward = 0;
        if (!state.happy && state.diceItem !== 'remote-dice') {
            for (const victim of stack.cells) {
                const victimPos = state.players[victim.player].chesses[victim.index].pos;
                const each = beatReward(state, victimPos);
                reward += each;
                gain += grantEnergy(state, player, each);
            }
        }
        sendHome(state, player, index);
        for (const victim of stack.cells) sendHome(state, victim.player, victim.index);
        events.push({ type: 'collide', player, targetPlayer: stack.player, cell: stack.cell, chesses: stack.cells, reward, energy: gain, shield: Boolean(stack.shield) });
        return;
    }

    if (stackBounce || overshoot) {
        // 挡下一次反弹后护盾消失
        if (stackBounce && stack.shield) clearShield(state, stack.player, stack.cells[0].index);
        // 回退/超点后恰好停在别的敌方护盾上：同归于尽
        const landedShield = shieldAtCell(state, cellOf(player, chess.pos), player);
        if (landedShield) {
            shieldCrash(state, player, index, landedShield, events);
            return;
        }
        if (!state.happy && triggerTrapAt(state, player, index, cellOf(player, chess.pos), events)) return;
        if (state.happy) {
            happyCollision(state, player, index, events);
            return;
        }
        beatAtCell(state, cellOf(player, chess.pos), player, events);
        if (stackBounce) {
            handleSpecialPositions(state, player, index, chess.pos, events);
            beatAtCell(state, cellOf(player, chess.pos), player, events);
            emitStack(state, player, chess.pos, events);
        }
        return;
    }

    // 终点通道里没有护盾，正常落点只需覆盖主轨道这一种情况
    const landingShield = shieldAtCell(state, cellOf(player, chess.pos), player);
    if (landingShield) {
        shieldCrash(state, player, index, landingShield, events);
        return;
    }

    if (!state.happy && triggerTrapAt(state, player, index, cellOf(player, chess.pos), events)) return;

    // 欢乐模式整条落点链路（落点/跳子终点/飞棋终点逐个判碰撞 + 奖励步数 + 连锁）都由 happyCollision 走完
    if (state.happy) {
        happyCollision(state, player, index, events);
        emitStack(state, player, state.players[player].chesses[index].pos, events);
        return;
    }

    beatAtCell(state, cellOf(player, chess.pos), player, events);
    handleSpecialPositions(state, player, index, chess.pos, events);
    beatAtCell(state, cellOf(player, chess.pos), player, events);
    emitStack(state, player, chess.pos, events);
}

function handleSpecialPositions(state, player, index, rel, events) {
    const crossStack = state.happy ? null : opponentStackAtCross(state, player);
    const blocked = Boolean(crossStack);

    if (rel === 14) {
        jump(state, player, index, rel + JUMP_STEP, events);
        if (blocked) {
            events.push({ type: 'blocked', reason: 'cross-stack', player, chess: index, cell: crossCellOf(player), targetPlayer: crossStack.player });
            return true;
        }
        if (state.players[player].chesses[index].pos === FLY_ENTRY) {
            fly(state, player, index, FLY_EXIT, events);
        }
        return true;
    }

    if (rel === FLY_ENTRY) {
        beatAtCell(state, cellOf(player, rel), player, events);
        if (blocked) {
            events.push({ type: 'blocked', reason: 'cross-stack', player, chess: index, cell: crossCellOf(player), targetPlayer: crossStack.player });
            jump(state, player, index, rel + JUMP_STEP, events);
            return true;
        }
        fly(state, player, index, FLY_EXIT, events);
        if (state.players[player].chesses[index].pos === FLY_EXIT) {
            jump(state, player, index, FLY_EXIT + JUMP_STEP, events);
        }
        return true;
    }

    const target = nextJumpRel(rel);
    if (target !== null) {
        jump(state, player, index, target, events);
        return true;
    }

    return false;
}

function jump(state, player, index, targetRel, events) {
    const chess = state.players[player].chesses[index];
    const fromRel = chess.pos;
    const fromCell = cellOf(player, fromRel);
    const targetCell = cellOf(player, targetRel);

    const inPath = stackInJumpPath(state, player, fromRel, targetRel);
    if (inPath) {
        events.push({ type: 'blocked', reason: inPath.shield ? 'jump-shield-in-path' : 'jump-stack-in-path', player, chess: index, cell: inPath.cell, targetPlayer: inPath.player });
        beatAtCell(state, fromCell, player, events);
        return;
    }

    const targetTrapped = !state.happy && trapsAtCell(state, targetCell).some((trap) => trap.owner !== player);
    if (targetTrapped) {
        beatAtCell(state, fromCell, player, events);
        events.push({ type: 'jump', player, chess: index, from: fromRel, to: targetRel, path: [fromRel, targetRel] });
        chess.pos = targetRel;
        state.players[player].totalDistance += targetRel - fromRel;
        triggerTrapAt(state, player, index, targetCell, events);
        return;
    }

    const targetStack = stackAtCell(state, targetCell);
    if (targetStack && targetStack.player !== player) {
        events.push({ type: 'blocked', reason: 'jump-target-stack', player, chess: index, cell: targetCell, targetPlayer: targetStack.player });
        beatAtCell(state, fromCell, player, events);
        return;
    }

    // 护盾的落点同样挡人（不会同归于尽，因为这只棋子根本没跳过去）
    const targetShield = shieldAtCell(state, targetCell, player);
    if (targetShield) {
        events.push({ type: 'blocked', reason: 'jump-target-shield', player, chess: index, cell: targetCell, targetPlayer: targetShield.player });
        beatAtCell(state, fromCell, player, events);
        return;
    }

    beatAtCell(state, fromCell, player, events);
    events.push({ type: 'jump', player, chess: index, from: fromRel, to: targetRel, path: [fromRel, targetRel] });
    chess.pos = targetRel;
    state.players[player].totalDistance += targetRel - fromRel;
    if (!state.happy && triggerTrapAt(state, player, index, targetCell, events)) return;
    beatAtCell(state, targetCell, player, events);
}

function fly(state, player, index, targetRel, events) {
    const chess = state.players[player].chesses[index];
    const fromRel = chess.pos;
    const targetCell = cellOf(player, targetRel);

    if (!state.happy) {
        const crossStack = opponentStackAtCross(state, player);
        if (crossStack) {
            events.push({ type: 'blocked', reason: 'cross-stack', player, chess: index, cell: crossCellOf(player), targetPlayer: crossStack.player });
            return;
        }
        const targetTrapped = trapsAtCell(state, targetCell).some((trap) => trap.owner !== player);
        if (targetTrapped) {
            events.push({ type: 'fly', player, chess: index, from: fromRel, to: targetRel, path: [fromRel, targetRel] });
            chess.pos = targetRel;
            state.players[player].totalDistance += targetRel - fromRel;
            triggerTrapAt(state, player, index, targetCell, events);
            return;
        }
        const targetStack = stackAtCell(state, targetCell);
        if (targetStack && targetStack.player !== player) {
            sendHome(state, player, index);
            for (const victim of targetStack.cells) sendHome(state, victim.player, victim.index);
            events.push({ type: 'collide', player, targetPlayer: targetStack.player, cell: targetCell, chesses: targetStack.cells });
            return;
        }
    }

    // 落在敌方护盾上：与撞叠子同归于尽（欢乐模式同样生效）
    const targetShield = shieldAtCell(state, targetCell, player);
    if (targetShield) {
        shieldCrash(state, player, index, targetShield, events);
        return;
    }

    events.push({ type: 'fly', player, chess: index, from: fromRel, to: targetRel, path: [fromRel, targetRel] });
    chess.pos = targetRel;
    state.players[player].totalDistance += targetRel - fromRel;
    if (!state.happy && triggerTrapAt(state, player, index, targetCell, events)) return;

    const cross = crossCellOf(player);
    // 交叉点是两两共用的（1/3、2/4），2 人局或 3 人局里对家可能根本不在局中
    const opposite = state.players[OPPOSITE[player]];
    const opponentAtCross = Boolean(opposite) && opposite.chesses.some(
        (c) => !c.finished && c.pos === RUNWAY_START + CROSS_STEP - 1
    );
    if (opponentAtCross) beatAtCell(state, cross, player, events, { allowCross: true });

    beatAtCell(state, targetCell, player, events);
}

function rollDie(rng, max = 6) {
    return 1 + Math.floor(rng() * max);
}

function requireTurn(state, playerId, phase) {
    if (state.currentPlayer !== playerId) throw new Error(`当前轮到玩家 ${state.currentPlayer}`);
    if (state.phase !== phase) throw new Error(`阶段 ${state.phase} 不接受该操作`);
}

function requireTurnIn(state, playerId, phases) {
    if (state.currentPlayer !== playerId) throw new Error(`当前轮到玩家 ${state.currentPlayer}`);
    if (!phases.includes(state.phase)) throw new Error(`阶段 ${state.phase} 不接受该操作`);
}

function endTurn(state, events) {
    state.consecutiveSixes = 0;
    state.dice = null;
    state.diceItem = false;
    state.phase = 'rolling';
    state.turn += 1;
    state.currentIndex = (state.currentIndex + 1) % state.order.length;
    state.currentPlayer = state.order[state.currentIndex];
    state.pendingItem = null;
    events.push({ type: 'turn', player: state.currentPlayer });
}

/** 道具模式下扣钱：买不起或没开道具模式一律拒绝 */
function chargeItem(state, player, item) {
    const cost = ITEM_COSTS[item];
    if (!state.skillMode) throw new Error('本局未开启道具模式');
    if (cost === undefined) throw new Error(`未知道具 ${item}`);
    // 房间可以只开放部分道具：集合外的道具即使价目表里有也不能买
    if (!isItemEnabled(state, item)) throw new Error(`本局未启用道具 ${item}`);
    if (item === 'drone') {
        if (state.happy) throw new Error('欢乐模式不支持无人机');
        if (state.drone) throw new Error('场上已有无人机');
    }
    if (item === 'trap' && state.happy) throw new Error('欢乐模式不支持陷阱');
    if ((state.energy[player] || 0) < cost) throw new Error(`积分不足：${item} 需要 ${cost}`);
    // 盲盒是落后方的翻盘手段，积分够高时禁止再摇
    if (item === 'mysteryBox' && (state.energy[player] || 0) >= MYSTERY_BOX_MAX) {
        throw new Error(`积分已达 ${MYSTERY_BOX_MAX}，盲盒不可使用`);
    }
    state.energy[player] -= cost;
    return cost;
}

/** 买下道具只记激活态，真正的效果等选点/选子落地（盲盒当场开盒并交出回合） */
function activateItem(state, player, item, events, rng) {
    const cost = chargeItem(state, player, item);

    if (item === 'mysteryBox') {
        // 开盒数值由引擎摇，客户端只负责演出，刷新/回放都不会再对不上号
        const amount = Math.floor(rng() * (MYSTERY_BOX_MAX + 1));
        const gain = grantEnergy(state, player, amount);
        events.push({ type: 'mystery_box', player, cost, amount, energy: gain });
        endTurn(state, events);
        return;
    }

    if (item === 'drone') {
        // 投放后立即交出回合：无人机从下一位玩家起才可能被操控
        const cell = deployDrone(state, player, rng);
        events.push({ type: 'item_activate', player, item, cost });
        events.push({ type: 'drone_deploy', player, cell });
        endTurn(state, events);
        return;
    }

    state.pendingItem = { player, item, cost };
    events.push({ type: 'item_activate', player, item, cost });
}

/** 陷阱选格：只允许主轨道空位；其他玩家的陷阱不挡格，允许叠格 */
function deployTrap(state, player, cell, events) {
    const old = (state.traps || []).find((trap) => trap.owner === player);
    if (old) state.traps = state.traps.filter((trap) => trap !== old);
    state.trapOrder = (state.trapOrder || 0) + 1;
    state.traps.push({ owner: player, cell, order: state.trapOrder });
    state.pendingItem = null;
    events.push({ type: 'trap_deploy', player, cell, order: state.trapOrder, replaced: old ? old.cell : null });
    endTurn(state, events);
}

/** 取消已激活的道具：预扣的积分原样退回，免得选不出落点时白花钱 */
function cancelItem(state, player, events) {
    const pending = state.pendingItem;
    if (!pending || pending.player !== player) throw new Error('没有待取消的道具');
    grantEnergy(state, player, pending.cost);
    events.push({ type: 'item_cancel', player, item: pending.item, refund: pending.cost });
    state.pendingItem = null;
}

/** 调试动作：直接改棋面，不走规则。只有开了调试通道的服务端才会放进来 */
function applyDebug(state, playerId, action, events, rng) {
    if (action.op === 'dice') {
        // 指定点数就是一次普通掷骰，后面该交回合、该挨三次 6 惩罚都照旧
        const result = apply(state, playerId, { type: 'roll', value: Number(action.value) }, rng);
        Object.assign(state, result.state);
        events.push(...result.events);
        return;
    }
    if (action.op === 'move') {
        const chess = state.players[Number(action.player)]?.chesses[Number(action.chessIndex)];
        if (!chess) throw new Error('棋子不存在');
        const delta = Number(action.delta) || 0;
        chess.pos = delta > 0 ? Math.min(chess.pos + delta, TRACK_END) : Math.max(chess.pos + delta, BASE);
        chess.finished = false;
        return;
    }
    if (action.op === 'finish') {
        // 把当前玩家的棋子逐个送到终点（摆终局用），满了就按引擎的规则判胜
        const player = state.currentPlayer;
        const chesses = state.players[player]?.chesses;
        if (!chesses) throw new Error('玩家不在本局');
        chesses.forEach((chess, index) => {
            chess.pos = TRACK_END;
            chess.finished = true;
            events.push({ type: 'finish', player, chess: index });
        });
        if (chesses.every((chess) => chess.finished)) {
            state.winner = player;
            state.phase = 'ended';
            events.push({ type: 'end', winner: player });
        }
        return;
    }
    if (action.op === 'energy') {
        const player = Number(action.player);
        if (state.energy[player] === undefined) throw new Error('玩家不在本局');
        state.energy[player] = Math.max(0, Math.min(state.maxEnergy || ENERGY_MAX, Number(action.value) || 0));
        return;
    }
    throw new Error('未知调试操作：' + action.op);
}

/** 无人机沿主环前进本回合的点数，并结算落点 */
function resolveDroneMove(state, playerId, events, auto = false) {
    const from = state.drone.cell;
    const path = [];
    let cell = from;
    for (let step = 0; step < state.dice; step++) {
        cell = (cell % RING_LEN) + 1;
        path.push(cell);
    }
    state.drone.cell = cell;
    events.push({ type: 'drone_walk', player: playerId, from, to: cell, path, dice: state.dice, auto });
    if (triggerTrapForDrone(state, cell, events)) return;

    // 中立无人机落地时把所有棋子都算被撞：自己的棋子也一样，只是不给积分
    const isRemoteDice = state.diceItem === 'remote-dice';
    const victims = [];
    for (const id of state.order) {
        state.players[id].chesses.forEach((chess, index) => {
            if (chess.finished || chess.pos === BASE) return;
            if (cellOf(id, chess.pos) === cell) victims.push({ player: id, index, pos: chess.pos });
        });
    }

    // 撞上带盾的棋子：护盾等同叠子，正好停上则双方同归于尽
    if (victims.length === 1) {
        const only = victims[0];
        if (state.players[only.player].chesses[only.index].shield) {
            let reward = 0;
            let gain = 0;
            if (only.player !== playerId && !isRemoteDice) {
                reward = beatReward(state, only.pos);
                gain = grantEnergy(state, playerId, reward);
            }
            sendHome(state, only.player, only.index);
            state.drone = null;
            events.push({
                type: 'drone_collide',
                player: playerId,
                targetPlayer: only.player,
                cell,
                chesses: [{ player: only.player, index: only.index }],
                reward,
                energy: gain,
                own: only.player === playerId,
                kind: 'shield',
            });
            return;
        }
    }

    // 撞上叠子：按原有的同归于尽处理，叠子与无人机一起回基地
    if (victims.length >= 2) {
        let reward = 0;
        let gain = 0;
        for (const victim of victims) {
            sendHome(state, victim.player, victim.index);
            if (victim.player === playerId) continue;
            if (!isRemoteDice) {
                const each = beatReward(state, victim.pos);
                reward += each;
                gain += grantEnergy(state, playerId, each);
            }
        }
        const targetPlayer = victims[0].player;
        state.drone = null;
        events.push({
            type: 'drone_collide',
            player: playerId,
            targetPlayer,
            cell,
            chesses: victims.map((victim) => ({ player: victim.player, index: victim.index })),
            reward,
            energy: gain,
            own: targetPlayer === playerId,
        });
        return;
    }

    for (const victim of victims) {
        sendHome(state, victim.player, victim.index);
        if (victim.player === playerId) {
            events.push({ type: 'drone_own_hit', player: playerId, targetPlayer: victim.player, chess: victim.index, cell });
            continue;
        }
        state.players[playerId].defeats += 1;
        const eachReward = isRemoteDice ? 0 : beatReward(state, victim.pos);
        const gain = isRemoteDice ? 0 : grantEnergy(state, playerId, eachReward);
        events.push({ type: 'beat', player: playerId, targetPlayer: victim.player, chess: victim.index, cell, itemRoll: state.diceItem, reward: eachReward, energy: gain, drone: true });
    }
}

export function apply(state, playerId, action, rng = Math.random) {
    if (state.phase === 'ended') throw new Error('对局已结束');
    const next = structuredClone(state);
    const events = [];

    if (action.type === 'roll') {
        requireTurn(next, playerId, 'rolling');
        const maxDice = action.maxDice || 6;
        const value = action.value ?? rollDie(rng, maxDice);
        if (!Number.isInteger(value) || value < 1 || value > maxDice) throw new Error(`非法点数：${value}`);

        // 遥控骰子先在激活时买了单，这里只消费激活态；不认这笔账就没法白拿道具
        if (action.item === 'remote-dice') {
            const pending = next.pendingItem;
            if (!pending || pending.item !== 'remote-dice' || pending.player !== playerId) {
                throw new Error('遥控骰子尚未激活');
            }
        }
        // 多面骰子在这一掷买下；已经为它激活过就不再收第二遍
        const planned = next.pendingItem;
        const alreadyPaid = Boolean(planned && planned.item === 'polyhedral-dice' && planned.player === playerId);
        const cost = action.item === 'polyhedral-dice' && !alreadyPaid
            ? chargeItem(next, playerId, action.item)
            : 0;
        next.pendingItem = null;

        // 道具骰子只走一次普通行进，不参与连投奖励与三次 6 计数。
        // diceItem 记来源道具（不只是布尔量），刷新后客户端据此还原专属骰面
        const countsSix = !action.noBonus;
        // 掷之前已经连出两个 6：这一手就是「冒险的那一手」，客户端据此给骰子上红光
        const sixesBefore = next.consecutiveSixes;
        next.dice = value;
        next.diceItem = countsSix ? false : (action.item || true);
        next.consecutiveSixes = countsSix && value === 6 ? next.consecutiveSixes + 1 : 0;
        events.push({ type: 'dice', player: playerId, value, item: next.diceItem || null, cost, sixStreak: next.consecutiveSixes });

        if (next.consecutiveSixes >= 3 && !next.happy) {
            // 已经抵达终点的棋子留在终点，不跟着回基地
            const pieces = [];
            next.players[playerId].chesses.forEach((chess, index) => {
                if (chess.finished) return;
                sendHome(next, playerId, index);
                pieces.push(index);
            });
            events.push({ type: 'reset', player: playerId, reason: 'three-sixes', pieces });
            endTurn(next, events);
            return { state: next, events };
        }

        // 欢乐模式不做三次6惩罚，计数清零后照常连投
        if (next.consecutiveSixes >= 3) next.consecutiveSixes = 0;

        if (movableChess(next, playerId, value).length === 0) {
            if (next.drone) {
                // 自己一颗子都动不了时直接替他操控无人机，别让玩家干等
                resolveDroneMove(next, playerId, events, true);
                if (next.dice === 6 && !next.diceItem) {
                    next.dice = null;
                    next.phase = 'rolling';
                    events.push({ type: 'reroll', player: playerId });
                } else {
                    endTurn(next, events);
                }
                return { state: next, events };
            }
            events.push({ type: 'skip', player: playerId, value });
            endTurn(next, events);
            return { state: next, events };
        }

        next.phase = 'selecting';
        return { state: next, events };
    }

    if (action.type === 'move') {
        requireTurn(next, playerId, 'selecting');
        if (!movableChess(next, playerId, next.dice).includes(action.chessIndex)) {
            throw new Error(`棋子 ${action.chessIndex} 当前不可移动`);
        }
        const value = next.dice;
        resolveMove(next, playerId, action.chessIndex, events);

        if (next.winner !== null) {
            next.phase = 'ended';
            events.push({ type: 'end', winner: next.winner });
        } else if (value === 6 && !next.diceItem) {
            // 6 点连投：这一手走完还归他，客户端据此播「获得 [连投奖励]」
            next.dice = null;
            next.phase = 'rolling';
            events.push({ type: 'reroll', player: playerId });
        } else {
            endTurn(next, events);
        }
        return { state: next, events };
    }

    if (action.type === 'drone') {
        requireTurn(next, playerId, 'selecting');
        if (!next.drone) throw new Error('场上没有无人机');
        if (!next.dice) throw new Error('尚未投掷');

        resolveDroneMove(next, playerId, events);

        if (next.dice === 6 && !next.diceItem) {
            next.dice = null;
            next.phase = 'rolling';
            events.push({ type: 'reroll', player: playerId });
        } else {
            endTurn(next, events);
        }
        return { state: next, events };
    }

    if (action.type === 'skip') {
        // 盲盒会在掷骰前直接跳过回合，因此两个阶段都接受
        requireTurnIn(next, playerId, ['rolling', 'selecting']);
        events.push({ type: 'pass', player: playerId, reason: action.reason || null });
        endTurn(next, events);
        return { state: next, events };
    }

    if (action.type === 'item') {
        requireTurnIn(next, playerId, ['rolling', 'selecting']);
        if (action.item) activateItem(next, playerId, action.item, events, rng);
        else cancelItem(next, playerId, events);
        return { state: next, events };
    }

    if (action.type === 'trap') {
        requireTurnIn(next, playerId, ['rolling', 'selecting']);
        if (next.pendingItem?.item !== 'trap' || next.pendingItem.player !== playerId) {
            throw new Error('陷阱尚未激活');
        }
        const cell = Number(action.cell);
        if (!Number.isInteger(cell) || cell < 1 || cell > RING_LEN) throw new Error('陷阱落点无效');
        if (enemyAtCell(next, cell, playerId)) throw new Error('该格已有其他玩家的棋子');
        if (next.drone && next.drone.cell === cell) throw new Error('该格已有无人机');
        deployTrap(next, playerId, cell, events);
        return { state: next, events };
    }

    if (action.type === 'teleport') {
        requireTurnIn(next, playerId, ['rolling', 'selecting']);

        // 传送门也能对无人机用：把它传送到随机空位
        if (action.drone) {
            if (!next.drone) throw new Error('场上没有无人机');
            if (next.pendingItem?.item !== 'teleport' || next.pendingItem.player !== playerId) {
                throw new Error('传送门尚未激活');
            }
            const fromCell = next.drone.cell;
            const free = [];
            for (let cell = 1; cell <= RING_LEN; cell++) {
                if (cell === fromCell) continue;
                if (trapAtCell(next, cell)) continue;
                if (!cellOccupied(next, cell)) free.push(cell);
            }
            if (!free.length) throw new Error('没有可用的空位进行传送');
            const toCell = free[Math.floor(rng() * free.length)];
            next.drone.cell = toCell;
            next.pendingItem = null;
            events.push({ type: 'drone_teleport', player: playerId, from: fromCell, to: toCell });
            if (triggerTrapForDrone(next, toCell, events)) {
                endTurn(next, events);
                return { state: next, events };
            }
            endTurn(next, events);
            return { state: next, events };
        }

        const index = action.chessIndex;
        const chess = next.players[playerId].chesses[index];
        if (!chess) throw new Error(`棋子 ${index} 不存在`);
        // 能传的是「还没到终点」的棋子：起始区和已完成的传不了，终点通道上（51-55）可以传回主轨道
        if (chess.finished || chess.pos === BASE) {
            throw new Error('起始区或已完成的棋子无法传送');
        }
        // 传送门同样先买后用
        if (next.pendingItem?.item !== 'teleport' || next.pendingItem.player !== playerId) {
            throw new Error('传送门尚未激活');
        }
        const to = teleportSpot(next, playerId, chess.pos, rng);
        if (to === null) throw new Error('没有可用的空位进行传送');
        next.pendingItem = null;

        const from = chess.pos;
        if (to > from) next.players[playerId].totalDistance += to - from;
        // 被传送也是「移动了这颗棋子」，钉在原地的护盾不再生效
        chess.shield = false;
        chess.pos = to;
        events.push({ type: 'teleport', player: playerId, chess: index, from, to });
        if (!next.happy && triggerTrapAt(next, playerId, index, cellOf(playerId, to), events)) {
            endTurn(next, events);
            return { state: next, events };
        }
        endTurn(next, events);
        return { state: next, events };
    }

    if (action.type === 'shield') {
        requireTurnIn(next, playerId, ['rolling', 'selecting']);
        const index = action.chessIndex;
        const chess = next.players[playerId].chesses[index];
        if (!chess) throw new Error(`棋子 ${index} 不存在`);
        // 护盾要落在主轨道上才有意义：基地、起飞点、终点通道与已完成的棋子都不能选
        if (chess.finished || chess.pos === BASE || chess.pos === LAUNCH) {
            throw new Error('基地或已完成的棋子无法开启护盾');
        }
        if (chess.pos >= RUNWAY_START) throw new Error('终点通道内的棋子无法开启护盾');
        if (chess.shield) throw new Error('该棋子已开启护盾');
        if ((Number(chess.freeze) || 0) > 0) throw new Error('该棋子已被冰冻，无法开启护盾');
        // 护盾同样先买后用
        if (next.pendingItem?.item !== 'shield' || next.pendingItem.player !== playerId) {
            throw new Error('护盾尚未激活');
        }
        next.pendingItem = null;
        chess.shield = true;
        events.push({ type: 'shield', player: playerId, chess: index, cell: cellOf(playerId, chess.pos) });
        // 上盾要交出一回合：这颗棋子钉在原地，换来对敌方的阻挡
        endTurn(next, events);
        return { state: next, events };
    }

    if (action.type === 'freeze') {
        requireTurnIn(next, playerId, ['rolling', 'selecting']);
        const targetPlayer = Number(action.targetPlayer);
        const index = Number(action.chessIndex);
        const target = next.players[targetPlayer] && next.players[targetPlayer].chesses[index];
        if (!target) throw new Error(`棋子 ${index} 不存在`);
        if (targetPlayer === playerId) throw new Error('只能冻结对手的棋子');
        if (target.finished || target.pos === BASE) throw new Error('只能选择不在基地的对手棋子');
        if ((Number(target.freeze) || 0) > 0) throw new Error('该棋子已被冰冻');
        if (target.shield) throw new Error('该棋子已开启护盾，无法冰冻');
        if (next.pendingItem?.item !== 'freeze-gun' || next.pendingItem.player !== playerId) {
            throw new Error('冰冻枪尚未激活');
        }
        next.pendingItem = null;
        const layers = rollDie(rng, 6);
        target.freeze = layers;
        events.push({
            type: 'freeze',
            player: playerId,
            targetPlayer,
            chess: index,
            layers,
            cell: cellOf(targetPlayer, target.pos),
        });
        endTurn(next, events);
        return { state: next, events };
    }

    if (action.type === 'debug') {
        applyDebug(next, playerId, action, events, rng);
        return { state: next, events };
    }

    throw new Error('未知动作：' + action.type);
}

/**
 * 预览一次动作的结果，不改动传入的状态。
 * apply 本身就是纯函数，预览与执行必然得到同一份结果，AI 推演不会和真实规则分叉。
 * AI 需要试不同的假想点数，因此允许用 dice 覆盖当前骰子值。
 */
export function preview(state, playerId, action, { dice = null, rng = Math.random } = {}) {
    const trial = structuredClone(state);
    if (dice !== null && dice !== undefined) {
        trial.currentPlayer = playerId;
        trial.phase = 'selecting';
        trial.dice = dice;
        trial.diceItem = false;
    }

    try {
        const { state: next, events } = apply(trial, playerId, action, rng);
        return { ok: true, state: next, events };
    } catch (error) {
        return { ok: false, error: error.message, events: [] };
    }
}

export function emptyDefeatMatrix(colors) {
    const matrix = {};
    for (const attacker of colors) {
        matrix[attacker] = {};
        for (const target of colors) {
            if (target !== attacker) matrix[attacker][target] = 0;
        }
    }
    return matrix;
}

export function countBeats(matrix, events) {
    for (const event of events) {
        // 欢乐模式的碰撞按敌方棋子数计入击败统计，普通模式一次击败算一次
        const isBeat = event.type === 'beat';
        const isCollision = event.type === 'collision_bonus';
        const isCollide = event.type === 'collide';
        const isDroneCollide = event.type === 'drone_collide';
        if (!isBeat && !isCollision && !isCollide && !isDroneCollide) continue;
        if (isDroneCollide) {
            // 无人机与叠子同归于尽：只算操控者撞掉的叠子，无人机没有“被击败”的归属
            if (!event.own && matrix[event.player] && matrix[event.player][event.targetPlayer] !== undefined) {
                matrix[event.player][event.targetPlayer] += (event.chesses || []).length || 1;
            }
            continue;
        }
        if (isCollide) {
            // 撞上叠子双方都算被击败：撞的人吃下叠子上所有棋子，叠子主人收下撞上来的那颗
            if (matrix[event.player] && matrix[event.player][event.targetPlayer] !== undefined) {
                matrix[event.player][event.targetPlayer] += (event.chesses || []).length || 1;
            }
            if (matrix[event.targetPlayer] && matrix[event.targetPlayer][event.player] !== undefined) {
                matrix[event.targetPlayer][event.player] += 1;
            }
            continue;
        }
        if (!matrix[event.player] || matrix[event.player][event.targetPlayer] === undefined) continue;
        matrix[event.player][event.targetPlayer] += isCollision ? (event.enemyCount || 1) : 1;
    }
    return matrix;
}

/**
 * 全量快照：客户端拿到后整体替换本地棋面，无需增量合并。
 * 前后端共用同一份定义，避免两边字段漂移。
 *
 * diceItem / pendingItem 是道具的进行中状态（点数来源、已激活未落的道具），
 * energy 是道具模式的积分（非道具局恒为 0）；刷新后都靠快照还原。
 */
export function toSnapshot(state, { gameSessionId = null, seq = 0, events = [], defeatCounts = null, diceValue, progressHistory = null } = {}) {
    const playerChess = {};
    const defeats = {};
    const totalDistance = {};
    const energy = {};

    for (const id of state.order) {
        playerChess[id] = state.players[id].chesses.map((chess) => ({
            position: chess.pos,
            finished: chess.finished,
            shield: Boolean(chess.shield),
            freeze: Number(chess.freeze) || 0,
        }));
        defeats[id] = state.players[id].defeats;
        totalDistance[id] = state.players[id].totalDistance;
        energy[id] = state.energy[id] || 0;
    }

    return {
        type: 'gameSnapshot',
        gameSessionId,
        seq,
        currentPlayer: state.currentPlayer,
        gamePhase: state.phase,
        diceValue: diceValue !== undefined ? diceValue : state.dice,
        diceItem: state.diceItem || false,
        pendingItem: state.pendingItem ? state.pendingItem.item : null,
        droneCell: state.drone ? state.drone.cell : null,
        traps: (state.traps || []).map((trap) => ({ owner: trap.owner, cell: trap.cell, order: trap.order })),
        winner: state.winner,
        consecutiveSixes: state.consecutiveSixes,
        round: state.turn,
        pieceCount: state.players[state.order[0]].chesses.length,
        happyMode: state.happy,
        skillMode: state.skillMode,
        maxEnergy: state.maxEnergy || ENERGY_MAX,
        enabledItems: Array.isArray(state.enabledItems) && state.enabledItems.length
            ? [...state.enabledItems]
            : [...DEFAULT_ENABLED_ITEMS],
        energy,
        playerChess,
        defeats,
        totalDistance,
        defeatCounts: defeatCounts || emptyDefeatMatrix(state.order),
        progressHistory: progressHistory || [],
        events,
    };
}
