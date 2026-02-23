// Chrome Extension Background Service Worker
// 处理右键菜单收藏功能

// ==================== 到期通知提醒（每 6 小时检查一次） ====================

const ALARM_NAME = 'digital-asset-manager-expiration-check';
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function toYMD(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function startOfToday() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function parseDateLocal(dateStr) {
  if (!dateStr) return null;
  // 兼容 YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return new Date(`${dateStr}T00:00:00`);
  }
  const d = new Date(dateStr);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function getSettings() {
  const result = await chrome.storage.local.get(['settings']);
  const s = result.settings || {};
  const defaults = {
    notifications: {
      enabled: true,
      daysBefore: [7, 3, 0],
      overdueMode: 'none', // none|once|daily
    },
  };
  return {
    ...defaults,
    ...s,
    notifications: {
      ...defaults.notifications,
      ...(s.notifications || {}),
    },
  };
}

async function runExpirationCheck() {
  try {
    const settings = await getSettings();
    if (!settings.notifications?.enabled) return;

    const daysBefore = Array.isArray(settings.notifications.daysBefore)
      ? settings.notifications.daysBefore
      : [7, 3, 0];
    // 归一化阈值：整数、去重
    const normalizedDaysBefore = Array.from(
      new Set(daysBefore.map((n) => Math.trunc(Number(n))).filter((n) => Number.isFinite(n)))
    );

    const overdueMode = settings.notifications?.overdueMode || 'none';

    const today = startOfToday();
    const todayKey = toYMD(today);

    const { assets = [], notificationLog = {}, overdueOnceLog = {}, notificationTargets = {} } = await chrome.storage.local.get([
      'assets',
      'notificationLog',
      'overdueOnceLog',
      'notificationTargets',
    ]);

    const newLog = { ...notificationLog };
    const newOverdueOnce = { ...overdueOnceLog };
    const newTargets = { ...notificationTargets };

    for (const asset of assets) {
      // 跳过软删资产（云端同步会保留 deletedAt）
      if (asset && asset.deletedAt) continue;

      // 你确认：A-3 = B，只要有到期日就提醒（不限定付费）
      const accountsWithExpire = (asset.accounts || []).filter((acc) => acc && acc.expireDate);
      if (accountsWithExpire.length === 0) continue;

      // 取最早到期日（更紧迫）
      let minDays = null;
      let minExpireYMD = null;
      let minAccountName = null;
      let targetUrl = asset.url;
      for (const acc of accountsWithExpire) {
        const expire = parseDateLocal(acc.expireDate);
        if (!expire) continue;
        const expireDay = new Date(expire.getFullYear(), expire.getMonth(), expire.getDate());
        const daysLeft = Math.round((expireDay.getTime() - today.getTime()) / MS_PER_DAY);
        if (minDays === null || daysLeft < minDays) {
          minDays = daysLeft;
          minExpireYMD = toYMD(expireDay);
          minAccountName = acc.name || null;
        }
      }
      if (minDays === null) continue;

      // 已过期提醒策略（可配置）
      if (minDays < 0) {
        if (overdueMode === 'none') continue;

        if (overdueMode === 'once') {
          // 只提醒一次：对每个资产只发一次“已过期”提醒
          if (newOverdueOnce[asset.id]) continue;
          newOverdueOnce[asset.id] = true;
        } else {
          // daily：每天最多一次（沿用 notificationLog 的去重 key）
          const logKey = `${todayKey}:${asset.id}`;
          if (newLog[logKey]) continue;
          newLog[logKey] = true;
        }
      } else {
        // 未过期：按阈值触发；每天最多一次
        if (!normalizedDaysBefore.includes(minDays)) continue;

        const logKey = `${todayKey}:${asset.id}`;
        if (newLog[logKey]) continue;
        newLog[logKey] = true;
      }

      // 生成通知
      const title = '数字资产管家｜到期提醒';
      const accountLine = minAccountName ? `账号：${minAccountName}` : '';
      const dateLine = minExpireYMD ? `到期日：${minExpireYMD}` : '';
      const dueLine = minDays < 0
        ? `${asset.name} 已过期（${Math.abs(minDays)}天）`
        : minDays === 0
        ? `${asset.name} 今天到期`
        : `${asset.name} 将在 ${minDays} 天后到期`;
      const message = [dueLine, accountLine, dateLine, targetUrl].filter(Boolean).join('\n');

      const notificationId = `dam:${Date.now()}:${asset.id}`;
      newTargets[notificationId] = { url: targetUrl, ts: Date.now() };

      chrome.notifications.create(notificationId, {
        type: 'basic',
        iconUrl: 'icons/icon-128.png',
        title,
        message,
      });
    }

    await chrome.storage.local.set({ notificationLog: newLog, overdueOnceLog: newOverdueOnce, notificationTargets: newTargets });
  } catch (e) {
    console.error('runExpirationCheck failed:', e);
  }
}

async function clearOldDamNotifications() {
  try {
    const all = await chrome.notifications.getAll();
    for (const id of Object.keys(all || {})) {
      if (id.startsWith('dam:')) {
        try {
          await chrome.notifications.clear(id);
        } catch {}
      }
    }
  } catch (e) {
    // 不强依赖；失败也不影响主流程
    console.warn('clearOldDamNotifications failed:', e);
  }
}

async function ensureAlarm() {
  try {
    // periodInMinutes 最小为 1
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: 360 });
  } catch (e) {
    console.warn('ensureAlarm failed:', e);
  }
}

const ALARM_ONCE_NAME = 'digital-asset-manager-expiration-check-once';

chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm) return;
  if (alarm.name === ALARM_NAME || alarm.name === ALARM_ONCE_NAME) {
    runExpirationCheck();
    // one-shot alarm 不需要保留
    if (alarm.name === ALARM_ONCE_NAME) {
      try { chrome.alarms.clear(ALARM_ONCE_NAME); } catch {}
    }
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  try {
    if (msg && msg.type === 'dam:settingsChanged') {
      // 1) 先清旧通知，避免重复误判
      clearOldDamNotifications().then(() => runExpirationCheck());

      // 2) 保险：再安排一次 one-shot alarm，唤醒/覆盖“刚好休眠”场景
      try {
        chrome.alarms.create(ALARM_ONCE_NAME, { when: Date.now() + 1500 });
      } catch {}

      sendResponse({ ok: true });
      return true;
    }

    if (msg && msg.type === 'dam:runCheckNow') {
      runExpirationCheck();
      sendResponse({ ok: true });
      return true;
    }
  } catch (e) {
    // ignore
  }
  sendResponse({ ok: false });
  return false;
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  try {
    const { notificationTargets = {} } = await chrome.storage.local.get(['notificationTargets']);
    const target = notificationTargets[notificationId];
    if (target?.url) {
      await chrome.tabs.create({ url: target.url });
    }
  } catch (e) {
    console.warn('notification click failed:', e);
  } finally {
    try {
      chrome.notifications.clear(notificationId);
    } catch {}
  }
});

// 安装时初始化
chrome.runtime.onInstalled.addListener(async () => {
  // 点击扩展图标时打开右侧抽屉（Side Panel）
  try {
    if (chrome.sidePanel?.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    }
  } catch (e) {
    // 忽略：浏览器版本不支持 sidePanel
    console.warn('sidePanel not supported:', e);
  }

  await ensureAlarm();
  // 清掉旧通知（避免用户误以为 reload 触发了重复提醒）
  await clearOldDamNotifications();
  // 你选择：A-1 = A，立刻检查一次
  runExpirationCheck();

  chrome.contextMenus.create({
    id: 'saveToAssetManager',
    title: '收藏到数字资产管家',
    contexts: ['page', 'selection'],
    documentUrlPatterns: ['http://*/*', 'https://*/*']
  });
});

// 浏览器启动/扩展唤醒时也确保 alarm 存在
chrome.runtime.onStartup?.addListener(() => {
  ensureAlarm();
  clearOldDamNotifications();
});

// 处理右键菜单点击
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'saveToAssetManager') {
    try {
      // 获取页面信息（title 和 URL）
      const url = tab.url;
      const title = tab.title || new URL(url).hostname;

      // 创建资产数据
      const asset = {
        name: title,
        url: url,
        category: 'AI工具/其他AI工具', // 默认分类
        accounts: [{
          id: crypto.randomUUID(),
          name: '默认账号',
          username: '',
          isPaid: false,
          paidAmount: 0,
          expireDate: '',
          expireDays: undefined
        }],
        subscriptionType: 'free',
        notes: info.selectionText || '',
      };

      // 保存到 chrome.storage.local
      chrome.storage.local.get(['assets'], (result) => {
        const assets = result.assets || [];
        const newAsset = {
          ...asset,
          id: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        assets.push(newAsset);
        chrome.storage.local.set({ assets }, () => {
          // 显示通知
          chrome.notifications.create({
            type: 'basic',
            iconUrl: 'icons/icon-128.png',
            title: '收藏成功',
            message: `"${title}" 已添加到数字资产管家`,
          });
        });
      });
    } catch (error) {
      console.error('保存资产失败:', error);
      chrome.notifications.create({
        type: 'basic',
        iconUrl: 'icons/icon-128.png',
        title: '收藏失败',
        message: error.message || '未知错误',
      });
    }
  }
});
