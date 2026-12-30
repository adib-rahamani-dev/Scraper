import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Ban, CheckCircle2, Clock, ExternalLink, ListChecks, LoaderCircle, MessageCircle,
  Pause, Play, Plus, RefreshCw, Send, Shield, SkipForward, Sparkles, Square, Trash2, Users, Wand2, X,
} from 'lucide-react';
import type { Lead } from '../shared/types';
import {
  normalizeIranMobile, renderOutreachMessage,
  type BlacklistEntry, type MessengerMeta, type MessengerPlatform, type OutreachCampaign, type OutreachItem, type OutreachRecipientInput, type OutreachTemplate,
} from '../shared/outreach';

type PlatformWithStatus = MessengerMeta & {
  open: boolean;
  state: 'signed-in' | 'needs-login' | 'not-open' | 'unknown';
  statusMessage: string;
};

type CampaignDetail = {
  campaign: OutreachCampaign;
  items: OutreachItem[];
};

const itemStatusLabel: Record<OutreachItem['status'], string> = {
  pending: 'در صف',
  sending: 'در حال ارسال…',
  sent: 'ارسال شد',
  not_registered: 'بدون حساب در پیام‌رسان',
  failed: 'خطا',
  skipped: 'رد شده',
};

const campaignStatusLabel: Record<OutreachCampaign['status'], string> = {
  draft: 'آماده شروع',
  running: 'در حال ارسال زنده',
  paused: 'متوقف (مکث)',
  completed: 'تکمیل‌شده',
  cancelled: 'لغوشده',
  failed: 'ناموفق',
};

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...options, headers: { 'content-type': 'application/json', ...options?.headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'خطا در ارتباط با سرور');
  return data as T;
}

export default function OutreachView({
  leads,
  preselectedRecipients,
  onClearPreselected,
  onToast,
  onLeadsUpdated,
}: {
  leads: Lead[];
  preselectedRecipients: OutreachRecipientInput[];
  onClearPreselected: () => void;
  onToast: (kind: 'ok' | 'error', text: string) => void;
  onLeadsUpdated: () => void;
}) {
  const [platforms, setPlatforms] = useState<PlatformWithStatus[]>([]);
  const [selectedPlatform, setSelectedPlatform] = useState<MessengerPlatform>('whatsapp');
  const [templates, setTemplates] = useState<OutreachTemplate[]>([]);
  const [campaigns, setCampaigns] = useState<OutreachCampaign[]>([]);
  const [blacklist, setBlacklist] = useState<BlacklistEntry[]>([]);
  const [blacklistPhone, setBlacklistPhone] = useState('');
  const [blacklistReason, setBlacklistReason] = useState('');
  const [firstMessageApproved, setFirstMessageApproved] = useState(false);
  const [activeCampaign, setActiveCampaign] = useState<CampaignDetail | null>(null);

  const [campaignName, setCampaignName] = useState('');
  const [templateBody, setTemplateBody] = useState(
    '{سلام|درود|وقت بخیر} {نام} عزیز 🌟\nاطلاعات کسب‌وکار شما در {شهر} ({دسته}) را دیدیم.\nبرای همکاری و ارسال کاتالوگ/تعرفه در خدمتتون هستیم.',
  );
  const [templateName, setTemplateName] = useState('');

  const [recipientSource, setRecipientSource] = useState<'bank' | 'paste'>('bank');
  const [bankFilterStatus, setBankFilterStatus] = useState<'all' | 'new' | 'qualified'>('all');
  const [bankFilterCity, setBankFilterCity] = useState('');
  const [selectedRecipients, setSelectedRecipients] = useState<OutreachRecipientInput[]>(preselectedRecipients);
  const [pasteText, setPasteText] = useState('');

  const [minDelaySec, setMinDelaySec] = useState(18);
  const [maxDelaySec, setMaxDelaySec] = useState(35);
  const [batchSize, setBatchSize] = useState(15);
  const [batchPauseSec, setBatchPauseSec] = useState(90);
  const [dailyLimit, setDailyLimit] = useState(80);

  const [busy, setBusy] = useState(false);
  const [browserBusy, setBrowserBusy] = useState<string | null>(null);
  const activeCampaignIdRef = useRef<number | null>(null);
  const switchSeqRef = useRef(0);
  const onLeadsUpdatedRef = useRef(onLeadsUpdated);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  onLeadsUpdatedRef.current = onLeadsUpdated;
  activeCampaignIdRef.current = activeCampaign?.campaign.id ?? null;

  useEffect(() => {
    if (preselectedRecipients.length > 0) {
      setSelectedRecipients(preselectedRecipients);
      setRecipientSource('bank');
      onClearPreselected();
    }
  }, [preselectedRecipients, onClearPreselected]);

  const loadMeta = async () => {
    try {
      const [pRes, tRes, cRes, bRes] = await Promise.all([
        api<{ platforms: PlatformWithStatus[] }>('/api/outreach/platforms'),
        api<OutreachTemplate[]>('/api/outreach/templates'),
        api<OutreachCampaign[]>('/api/outreach/campaigns'),
        api<BlacklistEntry[]>('/api/outreach/blacklist').catch(() => [] as BlacklistEntry[]),
      ]);
      setPlatforms(pRes.platforms);
      setTemplates(tRes);
      setCampaigns(cRes);
      setBlacklist(bRes);
      if (!activeCampaignIdRef.current && cRes.length > 0) {
        const running = cRes.find((c) => c.status === 'running' || c.status === 'paused') ?? cRes[0]!;
        const seq = ++switchSeqRef.current;
        const detail = await api<CampaignDetail>(`/api/outreach/campaigns/${running.id}`);
        if (seq === switchSeqRef.current) setActiveCampaign(detail);
      }
    } catch { /* ignore initial */ }
  };

  useEffect(() => {
    void loadMeta();
  }, []);

  useEffect(() => {
    if (!activeCampaign) return;
    const campId = activeCampaign.campaign.id;
    const isRunning = activeCampaign.campaign.status === 'running';
    const timer = window.setInterval(() => {
      const seq = switchSeqRef.current;
      void api<CampaignDetail>(`/api/outreach/campaigns/${campId}`)
        .then((detail) => {
          if (seq !== switchSeqRef.current || activeCampaignIdRef.current !== campId) return;
          setActiveCampaign(detail);
          setCampaigns((prev) => prev.map((c) => (c.id === detail.campaign.id ? detail.campaign : c)));
          if (isRunning && detail.campaign.status !== 'running') {
            onLeadsUpdatedRef.current();
          }
        })
        .catch(() => {});
    }, isRunning ? 2500 : 8000);
    return () => window.clearInterval(timer);
  }, [activeCampaign?.campaign.id, activeCampaign?.campaign.status]);

  const mobileLeads = useMemo(() => {
    return leads
      .map((l) => ({ lead: l, mobile: normalizeIranMobile(l.phone) }))
      .filter((item): item is { lead: Lead; mobile: string } => Boolean(item.mobile))
      .filter((item) => (bankFilterStatus === 'all' ? true : item.lead.status === bankFilterStatus))
      .filter((item) => (!bankFilterCity ? true : item.lead.city === bankFilterCity));
  }, [leads, bankFilterStatus, bankFilterCity]);

  const cities = useMemo(() => Array.from(new Set(leads.map((l) => l.city).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fa')), [leads]);

  const sampleRecipient = useMemo<OutreachRecipientInput>(
    () => selectedRecipients[0] ?? {
      title: 'فروشگاه نمونه تهران',
      city: 'تهران',
      category: 'لوازم جانبی',
      phone: '09123456789',
      source: 'گوگل مپ',
    },
    [selectedRecipients],
  );

  const livePreview = useMemo(() => renderOutreachMessage(templateBody, sampleRecipient, () => 0), [templateBody, sampleRecipient]);

  const currentPlatform = platforms.find((p) => p.id === selectedPlatform);

  const openMessenger = async (platform: MessengerPlatform) => {
    setBrowserBusy(platform);
    try {
      const res = await api<{ open: boolean; state: string; message: string }>(`/api/outreach/browser/${platform}/open`, {
        method: 'POST',
        body: '{}',
      });
      onToast('ok', res.message || 'پنجره پیام‌رسان باز شد؛ در صورت نیاز وارد شوید.');
      await loadMeta();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'باز کردن پیام‌رسان ممکن نشد.');
    } finally {
      setBrowserBusy(null);
    }
  };

  const loadFromBank = () => {
    const seen = new Set<string>();
    const mapped: OutreachRecipientInput[] = [];
    for (const { lead, mobile } of mobileLeads) {
      if (seen.has(mobile)) continue;
      seen.add(mobile);
      mapped.push({
        leadId: lead.id,
        phone: mobile,
        title: lead.title,
        city: lead.city,
        category: lead.category,
        source: lead.source,
      });
    }
    setSelectedRecipients(mapped);
    onToast('ok', `${mapped.length.toLocaleString('fa-IR')} شماره موبایل یکتای معتبر بارگذاری شد.`);
  };

  const parsePasted = async () => {
    try {
      const res = await api<{ recipients: OutreachRecipientInput[]; count: number }>('/api/outreach/parse-recipients', {
        method: 'POST',
        body: JSON.stringify({ text: pasteText }),
      });
      setSelectedRecipients(res.recipients);
      onToast('ok', `${res.count.toLocaleString('fa-IR')} شماره موبایل یکتا استخراج شد.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'خطا در تحلیل شماره‌ها');
    }
  };

  const saveTemplate = async () => {
    if (!templateName.trim()) {
      onToast('error', 'ابتدا نام قالب را وارد کنید.');
      return;
    }
    try {
      const saved = await api<OutreachTemplate>('/api/outreach/templates', {
        method: 'POST',
        body: JSON.stringify({ name: templateName, platform: selectedPlatform, body: templateBody }),
      });
      setTemplates((prev) => [saved, ...prev]);
      setTemplateName('');
      onToast('ok', 'قالب پیام ذخیره شد.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ذخیره قالب انجام نشد.');
    }
  };

  const clampInt = (v: number, min: number, max: number, fallback: number) =>
    Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

  const createAndStart = async (autoStart: boolean) => {
    if (!selectedRecipients.length) {
      onToast('error', 'ابتدا مخاطبان را از بانک سرنخ‌ها بارگذاری یا شماره‌ها را وارد کنید.');
      return;
    }
    if (autoStart && !firstMessageApproved) {
      onToast('error', 'برای شروع ارسال پیام اول به سرنخ‌ها، ابتدا تیک بررسی و تأیید انسانی پیش‌نمایش پیام را بزنید.');
      return;
    }
    const safeMin = clampInt(minDelaySec, 18, 300, 18);
    const safeMax = clampInt(Math.max(safeMin, maxDelaySec), 18, 360, Math.max(safeMin, 35));
    const safeBatch = clampInt(batchSize, 3, 50, 15);
    const safePause = clampInt(batchPauseSec, 30, 900, 90);
    const safeDaily = clampInt(dailyLimit, 1, 80, 80);
    setBusy(true);
    try {
      const seq = ++switchSeqRef.current;
      const detail = await api<CampaignDetail & { blacklistedCount?: number }>('/api/outreach/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          name: campaignName.trim() || `${currentPlatform?.label || selectedPlatform} · ${new Date().toLocaleDateString('fa-IR')}`,
          platform: selectedPlatform,
          templateBody,
          recipients: selectedRecipients,
          minDelayMs: safeMin * 1000,
          maxDelayMs: safeMax * 1000,
          batchSize: safeBatch,
          batchPauseMs: safePause * 1000,
          dailyLimit: safeDaily,
          firstMessageApproved,
          autoStart,
        }),
      });
      if (seq === switchSeqRef.current) setActiveCampaign(detail);
      setCampaigns((prev) => [detail.campaign, ...prev]);
      setCampaignName('');
      const blMsg = detail.blacklistedCount ? ` (${detail.blacklistedCount.toLocaleString('fa-IR')} شماره به‌دلیل لیست سیاه حذف شد)` : '';
      onToast('ok', (autoStart ? 'صف ارسال ایمن شروع شد!' : 'کمپین در پیش‌نویس ساخته شد.') + blMsg);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ساخت کمپین ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const approveActiveCampaign = async () => {
    if (!activeCampaign) return;
    setBusy(true);
    try {
      const detail = await api<CampaignDetail>(`/api/outreach/campaigns/${activeCampaign.campaign.id}/approve`, {
        method: 'POST',
        body: '{}',
      });
      setActiveCampaign(detail);
      onToast('ok', 'متن پیام اول برای مخاطبان در صف این کمپین تأیید انسانی شد.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'تأیید پیام‌ها انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const addBlacklistEntry = async () => {
    if (!blacklistPhone.trim()) return;
    try {
      const entry = await api<BlacklistEntry>('/api/outreach/blacklist', {
        method: 'POST',
        body: JSON.stringify({ phone: blacklistPhone.trim(), reason: blacklistReason.trim() || 'درخواست لغو اشتراک', source: 'manual' }),
      });
      setBlacklist((prev) => [entry, ...prev.filter((b) => b.phone !== entry.phone)]);
      setBlacklistPhone('');
      setBlacklistReason('');
      onToast('ok', `شماره ${entry.phone} در لیست سیاه دائمی ثبت شد.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ثبت در لیست سیاه انجام نشد.');
    }
  };

  const removeBlacklistEntry = async (phone: string) => {
    try {
      await api(`/api/outreach/blacklist/${encodeURIComponent(phone)}`, { method: 'DELETE' });
      setBlacklist((prev) => prev.filter((b) => b.phone !== phone));
      onToast('ok', `شماره ${phone} از لیست سیاه خارج شد.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'حذف از لیست سیاه انجام نشد.');
    }
  };

  const controlCampaign = async (action: 'start' | 'pause' | 'cancel' | 'retry-failed') => {
    if (!activeCampaign) return;
    setBusy(true);
    try {
      const detail = await api<CampaignDetail>(`/api/outreach/campaigns/${activeCampaign.campaign.id}/${action}`, {
        method: 'POST',
        body: '{}',
      });
      setActiveCampaign(detail);
      setCampaigns((prev) => prev.map((c) => (c.id === detail.campaign.id ? detail.campaign : c)));
      onLeadsUpdated();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'عملیات انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const skipItem = async (itemId: number) => {
    if (!activeCampaign) return;
    try {
      const detail = await api<CampaignDetail>(`/api/outreach/campaigns/${activeCampaign.campaign.id}/items/${itemId}/skip`, {
        method: 'POST',
        body: '{}',
      });
      setActiveCampaign(detail);
    } catch { /* ignore */ }
  };

  const insertToken = (token: string) => {
    const el = editorRef.current;
    if (!el || typeof el.selectionStart !== 'number') {
      setTemplateBody((prev) => `${prev}${prev.endsWith(' ') || prev.endsWith('\n') || !prev ? '' : ' '}${token}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd ?? start;
    setTemplateBody((prev) => `${prev.slice(0, start)}${token}${prev.slice(end)}`);
    window.requestAnimationFrame(() => {
      el.focus();
      const caret = start + token.length;
      el.setSelectionRange(caret, caret);
    });
  };

  const activeCamp = activeCampaign?.campaign;
  const activeProgress = activeCamp && activeCamp.totalCount > 0
    ? Math.round(((activeCamp.sentCount + activeCamp.failedCount + activeCamp.skippedCount) / activeCamp.totalCount) * 100)
    : 0;

  return (
    <div className="outreach-studio">
      <div className="page-head">
        <div>
          <p>پیگیری هدفمند با تأیید انسانی و رعایت سقف روزانه</p>
          <h1>استودیو پیام‌رسانی ایمن</h1>
          <span>متن شخصی‌سازی‌شده را بررسی و تأیید کنید، سپس با فاصله انسانی و احترام به لیست سیاه به کسب‌وکارها پیام دهید.</span>
        </div>
        <div className="page-actions">
          <button type="button" className="ghost-button" onClick={() => void loadMeta()}>
            <RefreshCw size={16} /> بررسی وضعیت اتصال
          </button>
        </div>
      </div>

      {/* Step 1: Platforms */}
      <section className="panel outreach-platforms-panel">
        <div className="outreach-sec-head">
          <div>
            <strong>۱. انتخاب پیام‌رسان و ورود یک‌باره</strong>
            <small>نشست هر پیام‌رسان جداگانه و دائمی روی سیستم ذخیره می‌شود؛ یک‌بار با QR یا پیامک وارد شوید.</small>
          </div>
        </div>
        <div className="messenger-grid">
          {platforms.map((p) => {
            const active = selectedPlatform === p.id;
            const signedIn = p.state === 'signed-in';
            return (
              <article
                key={p.id}
                role="button"
                tabIndex={0}
                aria-pressed={active}
                className={`messenger-card ${active ? 'selected' : ''}`}
                onClick={() => setSelectedPlatform(p.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedPlatform(p.id);
                  }
                }}
              >
                <div className="messenger-card-top">
                  <span className="messenger-dot" style={{ background: p.accent }} />
                  <b>{p.label}</b>
                  <em className={`messenger-state ${p.state}`}>
                    {signedIn ? 'متصل' : p.open ? 'در انتظار ورود' : 'بسته'}
                  </em>
                </div>
                <small>{p.notes}</small>
                <div className="messenger-card-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={browserBusy === p.id}
                    onClick={() => void openMessenger(p.id)}
                  >
                    {browserBusy === p.id ? <LoaderCircle size={14} className="spin" /> : <ExternalLink size={14} />}
                    {p.open ? 'نمایش پنجره' : 'بازکردن و ورود'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Main Composer Grid */}
      <div className="outreach-composer-grid">
        {/* Step 2: Recipients */}
        <section className="panel outreach-box">
          <div className="outreach-sec-head">
            <strong><Users size={17} /> ۲. لیست مخاطبان ({selectedRecipients.length.toLocaleString('fa-IR')} شماره آماده)</strong>
            <div className="segmented-tabs">
              <button type="button" aria-pressed={recipientSource === 'bank'} onClick={() => setRecipientSource('bank')}>از بانک سرنخ‌ها</button>
              <button type="button" aria-pressed={recipientSource === 'paste'} onClick={() => setRecipientSource('paste')}>چسباندن شماره‌ها</button>
            </div>
          </div>

          {recipientSource === 'bank' ? (
            <div className="outreach-bank-picker">
              <div className="outreach-filter-row">
                <select value={bankFilterStatus} onChange={(e) => setBankFilterStatus(e.target.value as 'all' | 'new' | 'qualified')}>
                  <option value="all">همه وضعیت‌ها ({leads.filter((l) => normalizeIranMobile(l.phone)).length.toLocaleString('fa-IR')})</option>
                  <option value="new">فقط سرنخ‌های جدید</option>
                  <option value="qualified">فقط سرنخ‌های باارزش</option>
                </select>
                <select value={bankFilterCity} onChange={(e) => setBankFilterCity(e.target.value)}>
                  <option value="">همه شهرها</option>
                  {cities.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <button type="button" className="primary-button" onClick={loadFromBank}>
                  <Plus size={15} /> بارگذاری ({mobileLeads.length.toLocaleString('fa-IR')} موبایل)
                </button>
              </div>
            </div>
          ) : (
            <div className="outreach-paste-picker">
              <textarea
                rows={4}
                dir="ltr"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={'09123456789, فروشگاه آلفا, تهران\n09351112233, کلینیک بهار, شیراز'}
              />
              <button type="button" className="ghost-button" onClick={() => void parsePasted()} disabled={!pasteText.trim()}>
                <ListChecks size={15} /> استخراج و حذف تکراری‌ها
              </button>
            </div>
          )}

          {selectedRecipients.length > 0 ? (
            <div className="recipient-chips-preview">
              <div className="recipient-chips-bar">
                <span>مخاطبان انتخاب‌شده برای ارسال:</span>
                <button type="button" className="text-button" onClick={() => setSelectedRecipients([])}>
                  <X size={13} /> پاک کردن لیست
                </button>
              </div>
              <div className="recipient-mini-list">
                {selectedRecipients.slice(0, 8).map((r) => (
                  <span key={r.phone} className="recipient-pill">
                    <b>{r.title || 'بدون عنوان'}</b>
                    <small dir="ltr">{r.phone}</small>
                  </span>
                ))}
                {selectedRecipients.length > 8 && (
                  <span className="recipient-pill more">+{(selectedRecipients.length - 8).toLocaleString('fa-IR')} مخاطب دیگر</span>
                )}
              </div>
            </div>
          ) : (
            <p className="outreach-muted-hint">هنوز مخاطبی انتخاب نشده است. از فیلتر بالا بارگذاری کنید یا از «بانک سرنخ‌ها» گزینه‌ها را تیک بزنید.</p>
          )}
        </section>

        {/* Step 3: Message Template + Live Preview */}
        <section className="panel outreach-box">
          <div className="outreach-sec-head">
            <strong><Wand2 size={17} /> ۳. متن آماده، متغیرها و Spintax ضداسپم</strong>
            <select
              className="template-select"
              value=""
              onChange={(e) => {
                const tpl = templates.find((t) => t.id === Number(e.target.value));
                if (tpl) setTemplateBody(tpl.body);
              }}
            >
              <option value="">انتخاب از قالب‌های آماده…</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>

          <div className="token-chips">
            {['{نام}', '{شهر}', '{دسته}', '{شماره}', '{سلام|درود|وقت بخیر}'].map((tk) => (
              <button key={tk} type="button" className="quick-chip" onClick={() => insertToken(tk)}>
                <Sparkles size={11} /> {tk}
              </button>
            ))}
          </div>

          <textarea
            ref={editorRef}
            className="outreach-editor"
            rows={5}
            value={templateBody}
            onChange={(e) => setTemplateBody(e.target.value)}
            placeholder="متن پیام خود را بنویسید…"
          />

          <div className="template-save-row">
            <input
              type="text"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="نام قالب برای ذخیره (اختیاری)…"
            />
            <button type="button" className="ghost-button" onClick={() => void saveTemplate()} disabled={!templateName.trim()}>
              ذخیره قالب
            </button>
          </div>

          <div className="chat-preview-bubble">
            <small>پیش‌نمایش پیام برای «{sampleRecipient.title || sampleRecipient.phone}»:</small>
            <p>{livePreview}</p>
          </div>
        </section>
      </div>

      {/* Step 4: Rate Limit, Human Approval & Launch */}
      <section className="panel outreach-launch-bar">
        <div className="outreach-safety-grid">
          <label>
            <span>نام کمپین</span>
            <input type="text" value={campaignName} onChange={(e) => setCampaignName(e.target.value)} placeholder={`پیام‌رسانی ${currentPlatform?.label || ''}`} />
          </label>
          <label>
            <span>حداقل تاخیر (۱۸ تا ۳۰۰ ث)</span>
            <input type="number" min={18} max={300} value={Math.max(18, minDelaySec)} onChange={(e) => setMinDelaySec(Number(e.target.value))} />
          </label>
          <label>
            <span>حداکثر تاخیر (۱۸ تا ۳۶۰ ث)</span>
            <input type="number" min={18} max={360} value={Math.max(18, maxDelaySec)} onChange={(e) => setMaxDelaySec(Number(e.target.value))} />
          </label>
          <label>
            <span>استراحت هر N پیام (تا ۵۰)</span>
            <input type="number" min={3} max={50} value={Math.min(50, batchSize)} onChange={(e) => setBatchSize(Number(e.target.value))} />
          </label>
          <label>
            <span>مدت استراحت (۳۰ تا ۹۰۰ ث)</span>
            <input type="number" min={30} max={900} value={Math.max(30, batchPauseSec)} onChange={(e) => setBatchPauseSec(Number(e.target.value))} />
          </label>
          <label>
            <span>سقف روزانه (تا ۸۰)</span>
            <input type="number" min={1} max={80} value={Math.min(80, dailyLimit)} onChange={(e) => setDailyLimit(Number(e.target.value))} />
          </label>
        </div>

        <label className="backoff-toggle" style={{ marginTop: '12px', marginBottom: '12px' }}>
          <input
            type="checkbox"
            checked={firstMessageApproved}
            onChange={(e) => setFirstMessageApproved(e.target.checked)}
          />
          <span>پیش‌نمایش اولین پیام را بررسی و تأیید می‌کنم؛ همچنین می‌دانم شماره‌های ثبت‌شده در لیست سیاه / لغو اشتراک به‌صورت خودکار حذف می‌شوند.</span>
        </label>

        <div className="outreach-launch-actions">
          <div className="safety-note">
            <Shield size={16} />
            <span>بدون ارسال انبوه کورکورانه: تأیید انسانی پیام اول + لیست سیاه دائمی + سقف روزانه ({currentPlatform?.label})</span>
          </div>
          <div className="page-actions">
            <button type="button" className="ghost-button" disabled={busy || !selectedRecipients.length} onClick={() => void createAndStart(false)}>
              ذخیره پیش‌نویس
            </button>
            <button type="button" className="primary-button" disabled={busy || !selectedRecipients.length || !firstMessageApproved} onClick={() => void createAndStart(true)}>
              {busy ? <LoaderCircle size={17} className="spin" /> : <Send size={17} />}
              شروع پیام‌رسانی ایمن ({selectedRecipients.length.toLocaleString('fa-IR')} نفر)
            </button>
          </div>
        </div>
      </section>

      {/* Opt-out / Blacklist Manager */}
      <section className="panel outreach-box" aria-label="لیست سیاه و لغو اشتراک">
        <div className="outreach-sec-head">
          <strong><Ban size={17} /> لیست سیاه / لغو اشتراک ({blacklist.length.toLocaleString('fa-IR')} شماره)</strong>
          <small>هر شماره‌ای که در این لیست باشد در هیچ کمپین یا API‌ای پیام دریافت نمی‌کند.</small>
        </div>
        <div className="outreach-filter-row" style={{ marginTop: '10px' }}>
          <input
            type="text"
            dir="ltr"
            value={blacklistPhone}
            onChange={(e) => setBlacklistPhone(e.target.value)}
            placeholder="09123456789"
          />
          <input
            type="text"
            value={blacklistReason}
            onChange={(e) => setBlacklistReason(e.target.value)}
            placeholder="دلیل (مثلاً درخواست لغو اشتراک)"
          />
          <button type="button" className="ghost-button" onClick={() => void addBlacklistEntry()} disabled={!blacklistPhone.trim()}>
            <Plus size={15} /> افزودن به لیست سیاه
          </button>
        </div>
        {blacklist.length > 0 && (
          <div className="recipient-mini-list" style={{ marginTop: '10px' }}>
            {blacklist.slice(0, 20).map((b) => (
              <span key={b.phone} className="recipient-pill">
                <b dir="ltr">{b.phone}</b>
                <small>{b.reason || 'لغو اشتراک'}</small>
                <button type="button" className="text-button" onClick={() => void removeBlacklistEntry(b.phone)} title="حذف از لیست سیاه">
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Active Queue & History */}
      <div className="outreach-monitor-grid">
        <section className="panel outreach-campaigns-list">
          <strong>کمپین‌های پیام‌رسانی ایمن</strong>
          {campaigns.length ? (
            <div className="campaign-mini-items">
              {campaigns.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`campaign-mini-btn ${activeCamp?.id === c.id ? 'active' : ''}`}
                  onClick={() => {
                    const seq = ++switchSeqRef.current;
                    void api<CampaignDetail>(`/api/outreach/campaigns/${c.id}`)
                      .then((detail) => { if (seq === switchSeqRef.current) setActiveCampaign(detail); })
                      .catch((err) => onToast('error', err instanceof Error ? err.message : 'دریافت جزئیات کمپین ممکن نشد.'));
                  }}
                >
                  <div>
                    <b>{c.name}</b>
                    <small>{platforms.find((p) => p.id === c.platform)?.label || c.platform} · {c.sentCount.toLocaleString('fa-IR')}/{c.totalCount.toLocaleString('fa-IR')}</small>
                  </div>
                  <em className={`status-pill ${c.status === 'running' ? 'running' : c.status === 'completed' ? 'completed' : c.status === 'paused' ? 'paused' : ''}`}>
                    {campaignStatusLabel[c.status]}
                  </em>
                </button>
              ))}
            </div>
          ) : (
            <p className="outreach-muted-hint">هنوز کمپینی ساخته نشده است.</p>
          )}
        </section>

        <section className="panel outreach-queue-console">
          {activeCamp ? (
            <>
              <div className="outreach-console-head">
                <div>
                  <h3>{activeCamp.name}</h3>
                  <p>{activeCamp.lastMessage || campaignStatusLabel[activeCamp.status]}</p>
                </div>
                <div className="page-actions">
                  {activeCampaign.items.some((i) => i.status === 'pending' && !i.approvedByHuman) && (
                    <button type="button" className="ghost-button" disabled={busy} onClick={() => void approveActiveCampaign()}>
                      <CheckCircle2 size={15} /> تأیید انسانی پیام‌های صف
                    </button>
                  )}
                  {activeCamp.status === 'running' ? (
                    <button type="button" className="ghost-button" disabled={busy} onClick={() => void controlCampaign('pause')}>
                      <Pause size={15} /> مکث
                    </button>
                  ) : (activeCamp.status === 'draft' || activeCamp.status === 'paused') && (
                    <button type="button" className="primary-button" disabled={busy} onClick={() => void controlCampaign('start')}>
                      <Play size={15} /> {activeCamp.status === 'paused' ? 'ادامه ارسال' : 'شروع صف'}
                    </button>
                  )}
                  {activeCamp.failedCount > 0 && activeCamp.status !== 'running' && (
                    <button type="button" className="ghost-button" disabled={busy} onClick={() => void controlCampaign('retry-failed')}>
                      <RefreshCw size={15} /> تلاش مجدد خطاها
                    </button>
                  )}
                  {(activeCamp.status === 'running' || activeCamp.status === 'paused') && (
                    <button type="button" className="ghost-button danger-button" disabled={busy} onClick={() => void controlCampaign('cancel')}>
                      <Square size={15} /> لغو صف
                    </button>
                  )}
                </div>
              </div>

              <div className="outreach-progress-strip">
                <div className="outreach-stats-pills">
                  <span className="ok"><CheckCircle2 size={14} /> ارسال‌شده: {activeCamp.sentCount.toLocaleString('fa-IR')}</span>
                  <span className="warn"><AlertTriangle size={14} /> ناموجود/ردشده: {activeCamp.skippedCount.toLocaleString('fa-IR')}</span>
                  <span className="err"><Trash2 size={14} /> خطا: {activeCamp.failedCount.toLocaleString('fa-IR')}</span>
                  <span><Clock size={14} /> کل: {activeCamp.totalCount.toLocaleString('fa-IR')} ({activeProgress.toLocaleString('fa-IR')}٪)</span>
                </div>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${activeProgress}%` }} />
                </div>
              </div>

              <div className="table-scroll outreach-items-table">
                <table>
                  <thead>
                    <tr>
                      <th>مخاطب</th>
                      <th>شماره</th>
                      <th>پیش‌نمایش متن</th>
                      <th>وضعیت</th>
                      <th>اقدام</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeCampaign.items.map((item) => (
                      <tr key={item.id}>
                        <td><b>{item.title || '—'}</b><small>{item.city}</small></td>
                        <td dir="ltr">{item.phone}</td>
                        <td className="rendered-preview-cell" title={item.renderedText}>{item.renderedText}</td>
                        <td>
                          <span className={`outreach-item-badge ${item.status}`}>
                            {itemStatusLabel[item.status]}
                          </span>
                          {item.errorMessage && <small className="item-err-note">{item.errorMessage}</small>}
                        </td>
                        <td>
                          {(item.status === 'pending' || item.status === 'failed') && (
                            <button type="button" className="text-button" onClick={() => void skipItem(item.id)} title="رد کردن این شماره">
                              <SkipForward size={14} /> رد کردن
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="outreach-empty-console">
              <MessageCircle size={34} />
              <h3>کنسول صف پیام‌رسانی ایمن</h3>
              <p>یک کمپین بسازید تا پیشرفت ارسال، تأیید انسانی پیام‌ها و همگام‌سازی خودکار با CRM را اینجا ببینید.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
