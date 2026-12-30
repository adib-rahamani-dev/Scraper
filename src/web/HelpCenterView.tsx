import { useMemo, useState } from 'react';
import { BookOpen, CircleHelp, Compass, MessageCircle, Search, ShieldCheck, Wrench } from 'lucide-react';

type HelpArticle = {
  id: string;
  category: string;
  title: string;
  body: string;
  steps?: string[];
};

const HELP_ARTICLES: HelpArticle[] = [
  {
    id: 'install-extension',
    category: 'شروع کار',
    title: 'نصب و اتصال افزونه Chrome در کمتر از ۳ دقیقه',
    body: 'برای جمع‌آوری اطلاعات از دیوار، شیپور، گوگل‌مپ، نشان، بلد و کتاب اول فقط یک‌بار افزونه را در مرورگر Chrome نصب می‌کنید.',
    steps: [
      'دکمه «سلامت سیستم» در نوار بالا را بزنید و مسیر پوشه افزونه را کپی کنید.',
      'در Chrome آدرس chrome://extensions را باز کرده و کلید Developer mode را روشن کنید.',
      'روی Load unpacked کلیک کرده و پوشه کپی‌شده را انتخاب کنید.',
      'به پنل برگردید و دکمه «تعمیر و جفت‌سازی خودکار افزونه» را بزنید تا چراغ سبز شود.',
    ],
  },
  {
    id: 'demo-mode',
    category: 'شروع کار',
    title: 'حالت دمو (داده‌های نمونه) چیست و آیا وارد خروجی می‌شود؟',
    body: 'در حالت دمو ۱۰ کسب‌وکار آزمایشی با پیش‌شماره غیرواقعی (090000010xx / 021000010xx) بارگذاری می‌شود تا محیط برنامه را بررسی کنید. این داده‌ها هرگز پیام واقعی دریافت نمی‌کنند و به‌صورت پیش‌فرض از خروجی Excel و CSV حذف می‌شوند.',
  },
  {
    id: 'rate-limits',
    category: 'ایمنی و ضدبلاک',
    title: 'چرا سرعت استخراج روی حداقل ۳۰ ثانیه و ۲۰ درخواست در ساعت قفل است؟',
    body: 'این سقف محافظتی باعث می‌شود حساب و IP شما در دیوار، شیپور و نقشه‌ها مسدود نشود و قوانین استفاده مسئولانه و robots.txt رعایت شود. همچنین قابلیت دورزدن کپچا وجود ندارد؛ در صورت دیدن کپچا، همان سایت متوقف می‌شود تا خودتان آن را حل کنید.',
  },
  {
    id: 'safe-outreach',
    category: 'پیام‌رسانی ایمن',
    title: 'استودیو پیام‌رسانی ایمن و لیست سیاه چطور کار می‌کند؟',
    body: 'برای ارسال اولین پیام به هر سرنخ، حتماً باید پیش‌نمایش پیام را بررسی و تیک تأیید انسانی را بزنید. سقف روزانه روی حداکثر ۸۰ پیام و حداقل فاصله روی ۱۸ ثانیه قفل است. هر شماره‌ای که در لیست سیاه / لغو اشتراک ثبت شود به‌طور دائمی از تمام صف‌ها و APIها حذف می‌گردد.',
  },
  {
    id: 'privacy-backup',
    category: 'حریم خصوصی و پشتیبان',
    title: 'اطلاعات من کجا ذخیره می‌شود و آیا به سرور خارجی می‌رود؟',
    body: 'تمامی سرنخ‌ها و یادداشت‌ها به‌صورت محلی در پایگاه داده SQLite روی همین رایانه ذخیره می‌شوند و ۱۰۰٪ متعلق به شما هستند. API محلی و همگام‌سازی ابری به‌صورت پیش‌فرض خاموش‌اند. از بخش «حریم خصوصی و اعتماد» می‌توانید سلامت پشتیبان زنده را با یک کلیک اثبات کنید.',
  },
  {
    id: 'extension-mismatch',
    category: 'رفع مشکل',
    title: 'خطای قدیمی‌بودن یا عدم اتصال افزونه را چطور رفع کنم؟',
    body: 'اگر پس از آپدیت برنامه پیام ناهماهنگی نسخه افزونه دیدید، در صفحه chrome://extensions روی دکمه Reload کنار Lead Radar Extension کلیک کنید، سپس در پنجره «سلامت سیستم» دکمه «تعمیر و جفت‌سازی خودکار افزونه» را بزنید.',
  },
  {
    id: 'trial-upgrade',
    category: 'لایسنس و خرید',
    title: 'محدودیت دوره آزمایشی (Trial) چیست؟',
    body: 'در لایسنس آزمایشی ۷ یا ۱۴ روزه تمام بخش‌های اصلی کشف سرنخ و CRM فعال هستند و می‌توانید تا ۲۵ ردیف خروجی نمونه دانلود کنید. برای خروجی نامحدود Excel/CSV و امکانات حرفه‌ای بدون از دست دادن داده‌ها ارتقا دهید.',
  },
];

export default function HelpCenterView({
  onOpenWizard,
  onOpenGuidedSetup,
  onNavigate,
}: {
  onOpenWizard: () => void;
  onOpenGuidedSetup: () => void;
  onNavigate: (view: 'trust' | 'outreach' | 'ratelimit') => void;
}) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return HELP_ARTICLES;
    return HELP_ARTICLES.filter(
      (a) =>
        a.title.toLowerCase().includes(q)
        || a.body.toLowerCase().includes(q)
        || a.category.toLowerCase().includes(q)
        || a.steps?.some((s) => s.toLowerCase().includes(q)),
    );
  }, [query]);

  return (
    <div className="help-center-view">
      <div className="page-head">
        <div>
          <p>آموزش سریع و رفع اشکال به زبان ساده</p>
          <h1>مرکز راهنما و آموزش رادار سرنخ</h1>
          <span>پاسخ تمام سوالات رایج نصب، کار با افزونه، ایمنی حساب، حریم خصوصی و لایسنس در یک صفحه.</span>
        </div>
        <div className="page-actions">
          <button type="button" className="ghost-button" onClick={onOpenGuidedSetup}>
            <Wrench size={16} /> سلامت و نصب افزونه
          </button>
          <button type="button" className="primary-button" onClick={onOpenWizard}>
            <Compass size={16} /> بازکردن ویزارد شروع سریع
          </button>
        </div>
      </div>

      <section className="panel" style={{ marginBottom: 14 }}>
        <div className="searchbox" style={{ maxWidth: 460 }}>
          <Search size={18} />
          <input
            aria-label="جست‌وجو در راهنما"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جست‌وجو: نصب افزونه، دمو، کپچا، لیست سیاه، پشتیبان…"
          />
        </div>
        <div className="page-actions" style={{ marginTop: 12, flexWrap: 'wrap' }}>
          <button type="button" className="ghost-button" onClick={() => onNavigate('trust')}>
            <ShieldCheck size={15} /> تست سلامت پشتیبان و حریم خصوصی
          </button>
          <button type="button" className="ghost-button" onClick={() => onNavigate('outreach')}>
            <MessageCircle size={15} /> استودیو پیام‌رسانی ایمن
          </button>
          <button type="button" className="ghost-button" onClick={() => onNavigate('ratelimit')}>
            <BookOpen size={15} /> مشاهده سقف‌های ایمن
          </button>
        </div>
      </section>

      {filtered.length ? (
        <div className="help-articles-grid">
          {filtered.map((article) => (
            <article key={article.id} className="panel help-article-card">
              <span className="status-pill completed">{article.category}</span>
              <h3><CircleHelp size={16} /> {article.title}</h3>
              <p>{article.body}</p>
              {article.steps && (
                <ol>
                  {article.steps.map((s) => <li key={s}>{s}</li>)}
                </ol>
              )}
            </article>
          ))}
        </div>
      ) : (
        <section className="panel" style={{ textAlign: 'center', padding: 32 }}>
          <CircleHelp size={28} style={{ opacity: 0.6 }} />
          <h3>موردی برای «{query}» پیدا نشد</h3>
          <p style={{ opacity: 0.8 }}>عبارت کوتاه‌تری جست‌وجو کنید یا ویزارد شروع سریع را باز کنید.</p>
          <button type="button" className="ghost-button" onClick={() => setQuery('')}>نمایش همه راهنماها</button>
        </section>
      )}
    </div>
  );
}
