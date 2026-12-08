/**
 * 道具元数据注册表（前后端共用，唯一一份）。
 *
 * 这里只放「规则与展示都用得到」的静态信息：id、名字、价格、统计键、回放编码号位。
 * 具体效果仍由 engine.mjs 按 id 实现；图标这类纯前端资源放在 frontend/js/itemCatalog.js。
 *
 * 新增道具时：
 *   1) 在 ITEMS 末尾追加一条，code 只能用未占用的号位（旧档案按号位解码，不能挪动已有的）；
 *   2) 引擎的 chargeItem / activateItem / apply 分支补上效果；
 *   3) 前端 itemCatalog.js 补图标与规则文案。
 */

export const ITEMS = [
    {
        id: 'mysteryBox',
        name: '盲盒',
        cost: 15,
        usageKey: 'mysteryBox',
        // 回放动作里的号位：1 remote-dice / 2 polyhedral-dice / 3 teleport / 4 mysteryBox / 5 shield / 6 drone / 7 trap / 8 freeze-gun
        code: 4,
        order: 0,
        desc: ['积分<40时可用', '获得最多40积分'],
        // 积分达到该值时不可再使用（盲盒是落后方的补给，禁止满积分续摇）
        maxEnergyToUse: 40,
    },
    {
        id: 'teleport',
        name: '传送门',
        cost: 40,
        usageKey: 'teleport',
        code: 3,
        order: 1,
        desc: ['传送指定棋子到随机位置'],
    },
    {
        id: 'polyhedral-dice',
        name: '多面骰子',
        cost: 50,
        usageKey: 'polyhedralDice',
        code: 2,
        order: 2,
        desc: ['投掷1-12的随机点数'],
    },
    {
        id: 'remote-dice',
        name: '遥控骰子',
        cost: 70,
        usageKey: 'remoteDice',
        code: 1,
        order: 3,
        desc: ['选择指定的骰子点数'],
    },
    {
        id: 'shield',
        name: '护盾',
        cost: 40,
        usageKey: 'shield',
        code: 5,
        order: 4,
        desc: ['指定棋子开启反弹护盾，移动后或被撞后失效'],
    },
    {
        id: 'drone',
        name: '无人机',
        cost: 60,
        usageKey: 'drone',
        code: 6,
        order: 5,
        desc: ['投放一颗中立棋子','所有玩家可移动它','击落它可得60积分'],
    },
    {
        id: 'trap',
        name: '陷阱',
        cost: 50,
        usageKey: 'trap',
        code: 7,
        order: 6,
        desc: ['布置隐形陷阱','每名玩家只能在场上布置1个'],
    },
    {
        id: 'freeze-gun',
        name: '冰冻枪',
        cost: 40,
        usageKey: 'freezeGun',
        code: 8,
        order: 7,
        desc: ['选择一颗对手棋子','随机冻结1-6层,对已冻结的棋子无效'],
    },
];

// 面板与规则里的展示顺序：按 order 排，别依赖数组字面量顺序
export const ITEMS_IN_ORDER = [...ITEMS].sort((a, b) => a.order - b.order);

export const ITEM_BY_ID = Object.fromEntries(ITEMS.map((item) => [item.id, item]));

export const ITEM_IDS = ITEMS_IN_ORDER.map((item) => item.id);

/** 自选道具的数量上限：房间设置里勾选 1~4 个，未配置时默认前 4 个 */
export const MAX_ENABLED_ITEMS = 4;

export const DEFAULT_ENABLED_ITEMS = ITEM_IDS.slice(0, MAX_ENABLED_ITEMS);

/**
 * 归一化「本局启用的道具集合」：
 * 允许传数组或逗号分隔字符串；丢掉未知 id 与重复项，最多保留 4 个；
 * 空集合（含非法输入）回落到默认前 4 个——道具模式不允许没有任何道具可用。
 */
export function normalizeEnabledItems(value) {
    if (value === null || value === undefined || value === '') return DEFAULT_ENABLED_ITEMS.slice();
    const list = Array.isArray(value)
        ? value
        : (typeof value === 'string' ? value.split(',') : null);
    if (!list) return DEFAULT_ENABLED_ITEMS.slice();

    const seen = new Set();
    const out = [];
    for (const raw of list) {
        const id = String(raw == null ? '' : raw).trim();
        if (!ITEM_BY_ID[id] || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
    }
    return out.length ? out.slice(0, MAX_ENABLED_ITEMS) : DEFAULT_ENABLED_ITEMS.slice();
}

/** 某道具在本局状态里是否启用（状态缺字段时按默认前 4 个处理） */
export function isItemEnabled(state, itemId) {
    const list = state && Array.isArray(state.enabledItems) && state.enabledItems.length
        ? state.enabledItems
        : DEFAULT_ENABLED_ITEMS;
    return list.includes(itemId);
}
