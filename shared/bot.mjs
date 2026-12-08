/**
 * AI 决策：只吃引擎状态，返回一个待执行的动作，服务端与单机共用。
 * 走法评分读引擎 preview 的事件流（击败、跳子、飞棋、终点、碰撞都在里面）。
 */
import { ITEM_COSTS, BASE, RUNWAY_START, TRACK_END, RING_LEN, cellOf, chessProgress, movableChess, preview, teleportSpots, planDroneDeployment } from './engine.mjs';
import { isItemEnabled } from './items.mjs';

const SCORE = {
    winNow: 2000,       // 这一步直接赢
    finish: 450,        // 送一块进终点
    beat: 500,          // 击败，另按对手损失加成
    jump: 300,
    fly: 300,
    collision: 550,     // 欢乐模式踩对手换步数
    takeoff: 120,
    bounceWithBeat: 400,
    bounce: 20,
    stackCrash: -200,   // 碰撞事件缺棋子信息时的兜底
    normal: 50,
    step: 12,
    escape: 140,
    danger: 90,
    reroll: 150,
    keepShield: 100,
    keepStack: 60,
    collideOwnBase: 180,
    collideOwnProgress: 4,
    collideEnemyBase: 120,
    collideEnemyProgress: 4,
    shieldBreak: 40,
    droneDown: 160,
    trapHit: 900,
    thaw: 18,
};

/** 该玩家还有几块没到终点 */
function unfinished(state, player, exclude = -1) {
    return state.players[player].chesses.filter((chess, index) => !chess.finished && index !== exclude).length;
}

/** 玩家进度：各棋子的完成度之和，用来判断谁落后 */
export function playerProgress(state, player) {
    return state.players[player].chesses.reduce((sum, chess) => sum + chessProgress(chess.pos, chess.finished), 0);
}

// 落后判据：playerProgress 是各棋子完成度之和（4 子局满分 400）
const BEHIND_GAP = 25;
const FAR_BEHIND_GAP = 60;

function isBehind(state, player, gap = BEHIND_GAP) {
    const mine = playerProgress(state, player);
    const best = Math.max(...state.order.map((id) => (id === player ? -1 : playerProgress(state, id))));
    return best - mine >= gap;
}

function isFarBehind(state, player) {
    return isBehind(state, player, FAR_BEHIND_GAP);
}

/** 被击败那一格的对手推进到什么程度（越接近终点，打掉越值） */
function victimProgressAt(state, victim, cell) {
    let best = 0;
    for (const chess of state.players[victim].chesses) {
        if (chess.finished || chess.pos === BASE) continue;
        if (cellOf(victim, chess.pos) === cell) best = Math.max(best, chessProgress(chess.pos));
    }
    return best;
}

function canReachCell(state, enemyPlayer, chess, cell, maxSteps = 6) {
    if (chess.finished || chess.pos === BASE || chess.pos >= RUNWAY_START) return false;
    for (let step = 1; step <= maxSteps; step++) {
        if (cellOf(enemyPlayer, chess.pos + step) === cell) return true;
    }
    return false;
}

function threatAtCell(state, player, cell) {
    if (!Number.isInteger(cell) || cell <= 0) return 0;
    let count = 0;
    for (const id of state.order) {
        if (id === player) continue;
        for (const chess of state.players[id].chesses) {
            if (canReachCell(state, id, chess, cell)) count += 1;
        }
    }
    return count;
}

/** 一个候选走法值多少分（分数一样时取走得最远的） */
function scoreMove(state, player, chessIndex, dice, options = {}) {
    const itemRoll = Boolean(options.itemRoll);
    const remoteItem = options.remoteItem !== undefined ? Boolean(options.remoteItem) : state.diceItem === 'remote-dice';
    const result = preview(state, player, { type: 'move', chessIndex }, { dice });
    if (!result.ok) return null;

    const events = result.events;
    const first = events[0];
    const has = (type) => events.some((event) => event.type === type);
    const movingChess = state.players[player].chesses[chessIndex];
    const startPos = movingChess.pos;
    const startCell = cellOf(player, startPos);
    const startThreat = movingChess.shield ? 0 : threatAtCell(state, player, startCell);
    let score = 0;
    let ownBeat = false;

    if (has('finish')) {
        score += unfinished(state, player, chessIndex) === 0 ? SCORE.winNow : SCORE.finish;
    }
    for (const event of events) {
        if (event.type === 'beat' && event.player === player) {
            ownBeat = true;
            score += SCORE.beat + victimProgressAt(state, event.targetPlayer, event.cell) * 3;
        }
        if (event.type === 'trap_trigger' && (event.targetPlayer === player || (event.drone && event.player !== player))) {
            score -= SCORE.trapHit;
        }
        if (event.type === 'thaw') score -= SCORE.thaw + (event.spent || 0) * 8;
        if (event.type === 'jump') score += SCORE.jump;
        if (event.type === 'fly') score += SCORE.fly;
        if (event.type === 'collision_bonus') {
            score += SCORE.collision + (event.enemyCount || 1) * 100 + (event.steps || 0) * 15;
        }
        if (event.type === 'collide') {
            if (state.happy) {
                score += SCORE.collision;
            } else {
                let value = -(SCORE.collideOwnBase + chessProgress(startPos) * SCORE.collideOwnProgress);
                let victims = 0;
                for (const victim of event.chesses || []) {
                    const enemyChess = state.players[victim.player] && state.players[victim.player].chesses[victim.index];
                    if (!enemyChess) continue;
                    victims += 1;
                    value += SCORE.collideEnemyBase + chessProgress(enemyChess.pos) * SCORE.collideEnemyProgress;
                }
                if (!victims) value += SCORE.stackCrash;
                if (event.shield) value += SCORE.shieldBreak;
                if (!remoteItem) value += (event.reward || 0) * 2;
                score += value;
            }
        }
        if (event.type === 'blocked' && typeof event.reason === 'string' && event.reason.includes('shield')) {
            score -= 40;
        }
        if (event.type === 'drone_down' && event.player === player) score += SCORE.droneDown;
    }

    const walked = events.find((event) => event.type === 'walk');
    if (walked) {
        score += (walked.to - walked.from) * SCORE.step;
        const finalChess = result.state.players[player].chesses[chessIndex];
        const finalCell = finalChess && !finalChess.finished ? cellOf(player, finalChess.pos) : null;
        const landThreat = threatAtCell(result.state, player, finalCell);
        const escaped = Math.min(3, Math.max(0, startThreat - landThreat));
        const entered = Math.min(3, Math.max(0, landThreat - startThreat));
        score += escaped * SCORE.escape;
        score -= entered * SCORE.danger;
        if (walked.bounceReason === 'shield') score += SCORE.shieldBreak;
    }

    if (startPos >= 1 && startPos < RUNWAY_START && !has('finish') && result.state.winner === null) {
        if (movingChess.shield) {
            score -= SCORE.keepShield;
        } else {
            const stacked = state.players[player].chesses.some((chess, index) => (
                index !== chessIndex && !chess.finished && chess.pos >= 1 && chess.pos < RUNWAY_START
                && cellOf(player, chess.pos) === startCell
            ));
            if (stacked) score -= SCORE.keepStack;
        }
    }

    if (first && first.type === 'launch') {
        let takeoff = SCORE.takeoff;
        if (itemRoll) takeoff = Math.max(10, 80 - dice * 6);
        const hasPieceOut = state.players[player].chesses.some((chess) => (
            !chess.finished && chess.pos !== BASE
        ));
        if (!hasPieceOut) takeoff += 300;
        score += takeoff;
    } else if (walked && walked.bounced) {
        score += ownBeat ? SCORE.bounceWithBeat : SCORE.bounce;
    } else if (!has('finish') && !ownBeat && !has('jump') && !has('fly') && !has('collision_bonus') && !has('collide')) {
        score += SCORE.normal;
    }

    if (dice === 6 && !itemRoll && result.state.winner === null) score += SCORE.reroll;

    return { score, dice };
}

/** 给定点数下最划算的走法 */
function bestMove(state, player, dice, movable = movableChess(state, player, dice), options = {}) {
    let best = null;
    for (const chessIndex of movable) {
        const scored = scoreMove(state, player, chessIndex, dice, options);
        if (!scored) continue;
        if (!best || scored.score > best.score) best = { ...scored, chessIndex };
    }
    return best;
}

/** 遥控骰子里最划算的一掷：优先能直接赢/终点，其次能击败 */
function bestDiceValue(state, player) {
    let best = null;
    for (let value = 1; value <= 6; value++) {
        const movable = movableChess(state, player, value);
        if (!movable.length) continue;
        const scored = bestMove(state, player, value, movable, { itemRoll: true, remoteItem: true });
        if (!scored) continue;
        const worth = scored.score + value * 0.1; // 同分时走得远一点
        if (!best || worth > best.worth) best = { value, worth, score: scored.score, chessIndex: scored.chessIndex };
    }
    return best;
}

function hasChessOnTrack(state, player) {
    return state.players[player].chesses.some((chess) => !chess.finished && chess.pos >= 0 && chess.pos < TRACK_END);
}

function teleportPick(state, player) {
    const chess = state.players[player].chesses
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !item.finished && item.pos >= 0 && item.pos < 51)
        .sort((a, b) => a.item.pos - b.item.pos)[0];
    if (!chess) return null;
    if (!teleportSpots(state, player, chess.item.pos).length) return null;
    return { chessIndex: chess.index };
}

/** 场上（主轨道上）还有几颗己方棋子，基地里和已进终点的不算 */
function onTrackCount(state, player) {
    return state.players[player].chesses.filter((chess) => !chess.finished && chess.pos >= 0 && chess.pos < RUNWAY_START).length;
}

function legalTrapCells(state, player) {
    const out = [];
    for (let cell = 1; cell <= RING_LEN; cell++) {
        if (state.drone && state.drone.cell === cell) continue;
        let occupied = false;
        for (const id of state.order) {
            if (id === player) continue;
            for (const chess of state.players[id].chesses) {
                if (chess.finished || chess.pos < 0) continue;
                if (cellOf(id, chess.pos) === cell) {
                    occupied = true;
                    break;
                }
            }
            if (occupied) break;
        }
        if (!occupied) out.push(cell);
    }
    return out;
}

function trapPlacementCell(state, player, { requireTarget = false, minTargetProgress = 0 } = {}) {
    const legal = legalTrapCells(state, player);
    if (!legal.length) return null;
    const legalSet = new Set(legal);
    const ranked = state.order
        .filter((id) => id !== player)
        .sort((a, b) => playerProgress(state, b) - playerProgress(state, a));
    for (const id of ranked) {
        const targets = state.players[id].chesses
            .filter((chess) => !chess.finished && chess.pos >= 1 && chess.pos < RUNWAY_START);
        if (!targets.length) continue;
        const targetPos = Math.max(...targets.map((chess) => chess.pos));
        if (requireTarget && chessProgress(targetPos) < minTargetProgress) continue;
        const targetCell = cellOf(id, targetPos);
        for (let step = 1; step <= 6; step++) {
            const cell = ((targetCell - 1 + step) % RING_LEN) + 1;
            if (legalSet.has(cell)) return cell;
        }
    }
    return requireTarget ? null : legal[0];
}

/**
 * 这颗棋子身后 1~6 步内能碰到它的敌方棋子数。
 * 护盾只挡主轨道上的威胁：敌方走到护盾格会被弹回，正好停上则同归于尽。
 */
function shieldThreats(state, player, chessIndex) {
    const mine = state.players[player].chesses[chessIndex];
    const cell = cellOf(player, mine.pos);
    return threatAtCell(state, player, cell);
}

/** 上盾的对象：主轨道上威胁最大、且还没带盾的己方棋子（威胁相同时取走得最远的） */
function shieldPick(state, player) {
    const chess = state.players[player].chesses
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !item.finished && item.pos >= 1 && item.pos < RUNWAY_START && !item.shield && !(Number(item.freeze) || 0))
        .map(({ item, index }) => ({ item, index, threats: shieldThreats(state, player, index) }))
        .sort((a, b) => b.threats - a.threats || b.item.pos - a.item.pos)[0];
    return chess ? { chessIndex: chess.index, threats: chess.threats } : null;
}

function freezePick(state, player) {
    let best = null;
    for (const id of state.order) {
        if (id === player) continue;
        state.players[id].chesses.forEach((chess, index) => {
            if (chess.finished || chess.pos === BASE) return;
            if ((Number(chess.freeze) || 0) > 0) return;
            if (chess.shield) return;
            const progress = chessProgress(chess.pos);
            if (!best || progress > best.progress) best = { targetPlayer: id, chessIndex: index, progress };
        });
    }
    return best;
}

/**
 * 该玩家下一步做什么。
 * difficulty：'hard' 会买道具并挑最优的棋子和点数；'easy' 不碰道具、选子随机。
 * @returns {Object|null} 引擎动作；返回 null 表示这一步没有可做的（例如无子可动，由引擎自己跳过）
 */
export function chooseAction(state, player, { rng = Math.random, difficulty = 'hard', disabledItems = [] } = {}) {
    if (state.phase === 'ended' || state.currentPlayer !== player) return null;
    const hard = difficulty === 'hard';
    const energy = state.energy[player] || 0;

    // 道具：只有困难难度才买，顺序为 遥控 → 无人机 → 传送门 → 盲盒 → 多面骰 → 护盾
    // 只在本局启用的集合里挑；房间没开放的道具买了也会被引擎拒
    if (hard && state.phase === 'rolling' && state.skillMode && !state.pendingItem) {
        const threat = bestDiceValue(state, player);
        if (threat && threat.score >= SCORE.beat && energy >= ITEM_COSTS['remote-dice'] && isItemEnabled(state, 'remote-dice')) {
            return { type: 'item', item: 'remote-dice' };
        }
        if (!state.drone && !state.happy && energy >= ITEM_COSTS.drone && isItemEnabled(state, 'drone')) {
            const myBest = state.players[player].chesses.reduce((best, chess) => (
                chess.finished ? best : Math.max(best, chessProgress(chess.pos))
            ), 0);
            const plan = planDroneDeployment(state, player);
            if (myBest < 85 && plan.target && plan.directed.length) {
                const gap = playerProgress(state, plan.target.player) - playerProgress(state, player);
                const targetProgress = chessProgress(plan.target.pos);
                if (gap >= 30 && (targetProgress >= 65 || (targetProgress >= 50 && gap >= 60))) {
                    return { type: 'item', item: 'drone' };
                }
            }
        }
        if (isBehind(state, player) && hasChessOnTrack(state, player) && energy >= ITEM_COSTS.teleport && teleportPick(state, player) && isItemEnabled(state, 'teleport')) {
            return { type: 'item', item: 'teleport' };
        }
        if (isFarBehind(state, player) && energy >= ITEM_COSTS.mysteryBox && energy < ITEM_COSTS.teleport && isItemEnabled(state, 'mysteryBox')) {
            return { type: 'item', item: 'mysteryBox' };
        }
        if (isBehind(state, player) && hasChessOnTrack(state, player) && energy >= ITEM_COSTS['polyhedral-dice'] && isItemEnabled(state, 'polyhedral-dice')) {
            return { type: 'roll', item: 'polyhedral-dice' };
        }
        if (!disabledItems.includes('trap') && isItemEnabled(state, 'trap') && !state.happy
            && energy >= ITEM_COSTS.trap + 10
            && !(state.traps || []).some((trap) => trap.owner === player)) {
            const trapCell = trapPlacementCell(state, player, { requireTarget: true, minTargetProgress: 40 });
            if (trapCell !== null) return { type: 'item', item: 'trap' };
        }
        // 护盾移动就失效：场上只剩一颗子，或身后 1~6 步无威胁时不买
        const shieldTarget = shieldPick(state, player);
        if (!isBehind(state, player) && energy >= ITEM_COSTS.shield && isItemEnabled(state, 'shield')
            && onTrackCount(state, player) >= 2 && shieldTarget && shieldTarget.threats > 0) {
            return { type: 'item', item: 'shield' };
        }
        const freezeTarget = freezePick(state, player);
        if (freezeTarget && freezeTarget.progress >= 45
            && energy >= ITEM_COSTS['freeze-gun'] && isItemEnabled(state, 'freeze-gun')) {
            return { type: 'item', item: 'freeze-gun' };
        }
    }

    // 买下的道具还欠一次落地（人类买了道具被托管时也要替他把这一手走完，所以不看难度）
    if (state.pendingItem && state.pendingItem.player === player) {
        if (state.pendingItem.item === 'remote-dice') {
            const best = bestDiceValue(state, player);
            return { type: 'roll', value: best ? best.value : undefined, maxDice: 6, noBonus: true, item: 'remote-dice' };
        }
        if (state.pendingItem.item === 'teleport') {
            const target = teleportPick(state, player);
            if (target) return { type: 'teleport', chessIndex: target.chessIndex };
        }
        if (state.pendingItem.item === 'shield') {
            const target = shieldPick(state, player);
            if (target) return { type: 'shield', chessIndex: target.chessIndex };
        }
        if (state.pendingItem.item === 'freeze-gun') {
            const target = freezePick(state, player);
            if (target) return { type: 'freeze', targetPlayer: target.targetPlayer, chessIndex: target.chessIndex };
            return { type: 'item', item: null };
        }
        if (state.pendingItem.item === 'trap') {
            const cell = trapPlacementCell(state, player);
            if (cell !== null) return { type: 'trap', cell };
            return { type: 'item', item: null };
        }
    }

    if (state.phase === 'rolling') return { type: 'roll' };

    if (state.phase === 'selecting') {
        const movable = movableChess(state, player, state.dice);
        if (!hard) {
            // 简单难度：可动棋子里随机挑一颗；自己没子可动时，场上有无人机就动它
            if (!movable.length) return state.drone ? { type: 'drone' } : null;
            return { type: 'move', chessIndex: movable[Math.floor(rng() * movable.length)] };
        }
        const itemRoll = Boolean(state.diceItem);
        const best = movable.length ? bestMove(state, player, state.dice, movable, { itemRoll, remoteItem: state.diceItem === 'remote-dice' }) : null;
        if (best) return { type: 'move', chessIndex: best.chessIndex };
        if (state.drone) return { type: 'drone' };
    }
    return null;
}
