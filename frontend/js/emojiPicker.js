// 头像选择模态框：网格展示全部头像，点击即选；自定义头像在模态框内切换到涂鸦编辑器
import { avatarSvg } from './avatarBrush.js';
import { BRUSH_ICON_SVG } from './emojiRender.js';
import { mountAvatarBrushPanel } from './avatarBrushPanel.js';

// 给头像预览绑定打开选择器：点击或键盘 Enter/Space，重复调用只绑定一次
export function bindEmojiPickerTrigger(element, handler) {
    if (!element || element.dataset.pickerBound === '1') return;
    element.dataset.pickerBound = '1';
    element.addEventListener('click', handler);
    element.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handler();
        }
    });
}

export function openEmojiPicker(options = {}) {
    const {
        items = [],
        selectedKey = null,
        selectedCustom = false,
        playerNumber = 1,
        customAvatar = null,
        onSelect = null,
        onSaveCustom = null
    } = options;

    const overlay = document.createElement('div');
    overlay.className = 'mode-rules-overlay show';

    const panel = document.createElement('div');
    panel.className = 'mode-rules-popup emoji-picker-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', '选择头像');
    panel.innerHTML = `
        <div class="mode-rules-popup-header">
            <h2>选择头像</h2>
            <button type="button" class="mode-rules-close" aria-label="关闭">×</button>
        </div>
        <div class="mode-rules-popup-body"></div>
    `;

    const titleElement = panel.querySelector('.mode-rules-popup-header h2');
    const body = panel.querySelector('.mode-rules-popup-body');

    const grid = document.createElement('div');
    grid.className = 'emoji-picker-grid';

    const createTile = (key, name, svg, selected, custom) => {
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'emoji-picker-item';
        if (selected) tile.classList.add('selected');
        if (custom) tile.classList.add('emoji-picker-custom');
        tile.dataset.key = key;
        tile.innerHTML = `
            <span class="emoji-preview player-${playerNumber}-color emoji-picker-face">${svg}</span>
            <span class="emoji-picker-name"></span>
        `;
        tile.querySelector('.emoji-picker-name').textContent = name;
        return tile;
    };

    for (const item of items) {
        const selected = !selectedCustom && item.key === selectedKey;
        grid.appendChild(createTile(item.key, item.name, item.svg, selected, false));
    }

    // 自定义头像统一从画板进入：画完保存即选中
    if (typeof onSaveCustom === 'function') {
        const svg = customAvatar ? avatarSvg(customAvatar) : BRUSH_ICON_SVG;
        grid.appendChild(createTile('custom', '自定义', svg, selectedCustom, true));
    }

    body.appendChild(grid);
    overlay.appendChild(panel);

    const showBrushEditor = () => {
        titleElement.textContent = '自定义头像';
        body.replaceChildren();
        mountAvatarBrushPanel(body, {
            initialValue: customAvatar,
            colorVar: `--player-${playerNumber}-color`,
            onSave: (value) => {
                close();
                if (typeof onSaveCustom === 'function') onSaveCustom(value);
            },
            onCancel: () => {
                titleElement.textContent = '选择头像';
                body.replaceChildren(grid);
            }
        });
    };

    const handleKeyDown = (event) => {
        if (event.key === 'Escape') close();
    };

    const close = () => {
        document.removeEventListener('keydown', handleKeyDown);
        overlay.remove();
    };

    overlay.addEventListener('click', (event) => {
        if (event.target === overlay || event.target.closest('.mode-rules-close')) {
            close();
            return;
        }
        const tile = event.target.closest('.emoji-picker-item');
        if (!tile) return;
        if (tile.classList.contains('emoji-picker-custom')) {
            showBrushEditor();
            return;
        }
        close();
        if (typeof onSelect === 'function') onSelect(tile.dataset.key);
    });

    document.addEventListener('keydown', handleKeyDown);
    document.body.appendChild(overlay);
}
