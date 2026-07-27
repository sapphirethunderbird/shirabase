import type { ReactNode } from 'react';
import { useLang } from '../i18n/lang';
import type { Lang } from '../i18n/strings';

export type View = 'dashboard' | 'skills' | 'simulate';

interface Props {
  view: View;
  onView: (view: View) => void;
  semesters: string[];
  semester: string;
  onSemester: (value: string) => void;
  courseCount: number;
  creditCount: number;
  onUpload: () => void;
  children: ReactNode;
}

const RAIL_BUTTON =
  'w-full rounded-xl border px-2 py-2 text-center text-xs font-medium transition-colors';

function RailButton({
  active,
  onClick,
  children,
  title,
}: {
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`${RAIL_BUTTON} ${
        active
          ? 'border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-500'
          : 'border-slate-300 text-slate-600 hover:border-blue-400 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300 dark:hover:border-blue-500'
      }`}
    >
      {children}
    </button>
  );
}

/** A bottom-tab-bar button on mobile: stacked, thumb-sized, full-height. */
function TabButton({
  active,
  onClick,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`flex min-h-[3.5rem] flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium transition-colors ${
        active
          ? 'text-blue-600 dark:text-blue-400'
          : 'text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400'
      }`}
    >
      {children}
    </button>
  );
}

/** The wireframe's left rail: profile, 時期, EN/JP, upload, simulate. */
export function AppShell({
  view,
  onView,
  semesters,
  semester,
  onSemester,
  courseCount,
  creditCount,
  onUpload,
  children,
}: Props) {
  const { t, lang, setLang } = useLang();

  const termSelect = (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] font-medium text-slate-400">{t('term')}</span>
      <select
        value={semester}
        onChange={(e) => onSemester(e.target.value)}
        className="w-full rounded-xl border border-slate-300 px-1.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
      >
        <option value="all">{t('allTerms')}</option>
        {semesters.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );

  const langToggle = (
    <div className="flex overflow-hidden rounded-xl border border-slate-300 text-xs dark:border-slate-700">
      {(['en', 'ja'] as Lang[]).map((l) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          className={`flex-1 px-3 py-1.5 font-medium transition-colors ${
            lang === l
              ? 'bg-blue-600 text-white dark:bg-blue-500'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          {l === 'en' ? 'EN' : 'JP'}
        </button>
      ))}
    </div>
  );

  return (
    <div className="min-h-full bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Mobile top header — term + language, plus the course/credit count. */}
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-slate-50/90 px-3 py-2 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90 lg:hidden">
        <div className="flex items-baseline gap-1 text-xs text-slate-500 dark:text-slate-400">
          <span className="text-base font-bold text-slate-800 dark:text-slate-100">{courseCount}</span>
          <span>{t('courses')}</span>
          <span className="text-slate-300 dark:text-slate-600">·</span>
          <span className="font-medium text-slate-700 dark:text-slate-200">{creditCount}</span>
          <span>{t('credits')}</span>
        </div>
        <div className="ml-auto flex items-end gap-2">
          {termSelect}
          {langToggle}
        </div>
      </header>

      <div className="mx-auto max-w-[1400px] p-3 pb-24 lg:flex lg:gap-4 lg:p-4 lg:pb-4">
        <nav
          aria-label={t('appName')}
          className="sticky top-4 hidden h-fit w-28 shrink-0 flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:flex"
        >
          <div className="flex flex-col items-center gap-1 pb-1">
            <div
              className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-slate-300 text-sm font-semibold text-slate-500 dark:border-slate-600 dark:text-slate-300"
              title={t('profile')}
            >
              {courseCount}
            </div>
            <div className="text-center text-[10px] leading-tight text-slate-400">
              {courseCount} {t('courses')}
              <br />
              {creditCount} {t('credits')}
            </div>
          </div>

          {termSelect}
          {langToggle}

          <div className="flex flex-col gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <RailButton active={view === 'dashboard'} onClick={() => onView('dashboard')}>
              {t('dashboard')}
            </RailButton>
            <RailButton active={view === 'skills'} onClick={() => onView('skills')}>
              {t('topSkills')}
            </RailButton>
            <RailButton onClick={onUpload}>{t('upload')}</RailButton>
            <RailButton active={view === 'simulate'} onClick={() => onView('simulate')}>
              {t('simulate')}
            </RailButton>
          </div>
        </nav>

        <main className="min-w-0 flex-1 space-y-5">{children}</main>
      </div>

      <footer className="mx-auto hidden max-w-[1400px] px-4 pb-8 text-center text-xs text-slate-400 lg:block">
        {lang === 'ja'
          ? 'ブラウザ内で解析しています。PDFはアップロードされません。'
          : 'Parsed locally in your browser · nothing is uploaded.'}
      </footer>

      {/* Mobile bottom tab bar — the four primary actions. */}
      <nav
        aria-label={t('appName')}
        className="fixed inset-x-0 bottom-0 z-40 flex border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 lg:hidden"
      >
        <TabButton active={view === 'dashboard'} onClick={() => onView('dashboard')}>
          {t('dashboard')}
        </TabButton>
        <TabButton active={view === 'skills'} onClick={() => onView('skills')}>
          {t('topSkills')}
        </TabButton>
        <TabButton onClick={onUpload}>{t('upload')}</TabButton>
        <TabButton active={view === 'simulate'} onClick={() => onView('simulate')}>
          {t('simulate')}
        </TabButton>
      </nav>
    </div>
  );
}
