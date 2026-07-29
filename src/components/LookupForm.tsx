import { useState } from 'react';
import type { Course, Edition } from '../data/types';
import { fetchSyllabus, SyllabusLookupError } from '../data/fetchSyllabus';
import { useLang } from '../i18n/lang';

interface Props {
  onCourse: (course: Course) => void;
  compact?: boolean;
}

const ERROR_KEY = {
  invalid: 'lookupInvalid',
  notFound: 'lookupNotFound',
  noSyllabus: 'lookupNoSyllabus',
  unavailable: 'lookupUnavailable',
} as const;

/** Shown when the requested edition wasn't registered and we loaded the other one. */
const FELL_BACK_KEY = { ja: 'lookupFellBackToJa', en: 'lookupFellBackToEn' } as const;

/** 年度 + 10桁の時間割番号 for a syllabus straight from the university portal. */
export function LookupForm({ onCourse, compact }: Props) {
  const { t, lang } = useLang();
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [code, setCode] = useState('');
  // Seeded from the UI language, then left alone — re-syncing would clobber a
  // deliberate pick when the user flips the interface language.
  const [edition, setEdition] = useState<Edition>(lang);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const course = await fetchSyllabus(year, code, edition);
      if (course.edition && course.edition !== edition) {
        setNotice(t(FELL_BACK_KEY[course.edition]));
      }
      onCourse(course);
      setCode('');
    } catch (err) {
      const reason = err instanceof SyllabusLookupError ? err.reason : 'unavailable';
      setError(t(ERROR_KEY[reason]));
    } finally {
      setBusy(false);
    }
  };

  const input =
    'rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';

  return (
    <form onSubmit={submit} className={compact ? '' : 'space-y-2'}>
      {!compact && (
        <h3 className="text-sm font-medium text-slate-700 dark:text-slate-200">{t('lookupTitle')}</h3>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-400">{t('lookupYear')}</span>
          <input
            value={year}
            onChange={(e) => setYear(e.target.value)}
            inputMode="numeric"
            maxLength={4}
            className={`${input} w-20`}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-400">{t('lookupCode')}</span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            maxLength={10}
            placeholder="1091011002"
            className={`${input} w-36 tabular-nums`}
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-400">{t('lookupEdition')}</span>
          <div className="flex overflow-hidden rounded-lg border border-slate-300 text-sm dark:border-slate-600">
            {(['ja', 'en'] as Edition[]).map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => setEdition(e)}
                aria-pressed={edition === e}
                className={`px-3 py-1.5 font-medium transition-colors ${
                  edition === e
                    ? 'bg-blue-600 text-white dark:bg-blue-500'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {e === 'en' ? 'EN' : 'JP'}
              </button>
            ))}
          </div>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50"
        >
          {busy ? t('parsing') : t('lookupSubmit')}
        </button>
      </div>
      {error && (
        <p className="mt-2 rounded-lg bg-red-50 px-2 py-1 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      )}
      {notice && (
        <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
          {notice}
        </p>
      )}
    </form>
  );
}
