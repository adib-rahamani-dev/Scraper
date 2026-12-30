import { MESSENGER_PLATFORMS } from '../shared/outreach.js';
import { isSyntheticDemoPhone } from '../shared/demo-dataset.js';
import {
  assertValidPlatform,
  countSentTodayForPlatform,
  getOutreachCampaign,
  hasPriorSentMessage,
  isPhoneBlacklisted,
  refreshCampaignCounters,
  syncOutreachToLeadCrm,
  updateCampaignState,
  updateOutreachItemState,
} from './outreach-db.js';
import { db } from './db.js';

const companionBase = () => `http://127.0.0.1:${Number(process.env.COMPANION_PORT ?? 4311)}`;
const companionHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (process.env.LEAD_RADAR_COMPANION_TOKEN) {
    headers['x-companion-token'] = process.env.LEAD_RADAR_COMPANION_TOKEN;
  }
  return headers;
};

type CampaignController = { abort: boolean; fetchAbort: AbortController | null };
const activeControllers = new Map<number, CampaignController>();
const activePlatforms = new Map<string, number>();

const sleep = (ms: number, controller: CampaignController) =>
  new Promise<void>((resolve) => {
    const deadline = Date.now() + Math.max(0, ms);
    const step = 300;
    const tick = () => {
      if (controller.abort) return resolve();
      const remaining = deadline - Date.now();
      if (remaining <= 0) return resolve();
      setTimeout(tick, Math.min(step, remaining));
    };
    const remaining = deadline - Date.now();
    if (remaining <= 0 || controller.abort) return resolve();
    setTimeout(tick, Math.min(step, remaining));
  });

export function isOutreachCampaignActive(campaignId: number): boolean {
  return activeControllers.has(campaignId);
}

export function activeOutreachCount(): number {
  return activeControllers.size;
}

export function startOutreachCampaign(campaignId: number): void {
  if (activeControllers.has(campaignId)) {
    throw new Error('این کمپین هم‌اکنون در حال اجرا است.');
  }
  const detail = getOutreachCampaign(campaignId);
  if (!detail) throw new Error('کمپین یافت نشد.');
  const platform = assertValidPlatform(detail.campaign.platform);
  const runningSamePlatform = activePlatforms.get(platform);
  if (runningSamePlatform && runningSamePlatform !== campaignId) {
    throw new Error('یک کمپین دیگر روی همین پیام‌رسان در حال اجراست؛ ابتدا آن را متوقف کنید.');
  }
  const pending = detail.items.filter((i) => i.status === 'pending');
  if (!pending.length) {
    throw new Error('هیچ مخاطب در صفی برای ارسال باقی نمانده است.');
  }
  const unapprovedFirst = pending.find((i) => !isPhoneBlacklisted(i.phone) && !i.approvedByHuman && !hasPriorSentMessage(i.phone));
  if (unapprovedFirst) {
    throw new Error('برای ارسال اولین پیام به هر سرنخ، ابتدا باید متن پیام را بررسی و تأیید انسانی کنید.');
  }

  const controller: CampaignController = { abort: false, fetchAbort: null };
  activeControllers.set(campaignId, controller);
  activePlatforms.set(platform, campaignId);
  updateCampaignState(campaignId, {
    status: 'running',
    finishedAt: null,
    lastMessage: 'در حال اتصال به پنجره پیام‌رسان و شروع ارسال…',
  });

  void runCampaignLoop(campaignId, controller).finally(() => {
    activeControllers.delete(campaignId);
    if (activePlatforms.get(platform) === campaignId) activePlatforms.delete(platform);
  });
}

export function pauseOutreachCampaign(campaignId: number): boolean {
  const detail = getOutreachCampaign(campaignId);
  if (!detail) return false;
  const ctrl = activeControllers.get(campaignId);
  if (ctrl) {
    ctrl.abort = true;
    ctrl.fetchAbort?.abort();
  }
  updateCampaignState(campaignId, {
    status: 'paused',
    lastMessage: 'ارسال توسط کاربر متوقف (مکث) شد.',
  });
  return true;
}

export function cancelOutreachCampaign(campaignId: number): boolean {
  const detail = getOutreachCampaign(campaignId);
  if (!detail) return false;
  const ctrl = activeControllers.get(campaignId);
  if (ctrl) {
    ctrl.abort = true;
    ctrl.fetchAbort?.abort();
  }
  db.prepare("UPDATE outreach_items SET status = 'skipped', error_message = 'لغو کمپین' WHERE campaign_id = ? AND status IN ('pending', 'sending')").run(campaignId);
  refreshCampaignCounters(campaignId);
  updateCampaignState(campaignId, {
    status: 'cancelled',
    finishedAt: new Date().toISOString(),
    lastMessage: 'کمپین لغو شد.',
  });
  return true;
}

export function skipOutreachItem(campaignId: number, itemId: number): boolean {
  const res = db.prepare("UPDATE outreach_items SET status = 'skipped', error_message = 'رد شده توسط کاربر' WHERE id = ? AND campaign_id = ? AND status IN ('pending', 'failed')").run(
    itemId,
    campaignId,
  );
  if (Number(res.changes) === 0) return false;
  refreshCampaignCounters(campaignId);
  const detail = getOutreachCampaign(campaignId);
  if (detail && detail.campaign.status === 'paused' && !detail.items.some((i) => i.status === 'pending')) {
    updateCampaignState(campaignId, {
      status: 'completed',
      finishedAt: new Date().toISOString(),
      lastMessage: 'تمام پیام‌های صف پردازش یا رد شدند.',
    });
  }
  return true;
}

export function retryFailedOutreachItems(campaignId: number): boolean {
  const detail = getOutreachCampaign(campaignId);
  if (!detail) return false;
  const res = db.prepare("UPDATE outreach_items SET status = 'pending', error_message = '' WHERE campaign_id = ? AND status IN ('failed')").run(
    campaignId,
  );
  refreshCampaignCounters(campaignId);
  if (Number(res.changes) > 0 && (detail.campaign.status === 'completed' || detail.campaign.status === 'cancelled' || detail.campaign.status === 'failed')) {
    updateCampaignState(campaignId, {
      status: 'paused',
      finishedAt: null,
      lastMessage: 'موارد ناموفق به صف انتظار برگردانده شدند؛ آماده ادامه ارسال.',
    });
  }
  return true;
}

async function runCampaignLoop(campaignId: number, controller: CampaignController): Promise<void> {
  const initial = getOutreachCampaign(campaignId);
  if (!initial) return;
  const platform = assertValidPlatform(initial.campaign.platform);
  const platformLabel = MESSENGER_PLATFORMS.find((p) => p.id === platform)?.label || platform;
  let batchCounter = 0;

  while (!controller.abort) {
    const current = getOutreachCampaign(campaignId);
    if (!current || current.campaign.status !== 'running') break;

    const nextItem = current.items.find((i) => i.status === 'pending');
    if (!nextItem) {
      refreshCampaignCounters(campaignId);
      updateCampaignState(campaignId, {
        status: 'completed',
        finishedAt: new Date().toISOString(),
        lastMessage: 'تمام پیام‌های صف پردازش شدند.',
      });
      break;
    }

    if (isSyntheticDemoPhone(nextItem.phone)) {
      updateOutreachItemState(nextItem.id, 'skipped', 'شماره نمونه حالت دمو (ارسال واقعی انجام نشد)');
      refreshCampaignCounters(campaignId);
      continue;
    }

    if (isPhoneBlacklisted(nextItem.phone)) {
      updateOutreachItemState(nextItem.id, 'skipped', 'در لیست سیاه / لغو اشتراک');
      refreshCampaignCounters(campaignId);
      continue;
    }

    if (!nextItem.approvedByHuman && !hasPriorSentMessage(nextItem.phone)) {
      updateCampaignState(campaignId, {
        status: 'paused',
        lastMessage: 'برای ارسال اولین پیام به این سرنخ، ابتدا تأیید انسانی لازم است.',
      });
      break;
    }

    const sentToday = countSentTodayForPlatform(platform);
    if (sentToday >= current.campaign.dailyLimit) {
      updateCampaignState(campaignId, {
        status: 'paused',
        lastMessage: `سقف روزانه (${current.campaign.dailyLimit.toLocaleString('fa-IR')} پیام در ${platformLabel}) تکمیل شد؛ صف برای امنیت حساب متوقف شد.`,
      });
      break;
    }

    updateOutreachItemState(nextItem.id, 'sending');
    updateCampaignState(campaignId, {
      lastMessage: `در حال ارسال به ${nextItem.title || nextItem.phone} (${nextItem.phone})…`,
    });

    const fetchAbort = new AbortController();
    controller.fetchAbort = fetchAbort;
    const timeoutId = setTimeout(() => fetchAbort.abort(), 90_000);

    try {
      const response = await fetch(`${companionBase()}/api/messengers/${encodeURIComponent(platform)}/send`, {
        method: 'POST',
        headers: companionHeaders(),
        body: JSON.stringify({
          phone: nextItem.phone,
          message: nextItem.renderedText,
          title: nextItem.title,
        }),
        signal: fetchAbort.signal,
      });

      const result = (await response.json().catch(() => ({}))) as {
        status?: 'sent' | 'not_registered' | 'needs_login' | 'rate_limited' | 'failed';
        message?: string;
        error?: string;
      };

      // Re-check DB state before applying outcome so pause/cancel is never overwritten!
      const fresh = getOutreachCampaign(campaignId);
      const stillRunning = Boolean(fresh && fresh.campaign.status === 'running' && !controller.abort);

      if (!response.ok) {
        if (stillRunning) {
          updateOutreachItemState(nextItem.id, 'failed', result.error || 'خطای سرویس مرورگر پیام‌رسان');
          refreshCampaignCounters(campaignId);
          updateCampaignState(campaignId, {
            status: 'paused',
            lastMessage: result.error || 'ارتباط با مرورگر پیام‌رسان برقرار نشد؛ پس از بررسی ادامه دهید.',
          });
        } else if (fresh && fresh.campaign.status === 'paused') {
          updateOutreachItemState(nextItem.id, 'pending', '');
          refreshCampaignCounters(campaignId);
        }
        break;
      }

      if (result.status === 'sent') {
        const now = new Date().toISOString();
        updateOutreachItemState(nextItem.id, 'sent', '', now);
        syncOutreachToLeadCrm(nextItem, platformLabel);
        batchCounter++;
        refreshCampaignCounters(campaignId);
        if (!stillRunning) break;
      } else if (!stillRunning) {
        if (fresh && fresh.campaign.status === 'paused') {
          updateOutreachItemState(nextItem.id, 'pending', '');
          refreshCampaignCounters(campaignId);
        }
        break;
      } else if (result.status === 'needs_login' || result.status === 'rate_limited') {
        updateOutreachItemState(nextItem.id, 'pending', result.message || '');
        refreshCampaignCounters(campaignId);
        updateCampaignState(campaignId, {
          status: 'paused',
          lastMessage: result.message || 'نیاز به ورود یا توقف موقت در پیام‌رسان.',
        });
        break;
      } else if (result.status === 'not_registered') {
        updateOutreachItemState(nextItem.id, 'not_registered', result.message || 'شماره در پیام‌رسان ثبت نشده است.');
        refreshCampaignCounters(campaignId);
      } else {
        updateOutreachItemState(nextItem.id, 'failed', result.message || 'ارسال انجام نشد.');
        refreshCampaignCounters(campaignId);
      }
    } catch (error) {
      const fresh = getOutreachCampaign(campaignId);
      if (controller.abort || !fresh || fresh.campaign.status !== 'running') {
        if (fresh && fresh.campaign.status === 'paused') {
          updateOutreachItemState(nextItem.id, 'pending', '');
          refreshCampaignCounters(campaignId);
        }
        break;
      }
      updateOutreachItemState(nextItem.id, 'pending', error instanceof Error ? error.message : 'خطای ارتباط');
      refreshCampaignCounters(campaignId);
      updateCampaignState(campaignId, {
        status: 'paused',
        lastMessage: 'ارتباط با سرویس همراه مرورگر قطع شد؛ پس از بررسی، ادامه دهید.',
      });
      break;
    } finally {
      clearTimeout(timeoutId);
      controller.fetchAbort = null;
    }

    if (controller.abort) break;

    const latest = getOutreachCampaign(campaignId);
    if (!latest || !latest.items.some((i) => i.status === 'pending')) continue;

    if (batchCounter > 0 && batchCounter % current.campaign.batchSize === 0) {
      updateCampaignState(campaignId, {
        lastMessage: `استراحت هوشمند ضدبلاک بعد از ${current.campaign.batchSize.toLocaleString('fa-IR')} پیام (${Math.round(current.campaign.batchPauseMs / 1000)} ثانیه)…`,
      });
      await sleep(current.campaign.batchPauseMs, controller);
    } else {
      const span = Math.max(0, current.campaign.maxDelayMs - current.campaign.minDelayMs);
      const waitMs = current.campaign.minDelayMs + Math.floor(Math.random() * (span + 1));
      updateCampaignState(campaignId, {
        lastMessage: `انتظار انسانی تا ارسال بعدی (${Math.round(waitMs / 1000)} ثانیه)…`,
      });
      await sleep(waitMs, controller);
    }
  }
}
