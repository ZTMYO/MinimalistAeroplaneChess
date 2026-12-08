import { playerNameManager } from './playerNameManager.js';
import { gameState } from './gameState.js';
import { energyIconSvg } from './itemCatalog.js';
import { ITEM_BY_ID } from '../../shared/items.mjs';

// 战报里的道具名以注册表为准，别再拿中文字符串硬比
const itemNameOf = (id) => ITEM_BY_ID[id]?.name || '';

// 同一颗棋子的连续动作：跳子落到自己棋子上接飞棋，再接碰撞奖励。
// 这些不是「又选了一颗棋子」，战报里要并进同一条。
const CHAINED_MOVE_TYPES = new Set(['jump', 'fly', 'bonus']);

class GameInfo {
    constructor() {
        this.gameState = gameState;
        this.infoContainer = null;
        this.chatContainer = null;
        this.maxMessages = 50;
        // 标记用户是否正在与消息容器交互（鼠标悬停/触摸）
        this.isUserInteracting = false;
        this.isChatInteracting = false;
        this.currentPanel = 'game'; // 'game' 或 'chat'
        this.panelSwitchBound = false; // 标记面板切换按钮事件是否已绑定
        // 静默模式：重建历史战报期间打开，历史事件只补进列表、不弹通知
        this.silentMode = false;
        // 最近一条「选择了棋子」的记录，连续动作（跳子/飞棋/奖励）并进它
        this._lastMoveLine = null;
        this._pendingCollisionBonus = null;
        this._skillLine = null;
        this.init();
    }

    /** 重建历史战报期间禁止弹通知 */
    setSilentMode(silent) {
        this.silentMode = Boolean(silent);
    }

    init() {
        this.infoContainer = document.getElementById('gameInfoContent');
        this.chatContainer = document.getElementById('chatInfoContent');
        if (!this.infoContainer) {
            console.warn('游戏信息容器未找到');
            return;
        }
        if (!this.chatContainer) {
            console.warn('聊天信息容器未找到');
            return;
        }
        // 绑定交互检测事件（鼠标+触摸，覆盖桌面/移动端）
        this.bindInteractionEvents();
        this.bindPanelSwitchEvents();
        this.clearMessages();
    }
    clearMessages() {
        if (this.infoContainer) {
            this.infoContainer.innerHTML = '';
        }
        if (this.chatContainer) {
            this.chatContainer.innerHTML = '';
        }
    }
    // 绑定交互事件，更新用户交互状态
    bindInteractionEvents() {
        // 1. 桌面端：鼠标悬停/离开 - 游戏信息容器
        this.infoContainer.addEventListener('mouseenter', () => {
            this.isUserInteracting = true;
        });
        this.infoContainer.addEventListener('mouseleave', () => {
            this.isUserInteracting = false;
        });

        // 2. 移动端：触摸开始/结束/离开 - 游戏信息容器
        this.infoContainer.addEventListener('touchstart', () => {
            this.isUserInteracting = true;
        });
        this.infoContainer.addEventListener('touchend', () => {
            this.isUserInteracting = false;
        });
        this.infoContainer.addEventListener('touchleave', () => {
            this.isUserInteracting = false;
        });

        // 3. 桌面端：鼠标悬停/离开 - 聊天信息容器
        this.chatContainer.addEventListener('mouseenter', () => {
            this.isChatInteracting = true;
        });
        this.chatContainer.addEventListener('mouseleave', () => {
            this.isChatInteracting = false;
        });

        // 4. 移动端：触摸开始/结束/离开 - 聊天信息容器
        this.chatContainer.addEventListener('touchstart', () => {
            this.isChatInteracting = true;
        });
        this.chatContainer.addEventListener('touchend', () => {
            this.isChatInteracting = false;
        });
        this.chatContainer.addEventListener('touchleave', () => {
            this.isChatInteracting = false;
        });
    }

    // 绑定面板切换事件
    bindPanelSwitchEvents() {
        const switchBtn = document.getElementById('panelSwitchBtn');
        const panelTitle = document.getElementById('infoPanelTitle');

        if (switchBtn && !this.panelSwitchBound) {
            // 只绑定一次事件监听器
            switchBtn.addEventListener('click', () => {
                const switchText = document.getElementById('panelSwitchText');
                if (this.currentPanel === 'game') {
                    // 切换到聊天面板
                    this.currentPanel = 'chat';
                    this.infoContainer.style.display = 'none';
                    this.chatContainer.style.display = 'block';
                    if (panelTitle) panelTitle.textContent = '聊天记录';
                    if (switchText) switchText.textContent = '信息';

                    // 切换后滚动到底部
                    this.scrollToBottom(this.chatContainer);
                } else {
                    // 切换到游戏信息面板
                    this.currentPanel = 'game';
                    this.infoContainer.style.display = 'block';
                    this.chatContainer.style.display = 'none';
                    if (panelTitle) panelTitle.textContent = '游戏信息';
                    if (switchText) switchText.textContent = '聊天';

                    // 切换后滚动到底部
                    this.scrollToBottom(this.infoContainer);
                }
            });
            this.panelSwitchBound = true;
        }

        // 更新按钮显示状态
        this.updatePanelSwitchButtonVisibility();
    }

    // 滚动容器到底部
    scrollToBottom(container) {
        if (container) {
            container.scrollTop = container.scrollHeight;
        }
    }

    // 更新面板切换按钮的显示状态
    updatePanelSwitchButtonVisibility() {
        const switchBtn = document.getElementById('panelSwitchBtn');
        if (!switchBtn) return;

        // 检查游戏模式，只在联机模式下显示面板切换按钮
        const isOnlineMultiplayer = this.gameState.getIsOnlineMultiplayer();
        // 仅在线联机模式显示；本地多人不支持文字聊天，因此隐藏
        switchBtn.style.display = isOnlineMultiplayer ? 'block' : 'none';
    }

    // addMessage 方法（仅调整自动滚动逻辑）
    // skipNotify 用于历史回放：只补面板内容，不重新弹出一堆已过期的事件通知
    addMessage(messageData, skipSync = false, skipNotify = false, merge = null) {
        const { type, player } = messageData;

        // 判断是聊天消息还是游戏信息
        const isChatMessage = type === 'chat_message';
        const targetContainer = isChatMessage ? this.chatContainer : this.infoContainer;
        const isTargetInteracting = isChatMessage ? this.isChatInteracting : this.isUserInteracting;

        if (!targetContainer) {
            return;
        }

        // 只有当 isSkipList = false 时，才将消息添加到右侧面板
        let isSkipList = false;
        let messageElement = null;

        if (type === 'chess_beat' && this._beatEnergyGain(messageData.data) > 0) {
            isSkipList = true;
        }

        if (type === 'energy_gain' && messageData.data.source === 'happy_bonus') {
            isSkipList = true;
        }

        if (type === 'skill_usage' && messageData.data.skillName === itemNameOf('mysteryBox')) {
            isSkipList = true;
        }

        if (merge && merge.element.isConnected) {
            merge.element.innerHTML = merge.html;
            messageElement = merge.element;
        } else if (!isSkipList) {
            messageElement = document.createElement('div');
            messageElement.className = 'info-message';
            messageElement.innerHTML = this.formatMessage(messageData);
            // 添加新消息到容器底部
            targetContainer.appendChild(messageElement);

            // 限制消息数量（原有逻辑不变）
            while (targetContainer.children.length > this.maxMessages) {
                targetContainer.removeChild(targetContainer.firstChild);
            }

            // 仅当"用户无交互"时，才自动滚动到底部
            if (!isTargetInteracting) {
                // 使用 requestAnimationFrame 确保 DOM 渲染完成后再滚动（避免高度计算误差）
                requestAnimationFrame(() => {
                    targetContainer.scrollTop = targetContainer.scrollHeight;
                });
            }
        }

        const isCollisionBeat = type === 'collision_bonus'
            || (type === 'energy_gain' && messageData.data.source === 'happy_bonus');
        // 连续动作的合并只认紧邻的上一条，别的消息一来就断开
        if (type !== 'chess_move' && !isCollisionBeat) {
            this._lastMoveLine = null;
        }
        if (type !== 'chess_move' && !isCollisionBeat) {
            this._pendingCollisionBonus = null;
        }
        const isSkillFollowUp = type === 'skill_result'
            || (type === 'energy_gain' && messageData.data.source === 'mysteryBox')
            || (type === 'chess_move' && messageData.data.moveType === 'teleport');
        if (!isSkillFollowUp) {
            this._skillLine = null;
        }

        // 在线多人模式下同步游戏信息（除非明确跳过同步）
        if (!skipSync && window.gameInstance && window.gameInstance.multiplayerGameManager &&
            window.gameInstance.multiplayerGameManager.isOnlineMode) {
            window.gameInstance.multiplayerGameManager.syncGameInfo(messageData);
        }

        // 显示弹框通知
        const isNonLocal = this.isNonLocalPlayer(player);

        // 默认情况下使用 formatMessage() 作为 notificationText
        let notificationText = this.formatMessage(messageData);

        if (type === 'skill_usage') {
            if (messageData.data.skillName) {
                if (messageData.data.skillName === itemNameOf('teleport') && messageData.data.moveType !== 'teleport') {
                    // 如果只是激活传送门（未传送），不提示
                    notificationText = '';
                } else if (messageData.data.skillName === itemNameOf('teleport')) {
                    // 别人传送：提示里要带上「前进了多少格」，光说用了道具看不出发生了什么
                    // （战报里那两条各写各的：道具一条、选子带距离一条）
                    notificationText = this.formatTeleportNotification(player, messageData.data);
                } else if (messageData.data.skillName === itemNameOf('drone')) {
                    // 弹框用「投放」，战报仍统一写「使用了」
                    const playerName = this.getPlayerName(player);
                    notificationText = `<span class="player-text player-${player}">${playerName}</span><span class="action-text"> 投放了 </span><span class="skill-name-text">[${itemNameOf('drone')}]</span>`;
                } else if (messageData.data.skillName === itemNameOf('trap')) {
                    const playerName = this.getPlayerName(player);
                    notificationText = `<span class="player-text player-${player}">${playerName}</span><span class="action-text"> 布置了 </span><span class="skill-name-text">[${itemNameOf('trap')}]</span>`;
                } else if (!isNonLocal && messageData.data.skillName !== itemNameOf('remote-dice') && messageData.data.skillName !== itemNameOf('polyhedral-dice')) {
                    // 其他道具只对非本地玩家提示
                    notificationText = '';
                }
            }
        } else if (type === 'skill_result') {
            const { skillName, fromPosition, toPosition } = messageData.data;
            if (skillName === itemNameOf('teleport') && Number.isFinite(fromPosition) && Number.isFinite(toPosition)) {
                notificationText += this._teleportDistanceSpan(fromPosition, toPosition);
            }
        } else if (type === 'chess_beat' && this._beatEnergyGain(messageData.data) > 0) {
            notificationText = '';
        } else if (type === 'collision_bonus') {
            notificationText = messageData.data.energy > 0
                ? ''
                : this.formatCollisionAlert(player, messageData.data.targetPlayer, messageData.data.reward);
        } else if (type === 'energy_gain') {
            if (messageData.data.source === 'happy_bonus') {
                notificationText = this.formatCollisionAlert(player, messageData.data.targetPlayer, messageData.data.amount);
            } else if (messageData.data.source !== 'kill' && messageData.data.source !== 'droneBeat' && messageData.data.source !== 'trapBeat' && messageData.data.source !== 'trapDrone' && messageData.data.source !== 'mysteryBox' && messageData.data.source !== 'drone' && !isNonLocal) {
                notificationText = '';
            } else {
                const amountStr = Number.isInteger(messageData.data.amount) ? messageData.data.amount : messageData.data.amount.toFixed(1);
                const playerName = this.getPlayerName(player);
                const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
                const energySpan = `<span class="energy-value-text">+${amountStr}积分</span>`;
                
                if (messageData.data.source === 'kill' || messageData.data.source === 'droneBeat' || messageData.data.source === 'trapBeat') {
                    const targetPlayer = messageData.data.targetPlayer;
                    const hasTarget = targetPlayer !== undefined && targetPlayer !== null;
                    const targetName = hasTarget ? this.getPlayerName(targetPlayer) : '对手';
                    const targetSpan = hasTarget ? `<span class="player-text player-${targetPlayer}">${targetName}</span>` : `<span class="action-text">对手</span>`;
                    const beatLead = messageData.data.source === 'trapBeat'
                        ? `<span class="action-text">的</span><span class="skill-name-text">[${itemNameOf('trap')}]</span><span class="beat-text"> 击败 </span>`
                        : messageData.data.source === 'droneBeat'
                            ? `<span class="action-text"> 操控 </span><span class="skill-name-text">[${itemNameOf('drone')}]</span><span class="beat-text"> 击败 </span>`
                            : `<span class="beat-text"> 击败 </span>`;
                    notificationText = `${playerSpan}${beatLead}${targetSpan} ${energySpan}`;
                } else if (messageData.data.source === 'trapDrone') {
                    notificationText = `${playerSpan}<span class="action-text">的</span><span class="skill-name-text">[${itemNameOf('trap')}]</span><span class="action-text"> 击落了 </span><span class="skill-name-text">[${itemNameOf('drone')}]</span> ${energySpan}`;
                } else if (messageData.data.source === 'mysteryBox') {
                    notificationText = `${playerSpan}<span class="action-text"> 使用了 </span><span class="skill-name-text">[${itemNameOf('mysteryBox')}]</span> ${energySpan}`;
                } else if (messageData.data.source === 'drone') {
                    notificationText = `${playerSpan}<span class="action-text"> 击落了 </span><span class="skill-name-text">[${itemNameOf('drone')}]</span> ${energySpan}`;
                } else {
                    notificationText = `${playerSpan}<span class="action-text"> 获得 </span>${energySpan}`;
                }
            }
        } else if (type !== 'skill_usage' && type !== 'skill_result' && type !== 'energy_gain' && type !== 'chess_beat' && type !== 'collision_bonus' && type !== 'stack_collision' && type !== 'three_sixes_penalty' && type !== 'chess_finish' && type !== 'title_earned' && type !== 'drone_hit' && type !== 'drone_teleport') {
            notificationText = '';
        }

        if (notificationText && !skipNotify && !this.silentMode && window.gameInstance?.skillManager) {
            window.gameInstance.skillManager.showNotification(notificationText, { key: this._notificationKey(messageData) });
        }

        return messageElement;
    }

    /** 同一件道具的「使用 → 结果 → 积分」是同一条提示，后到的改写前一条 */
    _notificationKey(messageData) {
        const { type, player, data } = messageData;
        if (type === 'skill_usage' || type === 'skill_result') {
            return `skill-${player}-${data.skillName}`;
        }
        if (type === 'energy_gain' && data.source === 'mysteryBox') {
            return `skill-${player}-${itemNameOf('mysteryBox')}`;
        }
        return null;
    }

    // 格式化消息内容
    formatMessage(messageData) {
        const { type, player, data } = messageData;

        switch (type) {
            case 'dice_roll':
                return this.formatDiceRoll(player, data.value);

            case 'chess_move':
                return this.formatChessMove(player, data.chessIndex, data.fromPosition, data.toPosition, data.moveType);

            case 'chess_beat':
                return this.formatChessBeat(player, data.targetPlayer, data.targetChess, data.position, data.drone, data.trap);

            case 'title_earned':
                return this.formatTitleEarned(player, data.titleName, data.tier);

            case 'chess_launch':
                return this.formatChessLaunch(player, data.chessIndex);

            case 'chess_finish':
                return this.formatChessFinish(player, data.chessIndex);

            case 'three_sixes_penalty':
                return this.formatThreeSixesPenalty(player);

            case 'stack_collision':
                return this.formatStackCollision(player, data.targetPlayer, data.position, data.kind);

            case 'stack_block':
                return this.formatStackBlock(player, data.targetPlayer, data.position, data.kind);

            case 'no_movable_chess':
                return this.formatNoMovableChess(player, data.diceValue);

            case 'skill_usage':
                return this.formatSkillUsage(player, data);

            case 'skill_result':
                return this.formatSkillResult(player, data);

            case 'energy_gain':
                return this.formatEnergyGain(player, data.amount, data.source, data.targetPlayer);

            case 'drone_move':
                return this.formatDroneMove(player, data.steps);

            case 'drone_hit':
                return this.formatDroneHit(player);

            case 'drone_teleport':
                return this.formatDroneTeleport(player);

            case 'player_win':
                return this.formatPlayerWin(player);

            case 'thinking_timeout':
                return this.formatThinkingTimeout(player);

            case 'game_start':
                return this.formatGameStart(player);

            case 'consecutive_bonus':
                return this.formatConsecutiveBonus(player);

            case 'collision_bonus':
                return this.formatCollisionBonus(player, data.targetPlayer, data.reward);

            case 'stack_formation':
                return this.formatStackFormation(player);

            case 'gamePause':
                return this.formatGamePause();

            case 'gameResume':
                return this.formatGameResume();

            case 'chat_message':
                return this.formatChatMessage(player, data.message, data.playerName, data.isSpectatorMessage);

            default:
                return this.formatGenericMessage(messageData);
        }
    }

    // 获取玩家名称的辅助方法
    getPlayerName(player) {
        return playerNameManager.getPlayerName(player);
    }

    // 判断玩家是否是非本地人类玩家
    isNonLocalPlayer(player) {
        if (!this.gameState) return false;
        
        // 1. 如果是AI控制的玩家（预设机器人或本地AI托管），视为非本地玩家
        const isBot = this.gameState.isBotPlayer(player);
        
        let isTakeover = false;
        if (this.gameState.isOnlineMultiplayer && window.gameInstance?.multiplayerGameManager) {
            const playerId = window.gameInstance.multiplayerGameManager.getPlayerIdByPlayerNumber(player);
            const playerData = window.gameInstance.multiplayerGameManager.players?.get(playerId);
            isTakeover = window.gameInstance.multiplayerGameManager.aiTakeoverPlayers?.has(playerId) || 
                         playerData?.isAITakeover || false;
        } else {
            isTakeover = this.gameState.getIsAITakeover();
        }
        
        if (isBot || isTakeover) return true;
        
        // 2. 如果是在线模式，且不是当前客户端绑定的玩家
        if (this.gameState.getIsOnlineMultiplayer() && window.gameInstance?.multiplayerGameManager) {
            const localPlayerId = window.gameInstance.multiplayerGameManager.playerId;
            const actionPlayerId = window.gameInstance.multiplayerGameManager.getPlayerIdByPlayerNumber(player);
            if (localPlayerId !== actionPlayerId) {
                return true;
            }
        }
        
        return false;
    }

    // 格式化骰子投掷消息
    formatDiceRoll(player, value) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 摇到了 </span>`;
        const diceSpan = value === 6
            ? `<span class="dice-special">${value}</span>`
            : `<span class="dice-text">${value}</span>`;
        const pointSpan = `<span class="action-text"> 点</span>`;

        return `${playerSpan}${actionSpan}${diceSpan}${pointSpan}`;
    }

    // 格式化棋子移动消息
    formatChessMove(player, chessIndex, fromPosition, toPosition, moveType = 'move') {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 选择了棋子${chessIndex + 1} </span>`;

        let distanceSpan = '';
        if (moveType === 'teleport') {
            // 传送的距离跟在「选了哪颗棋子」这一条后面（道具那条只说用了什么道具）
            distanceSpan = this._teleportDistanceSpan(fromPosition, toPosition);
        }

        return `${playerSpan}${actionSpan}${this.moveTypeSpan(moveType)}${distanceSpan}`;
    }

    /** 一颗棋子的连续动作并成一条：跳子→飞棋→奖励 */
    formatChainedMove(player, chessIndex, moveTypes, bonusSteps = 0) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const arrow = `<span class="action-text">→</span>`;
        if (bonusSteps > 0) {
            const rest = (moveTypes[0] === 'move' ? moveTypes.slice(1) : moveTypes)
                .map((type) => this.moveTypeSpan(type)).join(arrow);
            const head = `<span class="action-text"> 的棋子${chessIndex + 1} 获得</span><span class="collision-bonus">[碰撞奖励 ${bonusSteps} 格]</span>`;
            return `${playerSpan}${head}${rest ? arrow + rest : ''}`;
        }
        const head = `<span class="action-text"> 选择了棋子${chessIndex + 1} </span>`;
        return `${playerSpan}${head}${moveTypes.map((type) => this.moveTypeSpan(type)).join(arrow)}`;
    }

    moveTypeSpan(moveType) {
        switch (moveType) {
            case 'launch':
                return `<span class="move-type-launch">[起飞]</span>`;
            case 'teleport':
                return `<span class="skill-name-text">[${itemNameOf('teleport')}]</span>`;
            case 'jump':
                return `<span class="move-type-jump">[跳子]</span>`;
            case 'fly':
                return `<span class="move-type-fly">[飞棋]</span>`;
            case 'bonus':
                return `<span class="move-type-bonus">[奖励]</span>`;
            default:
                return `<span class="move-type-move">[移动]</span>`;
        }
    }

    // 格式化棋子击败消息
    formatChessBeat(player, targetPlayer, targetChess, position, drone = false, trap = false) {
        const playerName = this.getPlayerName(player);
        const targetPlayerName = this.getPlayerName(targetPlayer);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = trap
            ? `<span class="action-text">的</span><span class="skill-name-text">[${itemNameOf('trap')}]</span><span class="beat-text"> 击败 </span>`
            : drone
                ? `<span class="action-text"> 操控 </span><span class="skill-name-text">[${itemNameOf('drone')}]</span><span class="beat-text"> 击败 </span>`
                : `<span class="beat-text"> 击败 </span>`;
        const targetSpan = `<span class="player-text player-${targetPlayer}">${targetPlayerName}</span>`;
        const exclamationSpan = `<span class="action-text">！</span>`;

        return `${playerSpan}${actionSpan}${targetSpan}${exclamationSpan}`;
    }

    // 格式化称号达成消息（称号名按稀有度上色，神话那档在 CSS 里换成彩虹跑马灯）
    formatTitleEarned(player, titleName, tier = 'common') {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 达成称号 </span>`;
        const titleSpan = `<span class="title-earned-title tier-${tier}">[${titleName}]</span>`;
        const exclamationSpan = `<span class="action-text">！</span>`;

        return `${playerSpan}${actionSpan}${titleSpan}${exclamationSpan}`;
    }

    // 格式化棋子出发消息
    formatChessLaunch(player, chessIndex) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 的棋子${chessIndex + 1} 出发了</span>`;

        return `${playerSpan}${actionSpan}`;
    }

    // 格式化棋子完成消息
    formatChessFinish(player, chessIndex) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 的棋子${chessIndex + 1} </span>`;
        const finishSpan = `<span class="finish-text">到达终点</span>`;
        const exclamationSpan = `<span class="action-text">！</span>`;

        return `${playerSpan}${actionSpan}${finishSpan}${exclamationSpan}`;
    }

    // 格式化三次6惩罚消息
    formatThreeSixesPenalty(player) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 连续摇到3次 </span>`;
        const diceSpan = `<span class="dice-special">6</span>`;
        const penaltySpan = `<span class="action-text"> 点，所有棋子返回起点！</span>`;

        return `${playerSpan}${actionSpan}${diceSpan}${penaltySpan}`;
    }

    _teleportDistanceSpan(fromPosition, toPosition) {
        const spaces = toPosition - (fromPosition === -1 ? 0 : fromPosition);
        if (spaces > 0) return `<span class="action-text">，前进了 </span><span class="teleport-distance-text">${spaces}</span><span class="action-text"> 格</span>`;
        if (spaces < 0) return `<span class="action-text">，后退了 </span><span class="teleport-distance-text">${-spaces}</span><span class="action-text"> 格</span>`;
        return `<span class="action-text">，位置未变</span>`;
    }

    _skillLineHtml(line) {
        const playerName = this.getPlayerName(line.player);
        const playerSpan = `<span class="player-text player-${line.player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 使用了 </span>`;
        const skillNameSpan = `<span class="skill-name-text">[${line.skillName}]</span>`;

        let extraInfo = '';
        if (Number.isInteger(line.layers)) {
            extraInfo += this._freezeResultSpan(line);
        } else if (line.chessIndex !== null && line.chessIndex !== undefined) {
            extraInfo += `<span class="action-text">，选择了棋子${line.chessIndex + 1}</span>`;
        }
        if (Number.isFinite(line.fromPosition) && Number.isFinite(line.toPosition)) {
            extraInfo += this._teleportDistanceSpan(line.fromPosition, line.toPosition);
        } else if (line.diceValue) {
            extraInfo += `<span class="action-text">，摇到了 </span><span class="dice-special">${line.diceValue}</span><span class="action-text"> 点</span>`;
        }

        return `${playerSpan}${actionSpan}${skillNameSpan}${extraInfo}`;
    }

    /**
     * 传送门提示（给别人看的那条）：说清是谁用了传送门、往前/往后挪了多少格。
     */
    formatTeleportNotification(player, data) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const skillSpan = `<span class="action-text"> 使用了 </span><span class="skill-name-text">[${itemNameOf('teleport')}]</span>`;

        return `${playerSpan}${skillSpan}${this._teleportDistanceSpan(data.fromPosition, data.toPosition)}`;
    }

    // 格式化叠子/护盾碰撞消息
    formatStackCollision(player, targetPlayer, position, kind = 'stack') {
        const playerName = this.getPlayerName(player);
        const targetPlayerName = this.getPlayerName(targetPlayer);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 与 </span>`;
        const targetSpan = `<span class="player-text player-${targetPlayer}">${targetPlayerName}</span>`;
        const deSpan = `<span class="action-text"> 的</span>`;
        const stackTextSpan = `<span class="stack-text"> [${kind === 'shield' ? '护盾' : '叠子'}] </span>`;
        const collisionSpan = `<span class="action-text">发生碰撞，双方碰撞的棋子返回起点</span>`;

        return `${playerSpan}${actionSpan}${targetSpan}${deSpan}${stackTextSpan}${collisionSpan}`;
    }

    // 格式化叠子/护盾阻挡消息
    formatStackBlock(player, targetPlayer, position, kind = 'stack') {
        const playerName = this.getPlayerName(player);
        const targetPlayerName = this.getPlayerName(targetPlayer);
        const targetSpan = `<span class="player-text player-${targetPlayer}">${targetPlayerName}</span>`;
        const actionSpan1 = `<span class="action-text"> 的</span>`;
        const stackSpan = `<span class="stack-text"> [${kind === 'shield' ? '护盾' : '叠子'}] </span>`;
        const actionSpan2 = `<span class="action-text"> 挡住了 </span>`;
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const blockSpan = `<span class="action-text"> 的去路</span>`;

        return `${targetSpan}${actionSpan1}${stackSpan}${actionSpan2}${playerSpan}${blockSpan}`;
    }

    // 格式化无法移动消息
    formatNoMovableChess(player, diceValue) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const noMoveSpan = `<span class="action-text"> 无法移动任何棋子</span>`;

        return `${playerSpan}${noMoveSpan}`;
    }

    // 格式化道具使用消息
    formatSkillUsage(player, data) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const skillSpan = data.skillName === itemNameOf('trap')
            ? `<span class="action-text"> 布置了 </span>`
            : `<span class="action-text"> 使用了 </span>`;
        const skillNameSpan = `<span class="skill-name-text">[${data.skillName}]</span>`;

        return `${playerSpan}${skillSpan}${skillNameSpan}`;
    }

    /** 道具结果单独一条（形状与盲盒那条一致：谁 + 使用了 + [道具] + 结果） */
    formatSkillResult(player, data) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 使用了 </span>`;
        const skillNameSpan = `<span class="skill-name-text">[${data.skillName}]</span>`;

        let extraInfo = '';
        if (data.diceValue) {
            extraInfo = `<span class="action-text">，摇到了 </span><span class="dice-special">${data.diceValue}</span><span class="action-text"> 点</span>`;
        } else if (Number.isInteger(data.layers)) {
            extraInfo = this._freezeResultSpan(data);
        }

        return `${playerSpan}${actionSpan}${skillNameSpan}${extraInfo}`;
    }

    _freezeResultSpan(data) {
        const hasTarget = data.targetPlayer !== undefined && data.targetPlayer !== null;
        const targetSpan = hasTarget
            ? `<span class="player-text player-${data.targetPlayer}">${this.getPlayerName(data.targetPlayer)}</span>`
            : `<span class="action-text">对手</span>`;
        const pieceIndex = Number.isInteger(data.chess) ? data.chess + 1 : null;
        const pieceSpan = pieceIndex === null ? '<span class="action-text">棋子</span>' : `<span class="action-text">棋子${pieceIndex}</span>`;
        return `<span class="action-text">，冻结了 </span>${targetSpan}<span class="action-text"> 的 </span>${pieceSpan}<span class="action-text">，</span><span class="dice-special">${data.layers}</span><span class="action-text"> 层</span>`;
    }

    // 格式化积分获取消息
    formatEnergyGain(player, amount, source = 'mysteryBox', targetPlayer = null) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const energySpan = `<span class="energy-value-text">${amount} ${energyIconSvg()}</span>`;

        let actionSpan1 = `<span class="action-text"> 获得 </span>`;
        if (source === 'kill' || source === 'droneBeat' || source === 'trapBeat') {
            const hasTarget = targetPlayer !== undefined && targetPlayer !== null;
            const targetName = hasTarget ? this.getPlayerName(targetPlayer) : '对手';
            const targetSpan = hasTarget ? `<span class="player-text player-${targetPlayer}">${targetName}</span>` : `<span class="action-text"> 对手 </span>`;
            const beatLead = source === 'trapBeat'
                ? `<span class="action-text">的</span><span class="skill-name-text">[${itemNameOf('trap')}]</span><span class="beat-text"> 击败 </span>`
                : source === 'droneBeat'
                    ? `<span class="action-text"> 操控 </span><span class="skill-name-text">[${itemNameOf('drone')}]</span><span class="beat-text"> 击败 </span>`
                    : `<span class="beat-text"> 击败 </span>`;
            actionSpan1 = `${beatLead}${targetSpan}<span class="action-text">！获得 </span>`;
        } else if (source === 'trapDrone') {
            actionSpan1 = `<span class="action-text">的</span><span class="skill-name-text">[${itemNameOf('trap')}]</span><span class="action-text"> 击落了 </span><span class="skill-name-text">[${itemNameOf('drone')}]</span><span class="action-text">，获得 </span>`;
        } else if (source === 'mysteryBox') {
            actionSpan1 = `<span class="action-text"> 使用了 </span><span class="skill-name-text">[${itemNameOf('mysteryBox')}]</span><span class="action-text">，获得 </span>`;
        } else if (source === 'drone') {
            actionSpan1 = `<span class="action-text"> 击落了 </span><span class="skill-name-text">[${itemNameOf('drone')}]</span><span class="action-text">，获得 </span>`;
        }

        return `${playerSpan}${actionSpan1}${energySpan}`;
    }

    // 无人机：被操控前进
    formatDroneMove(player, steps = 0) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const droneSpan = `<span class="skill-name-text">[${itemNameOf('drone')}]</span>`;

        return `${playerSpan}<span class="action-text"> 操控 </span>${droneSpan}<span class="action-text"> 前进了 </span><span class="teleport-distance-text">${steps}</span><span class="action-text"> 格</span>`;
    }

    // 无人机：撞回自己的棋子
    formatDroneHit(player) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const droneSpan = `<span class="skill-name-text">[${itemNameOf('drone')}]</span>`;

        return `${playerSpan}<span class="action-text"> 操控的 </span>${droneSpan}<span class="action-text"> 撞回了自己的棋子</span>`;
    }

    // 无人机：被传送门传送（沿用棋子的「选择了…」句式）
    formatDroneTeleport(player) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const droneSpan = `<span class="skill-name-text">[${itemNameOf('drone')}]</span>`;
        const teleportSpan = `<span class="skill-name-text">[${itemNameOf('teleport')}]</span>`;

        return `${playerSpan}<span class="action-text"> 选择了 </span>${droneSpan} ${teleportSpan}`;
    }

    // 格式化玩家获胜消息
    formatPlayerWin(player) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const winSpan = `<span class="action-text"> 获得胜利！</span>`;

        return `${playerSpan}${winSpan}`;
    }

    // 格式化思考超时消息
    formatThinkingTimeout(player) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const timeoutSpan = `<span class="action-text"> 思考时间到，开启AI托管</span>`;

        return `${playerSpan}${timeoutSpan}`;
    }

    // 格式化游戏开始信息
    formatGameStart(player) {
        const playerName = this.getPlayerName(player);
        return `<span class="action-text">游戏开始，等待 </span><span class="player-text player-${player}">${playerName}</span><span class="action-text"> 操作</span>`;
    }

    // 格式化通用消息
    formatGenericMessage(messageData) {
        return `<span class="action-text">${JSON.stringify(messageData)}</span>`;
    }

    // 格式化连投奖励消息
    formatConsecutiveBonus(player) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 获得</span>`;
        const bonusSpan = `<span class="consecutive-bonus"> [连投奖励]</span>`;

        return `${playerSpan}${actionSpan}${bonusSpan}`;
    }

    formatCollisionAlert(player, targetPlayer, reward) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const hasTarget = targetPlayer !== undefined && targetPlayer !== null;
        const targetName = hasTarget ? this.getPlayerName(targetPlayer) : '对手';
        const targetSpan = hasTarget
            ? `<span class="player-text player-${targetPlayer}">${targetName}</span>`
            : `<span class="action-text">对手</span>`;
        const amountStr = Number.isInteger(reward) ? reward : Number(reward).toFixed(1);
        const energySpan = reward > 0 ? ` <span class="energy-value-text">+${amountStr}积分</span>` : '';

        return `${playerSpan}<span class="beat-text"> 碰撞 </span>${targetSpan}${energySpan}`;
    }

    // 格式化碰撞奖励消息
    formatCollisionBonus(player, targetPlayer = null, reward = 0) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const hasTarget = targetPlayer !== undefined && targetPlayer !== null;
        const targetName = hasTarget ? this.getPlayerName(targetPlayer) : '对手';
        const targetSpan = hasTarget
            ? `<span class="player-text player-${targetPlayer}">${targetName}</span>`
            : `<span class="action-text"> 对手 </span>`;
        const energySpan = reward > 0
            ? `<span class="action-text">！获得 </span><span class="energy-value-text">${reward} ${energyIconSvg()}</span>`
            : '';

        return `${playerSpan}<span class="beat-text"> 碰撞 </span>${targetSpan}${energySpan}`;
    }

    // 格式化叠子形成消息
    formatStackFormation(player) {
        const playerName = this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${playerName}</span>`;
        const actionSpan = `<span class="action-text"> 的棋子形成</span>`;
        const stackSpan = `<span class="stack-text"> [叠子]</span>`;

        return `${playerSpan}${actionSpan}${stackSpan}`;
    }

    // 格式化游戏暂停消息
    formatGamePause() {
        const actionSpan = `<span class="action-text">游戏已暂停</span>`;
        return actionSpan;
    }

    // 格式化游戏继续消息
    formatGameResume() {
        const actionSpan = `<span class="action-text">游戏已继续</span>`;
        return actionSpan;
    }

    // 格式化聊天消息
    formatChatMessage(player, message, playerName = null, isSpectatorMessage = false) {
        // 观战者没有玩家编号，用固定灰色昵称区分
        if (isSpectatorMessage) {
            return `<span class="spectator-text">${playerName || '游客'}</span><span class="action-text">: </span><span class="chat-message-text">${message}</span>`;
        }

        // 如果player为null，说明是系统消息，直接返回消息内容
        if (player === null || player === undefined) {
            return `<span class="system-message-text">${message}</span>`;
        }

        // 优先使用传入的playerName，否则使用playerNameManager获取
        const displayName = playerName || this.getPlayerName(player);
        const playerSpan = `<span class="player-text player-${player}">${displayName}</span>`;
        const colonSpan = `<span class="action-text">: </span>`;
        const messageSpan = `<span class="chat-message-text">${message}</span>`;

        return `${playerSpan}${colonSpan}${messageSpan}`;
    }

    // 便捷方法：添加骰子投掷信息
    addDiceRoll(player, value, skipSync = false) {
        this.addMessage({
            type: 'dice_roll',
            player: player,
            data: { value: value }
        }, skipSync);
    }
    /**
      * 添加棋子移动信息。
      * 跳子/飞棋/奖励是同一颗棋子的连续动作，并进上一条，
      * 免得看起来像「选了两次棋子」。
      */
    addChessMove(player, chessIndex, moveType = 'move', fromPosition = null, toPosition = null, skipSync = false) {
        const skillLine = this._skillLine;
        if (moveType === 'teleport' && skillLine && skillLine.player === player
            && skillLine.skillName === itemNameOf('teleport') && skillLine.element.isConnected) {
            skillLine.chessIndex = chessIndex;
            this.addMessage({
                type: 'chess_move',
                player: player,
                data: { chessIndex, moveType, fromPosition, toPosition }
            }, skipSync, false, { element: skillLine.element, html: this._skillLineHtml(skillLine) });
            this._skillLine = null;
            return;
        }

        const last = this._lastMoveLine;
        // 跳子/飞棋/奖励是这颗棋子的后续动作：并进上一条，
        // 同一颗棋子的连续动作只写一次「选择了棋子N」
        if (CHAINED_MOVE_TYPES.has(moveType) && last && last.player === player && last.chessIndex === chessIndex
            && last.element && last.element.isConnected) {
            last.moveTypes.push(moveType);
            last.element.innerHTML = this.formatChainedMove(player, chessIndex, last.moveTypes, last.bonus);
            return;
        }

        const pending = moveType === 'move' && this._pendingCollisionBonus && this._pendingCollisionBonus.player === player
            ? this._pendingCollisionBonus
            : null;
        if (moveType === 'move') this._pendingCollisionBonus = null;
        const bonusSteps = pending ? pending.steps : 0;

        const element = this.addMessage({
            type: 'chess_move',
            player: player,
            data: { chessIndex, moveType, fromPosition, toPosition }
        }, skipSync);
        this._lastMoveLine = { player, chessIndex, moveTypes: [moveType], element, bonus: bonusSteps };
        if (bonusSteps > 0 && element) {
            element.innerHTML = this.formatChainedMove(player, chessIndex, [moveType], bonusSteps);
        }
    }

    // 便捷方法：添加棋子击败信息
    addChessBeat(player, targetPlayer, targetChess, skipSync = false, isRemoteDiceMove = false, energy = null, drone = false, trap = false) {
        this.addMessage({
            type: 'chess_beat',
            player: player,
            data: { targetPlayer, targetChess, isRemoteDiceMove, energy, drone, trap }
        }, skipSync);
    }

    /** 道具模式下这一击会显示出来的积分；null 代表这次没有积分行 */
    _beatEnergyGain(data) {
        if (!window.gameInstance?.energyManager?.isSkillModeEnabled?.() || data.isRemoteDiceMove) return null;
        return Number.isFinite(data.energy) ? data.energy : null;
    }

    // 便捷方法：添加称号达成信息
    addTitleEarned(player, titleName, tier = 'common', skipSync = true) {
        this.addMessage({
            type: 'title_earned',
            player: player,
            data: { titleName, tier }
        }, skipSync);
    }

    // 便捷方法：添加三次6惩罚信息
    addThreeSixesPenalty(player, skipSync = false) {
        this.addMessage({
            type: 'three_sixes_penalty',
            player: player,
            data: {}
        }, skipSync);
    }

    // 便捷方法：添加叠子/护盾碰撞信息
    addStackCollision(player, targetPlayer, skipSync = false, kind = 'stack') {
        this.addMessage({
            type: 'stack_collision',
            player: player,
            data: { targetPlayer, kind }
        }, skipSync);
    }

    // 便捷方法：添加叠子/护盾阻挡信息
    addStackBlock(player, targetPlayer, skipSync = false, kind = 'stack') {
        this.addMessage({
            type: 'stack_block',
            player: player,
            data: { targetPlayer, kind }
        }, skipSync);
    }

    // 便捷方法：添加无法移动信息
    addNoMovableChess(player, diceValue, skipSync = false) {
        this.addMessage({
            type: 'no_movable_chess',
            player: player,
            data: { diceValue }
        }, skipSync);
    }

    // 便捷方法：添加道具使用信息
    addSkillUsage(player, skillName, extraData = {}, skipSync = false, skipNotify = false) {
        const element = this.addMessage({
            type: 'skill_usage',
            player: player,
            data: { skillName, ...extraData }
        }, skipSync, skipNotify);
        this._skillLine = element ? { player, skillName, element, chessIndex: null } : null;
    }

    // 便捷方法：添加道具结果信息（与使用那条成对）
    addSkillResult(player, skillName, extraData = {}, skipSync = false, skipNotify = false) {
        const skillLine = this._skillLine;
        const merge = skillLine && skillLine.player === player && skillLine.skillName === skillName
            && skillLine.element.isConnected ? skillLine : null;
        if (merge) Object.assign(merge, extraData);

        const element = this.addMessage({
            type: 'skill_result',
            player: player,
            data: { skillName, ...extraData }
        }, skipSync, skipNotify, merge ? { element: merge.element, html: this._skillLineHtml(merge) } : null);

        if (!merge) {
            this._skillLine = element ? { player, skillName, element, chessIndex: null, ...extraData } : null;
        }
    }

    // 便捷方法：添加欢乐模式碰撞奖励信息
    addCollisionBonus(player, targetPlayer = null, skipSync = false, reward = 0, steps = 0, energy = 0) {
        const pending = this._pendingCollisionBonus;
        this._pendingCollisionBonus = {
            player,
            steps: (pending && pending.player === player ? pending.steps : 0) + steps
        };
        this.addMessage({
            type: 'collision_bonus',
            player,
            data: { targetPlayer, reward, energy }
        }, skipSync);
    }

    // 便捷方法：添加积分获取信息
    addEnergyGain(player, amount, skipSync = false, source = 'mysteryBox', targetPlayer = null, targetChessIndex = null) {
        const skillLine = source === 'mysteryBox' ? this._skillLine : null;
        const merge = skillLine && skillLine.player === player && skillLine.skillName === itemNameOf('mysteryBox')
            && skillLine.element.isConnected ? skillLine : null;

        this.addMessage({
            type: 'energy_gain',
            player: player,
            data: { amount, source, targetPlayer, targetChessIndex }
        }, skipSync, false, merge ? { element: merge.element, html: this.formatEnergyGain(player, amount, source, targetPlayer) } : null);

        if (merge) this._skillLine = null;
    }

    // 无人机：被操控前进
    addDroneMove(player, steps, skipSync = false, skipNotify = false) {
        this.addMessage({
            type: 'drone_move',
            player: player,
            data: { steps }
        }, skipSync, skipNotify);
    }

    // 无人机：撞回自己的棋子
    addDroneHit(player, skipSync = false, skipNotify = false) {
        this.addMessage({
            type: 'drone_hit',
            player: player,
            data: {}
        }, skipSync, skipNotify);
    }

    // 无人机：被传送门传送到随机位置
    addDroneTeleport(player, skipSync = false, skipNotify = false) {
        this.addMessage({
            type: 'drone_teleport',
            player: player,
            data: {}
        }, skipSync, skipNotify);
    }

    // 便捷方法：添加棋子完成信息
    addChessFinish(player, chessIndex, skipSync = false) {
        this.addMessage({
            type: 'chess_finish',
            player: player,
            data: { chessIndex }
        }, skipSync);
    }

    // 便捷方法：添加玩家获胜信息
    addPlayerWin(player, skipSync = false) {
        this.addMessage({
            type: 'player_win',
            player: player,
            data: {}
        }, skipSync);
    }

    // 便捷方法：添加游戏开始信息
    addGameStart(currentPlayer, skipSync = false) {
        // 当前玩家为空时跳过（观战者等场景）
        if (currentPlayer == null) return;
        this.addMessage({
            type: 'game_start',
            player: currentPlayer,
            data: {}
        }, skipSync);
    }

    // 便捷方法：添加思考超时信息
    addThinkingTimeout(player, skipSync = false) {
        return;
    }

    // 便捷方法：添加连投奖励信息
    addConsecutiveBonus(player, skipSync = false) {
        this.addMessage({
            type: 'consecutive_bonus',
            player: player,
            data: {}
        }, skipSync);
    }


    // 便捷方法：添加叠子形成信息
    addStackFormation(player, skipSync = false) {
        this.addMessage({
            type: 'stack_formation',
            player: player,
            data: {}
        }, skipSync);
    }

    // 添加游戏暂停消息
    addGamePause(skipSync = false) {
        this.addMessage({
            type: 'gamePause',
            timestamp: Date.now()
        }, skipSync);
    }

    // 添加游戏继续消息
    addGameResume(skipSync = false) {
        this.addMessage({
            type: 'gameResume',
            timestamp: Date.now()
        }, skipSync);
    }

    // 便捷方法：添加聊天消息
    addChatMessage(player, message, playerName = null, skipSync = false, isSpectatorMessage = false) {
        this.addMessage({
            type: 'chat_message',
            player: player,
            data: { message, playerName, isSpectatorMessage }
        }, skipSync);
    }
}

// 创建全局实例
export const gameInfo = new GameInfo();
export default GameInfo;