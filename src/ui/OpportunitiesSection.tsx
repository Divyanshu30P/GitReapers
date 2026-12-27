import { Bell, ExternalLink, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  OPPORTUNITY_GENRES,
  fetchPublicNoticeFeed,
  filterOpportunitiesByGenres,
  sanitizePortalUrl,
  type LiveFeedNoticeItem,
  type OpportunityGenre,
  type OpportunityPortalItem,
} from '../opportunities/opportunitiesCatalog';

interface OpportunitiesSectionProps {
  selectedGenres: OpportunityGenre[];
  customSources: OpportunityPortalItem[];
  onToggleGenre: (genre: OpportunityGenre) => void;
  onAddCustomSource: (source: OpportunityPortalItem) => void;
  onRemoveCustomSource: (id: string) => void;
}

const GENRE_BADGE_STYLES: Record<OpportunityGenre, string> = {
  student: 'bg-[#C0D6DF]/70 text-[#23333A]',
  'govt-job': 'bg-[#E8DAB2] text-[#23333A]',
  'private-job': 'bg-[#DD6E42]/15 text-[#9C3F1B]',
};

export function OpportunitiesSection({
  selectedGenres,
  customSources,
  onToggleGenre,
  onAddCustomSource,
  onRemoveCustomSource,
}: OpportunitiesSectionProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [customTitle, setCustomTitle] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customFeedUrl, setCustomFeedUrl] = useState('');
  const [customGenre, setCustomGenre] = useState<OpportunityGenre>(selectedGenres[0] ?? 'student');
  const [formError, setFormError] = useState<string | null>(null);

  const [feedState, setFeedState] = useState<
    Record<string, { loading: boolean; items?: LiveFeedNoticeItem[]; error?: string }>
  >({});

  const visiblePortals = filterOpportunitiesByGenres(selectedGenres, customSources);

  const handleAddSource = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const title = customTitle.trim();
    if (!title) {
      setFormError('Enter a portal or college notice board name.');
      return;
    }
    const safeUrl = sanitizePortalUrl(customUrl);
    if (!safeUrl) {
      setFormError('Enter a valid portal URL (e.g. https://college.edu.in/notices).');
      return;
    }
    let safeFeed: string | undefined;
    if (customFeedUrl.trim()) {
      const parsedFeed = sanitizePortalUrl(customFeedUrl);
      if (!parsedFeed) {
        setFormError('Optional RSS/JSON feed URL must start with https:// or http://.');
        return;
      }
      safeFeed = parsedFeed;
    }

    const hostname = new URL(safeUrl).hostname;
    onAddCustomSource({
      id: `custom-portal-${Date.now()}`,
      genre: customGenre,
      title,
      portalName: hostname,
      sourceKind: customGenre === 'student' ? 'College Notice' : 'Official Portal',
      url: safeUrl,
      feedUrl: safeFeed,
      summary: safeFeed
        ? 'Custom portal added by you with optional live RSS/JSON notice feed.'
        : 'Custom notice/form portal bookmarked by you — open directly & fill with FormSaathi Extension.',
      updateCadence: safeFeed ? 'Click "Check Live Feed" anytime to fetch latest notices' : 'Bookmark · Open portal for latest notices',
      requiredDocs: ['Profile Details', 'Required Attachments'],
      isCustom: true,
    });

    setCustomTitle('');
    setCustomUrl('');
    setCustomFeedUrl('');
    setShowAddForm(false);
  };

  const handleCheckLiveFeed = async (item: OpportunityPortalItem) => {
    const feedTarget = item.feedUrl;
    if (!feedTarget) return;
    setFeedState((prev) => ({ ...prev, [item.id]: { loading: true } }));
    try {
      const notices = await fetchPublicNoticeFeed(feedTarget, item.url);
      setFeedState((prev) => ({
        ...prev,
        [item.id]: {
          loading: false,
          items: notices,
          error: notices.length === 0 ? 'Feed returned 0 parseable notice entries.' : undefined,
        },
      }));
    } catch {
      setFeedState((prev) => ({
        ...prev,
        [item.id]: {
          loading: false,
          error:
            'Direct browser read was blocked by portal CORS policy (zero personal data sent). Use "Open Portal" below to check notices directly.',
        },
      }));
    }
  };

  return (
    <section aria-label="Genres of Interest and Upcoming Notices Hub" className="space-y-5">
      {/* Genre Selector Header */}
      <div className="rounded-lg border border-[#4F6D7A] bg-[#4F6D7A] p-5 text-white shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <Bell className="h-4 w-4 text-[#E8DAB2]" aria-hidden="true" />
              Upcoming Notices &amp; Exam / Job Portals
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#EAEAEA]">
              Choose your genres of interest below (Student, Govt Job, Private Job). FormSaathi filters matching exam portals, college notice boards, and upcoming form calendars — open any portal directly and autofill with the FormSaathi Chrome Extension.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#E8DAB2] px-3 py-1.5 text-xs font-semibold text-[#23333A] hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5 text-[#DD6E42]" />
            {showAddForm ? 'Close' : 'Add College / Custom Portal'}
          </button>
        </div>

        {/* Genre Pills */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {OPPORTUNITY_GENRES.map((g) => {
            const active = selectedGenres.includes(g.id);
            return (
              <button
                key={g.id}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleGenre(g.id)}
                className={`flex flex-col items-start rounded-md border p-3 text-left transition-colors ${
                  active
                    ? 'border-[#E8DAB2] bg-white text-[#23333A] shadow-xs'
                    : 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-xs font-bold">{g.label}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      active ? 'bg-[#DD6E42] text-white' : 'bg-white/20 text-[#EAEAEA]'
                    }`}
                  >
                    {active ? 'Selected' : 'Select'}
                  </span>
                </div>
                <span className={`mt-1 text-[11px] leading-snug ${active ? 'text-[#4F6D7A]' : 'text-[#EAEAEA]/90'}`}>
                  {g.description}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Add College / Custom Portal Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddSource}
          className="space-y-3 rounded-lg border-2 border-[#DD6E42]/60 bg-[#FFFDF8] p-4 shadow-xs"
        >
          <h3 className="text-sm font-bold text-[#23333A]">Add Your College Notice Site or Custom Form Portal</h3>
          <p className="text-xs text-[#4F6D7A]">
            Saved strictly in your browser&apos;s local preferences (zero personal vault data is ever sent to any external portal).
          </p>
          {formError && (
            <div role="alert" className="rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-1.5 text-xs text-[#991B1B]">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="custom-portal-title" className="block text-xs font-semibold text-[#23333A]">
                Portal / Notice Board Name *
              </label>
              <input
                id="custom-portal-title"
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="e.g. AKTU / My College Notice Board"
                className="mt-1 w-full rounded-md border border-[#C0D6DF] bg-white px-3 py-1.5 text-xs text-[#23333A]"
              />
            </div>
            <div>
              <label htmlFor="custom-portal-genre" className="block text-xs font-semibold text-[#23333A]">
                Genre *
              </label>
              <select
                id="custom-portal-genre"
                value={customGenre}
                onChange={(e) => setCustomGenre(e.target.value as OpportunityGenre)}
                className="mt-1 w-full rounded-md border border-[#C0D6DF] bg-white px-3 py-1.5 text-xs text-[#23333A]"
              >
                {OPPORTUNITY_GENRES.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="custom-portal-url" className="block text-xs font-semibold text-[#23333A]">
                Notice Page URL *
              </label>
              <input
                id="custom-portal-url"
                type="text"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="https://yourcollege.edu.in/notices"
                className="mt-1 w-full rounded-md border border-[#C0D6DF] bg-white px-3 py-1.5 text-xs text-[#23333A]"
              />
            </div>
            <div>
              <label htmlFor="custom-portal-feed" className="block text-xs font-semibold text-[#23333A]">
                Optional RSS / Atom / JSON Notice Feed URL
              </label>
              <input
                id="custom-portal-feed"
                type="text"
                value={customFeedUrl}
                onChange={(e) => setCustomFeedUrl(e.target.value)}
                placeholder="https://yourcollege.edu.in/notices/feed.xml"
                className="mt-1 w-full rounded-md border border-[#C0D6DF] bg-white px-3 py-1.5 text-xs text-[#23333A]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-md border border-[#C0D6DF] px-3 py-1.5 text-xs font-medium text-[#4F6D7A]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#DD6E42] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#C95C31]"
            >
              Save Portal
            </button>
          </div>
        </form>
      )}

      {/* Privacy Notice */}
      <div className="rounded-md border border-[#E8DAB2] bg-[#E8DAB2]/55 px-3.5 py-2 text-xs text-[#23333A]">
        <strong>Zero-leak feed design:</strong> No background requests run automatically, and your Profile data is never sent to external portals. Click <strong>Open Portal ↗</strong> to inspect notices, then use the FormSaathi Extension on that page to autofill.
      </div>

      {/* Portal & Notice Cards */}
      {selectedGenres.length === 0 ? (
        <div className="rounded-lg border border-[#C0D6DF] bg-white p-8 text-center text-sm text-[#4F6D7A]">
          Select one or more genres above (<strong>Student</strong>, <strong>Govt Job</strong>, or <strong>Private Job</strong>) to view relevant portals and notice boards.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {visiblePortals.map((item) => {
            const feed = feedState[item.id];
            const genreMeta = OPPORTUNITY_GENRES.find((g) => g.id === item.genre);
            return (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-lg border border-[#C0D6DF] bg-white p-4 shadow-xs transition-colors hover:border-[#4F6D7A]/60"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${GENRE_BADGE_STYLES[item.genre]}`}>
                        {genreMeta?.shortLabel ?? item.genre}
                      </span>
                      <span className="rounded bg-[#EAEAEA] px-2 py-0.5 font-mono text-[10px] font-medium text-[#4F6D7A]">
                        {item.sourceKind}
                      </span>
                    </div>
                    {item.isCustom && (
                      <button
                        type="button"
                        aria-label={`Remove ${item.title}`}
                        onClick={() => onRemoveCustomSource(item.id)}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[#991B1B] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-3 w-3" /> Remove
                      </button>
                    )}
                  </div>

                  <h3 className="mt-2 text-sm font-bold text-[#23333A]">{item.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#4F6D7A]">{item.summary}</p>

                  <div className="mt-2.5 text-[11px] text-[#23333A]">
                    <span className="font-semibold text-[#4F6D7A]">Updates:</span> {item.updateCadence}
                  </div>

                  <div className="mt-2 flex flex-wrap gap-1">
                    {item.requiredDocs.map((doc) => (
                      <span
                        key={doc}
                        className="rounded border border-[#C0D6DF]/80 bg-[#EAEAEA]/45 px-1.5 py-0.5 text-[10px] font-medium text-[#23333A]"
                      >
                        {doc}
                      </span>
                    ))}
                  </div>

                  {feed?.error && (
                    <div className="mt-2.5 rounded border border-[#FCD34D] bg-[#FFFBEB] p-2 text-[11px] text-[#92400E]">
                      {feed.error}
                    </div>
                  )}

                  {feed?.items && feed.items.length > 0 && (
                    <div className="mt-2.5 space-y-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] p-2.5 text-[11px]">
                      <div className="font-bold text-[#065F46]">Latest Fetched Notices ({feed.items.length}):</div>
                      <ul className="space-y-1">
                        {feed.items.slice(0, 5).map((n, idx) => (
                          <li key={`${n.link}-${idx}`}>
                            <a
                              href={n.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-[#23333A] underline hover:text-[#DD6E42]"
                            >
                              {n.title}
                            </a>
                            {n.publishedAt ? <span className="ml-1 text-[#4F6D7A]">({n.publishedAt})</span> : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#C0D6DF]/55 pt-3">
                  <span className="font-mono text-[11px] text-[#4F6D7A]">{item.portalName}</span>
                  <div className="flex flex-wrap gap-2">
                    {item.feedUrl && (
                      <button
                        type="button"
                        disabled={feed?.loading}
                        onClick={() => void handleCheckLiveFeed(item)}
                        className="inline-flex items-center gap-1 rounded border border-[#C0D6DF] px-2.5 py-1 text-xs font-semibold text-[#23333A] hover:bg-[#EAEAEA]/60 disabled:opacity-60"
                      >
                        <RefreshCw className={`h-3 w-3 ${feed?.loading ? 'animate-spin' : ''}`} />
                        {feed?.loading ? 'Fetching…' : 'Check Live Feed'}
                      </button>
                    )}
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-[#DD6E42] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C95C31]"
                    >
                      Open Portal
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
