export type OpportunityGenre = 'student' | 'govt-job' | 'private-job';

export interface GenreMeta {
  id: OpportunityGenre;
  label: string;
  shortLabel: string;
  description: string;
}

export const OPPORTUNITY_GENRES: GenreMeta[] = [
  {
    id: 'student',
    label: 'Student & Campus',
    shortLabel: 'Student',
    description: 'College notice boards, university exam forms, scholarships (NSP), CUET/GATE & APAAR ID.',
  },
  {
    id: 'govt-job',
    label: 'Govt Jobs & Exams',
    shortLabel: 'Govt Job',
    description: 'SarkariResult, SSC, UPSC, Railways (RRB), Banking (IBPS/SBI), State PSC & NCS portals.',
  },
  {
    id: 'private-job',
    label: 'Private Jobs & Internships',
    shortLabel: 'Private Job',
    description: 'Tech & core internships, off-campus drives, hiring challenges & corporate career portals.',
  },
];

export interface OpportunityPortalItem {
  id: string;
  genre: OpportunityGenre;
  title: string;
  portalName: string;
  sourceKind: 'Official Portal' | 'Exam Aggregator' | 'Hiring Platform' | 'College Notice';
  url: string;
  feedUrl?: string;
  summary: string;
  updateCadence: string;
  requiredDocs: string[];
  isCustom?: boolean;
}

export interface LiveFeedNoticeItem {
  title: string;
  link: string;
  publishedAt?: string;
}

export const DEFAULT_SELECTED_GENRES: OpportunityGenre[] = ['student', 'govt-job'];

export const CURATED_OPPORTUNITY_PORTALS: OpportunityPortalItem[] = [
  // STUDENT
  {
    id: 'nsp-scholarships',
    genre: 'student',
    title: 'National Scholarship Portal (NSP) — Central & State Schemes',
    portalName: 'scholarships.gov.in',
    sourceKind: 'Official Portal',
    url: 'https://scholarships.gov.in/',
    summary: 'Fresh and renewal scholarship notices, merit-cum-means schemes, and institutional verification.',
    updateCadence: 'Annual cycles (typically Jul–Nov) · Check active scheme deadlines on portal',
    requiredDocs: ['Passport Photo', 'ID Card / Aadhaar', 'Previous Marksheet', 'Fee Receipt'],
  },
  {
    id: 'nta-exams',
    genre: 'student',
    title: 'NTA Active Exams (CUET, JEE, NEET, UGC-NET, CMAT)',
    portalName: 'nta.ac.in',
    sourceKind: 'Official Portal',
    url: 'https://www.nta.ac.in/',
    summary: 'Official public notices, information bulletins, admit cards, and application form windows.',
    updateCadence: 'Rolling exam windows · Latest notices posted on NTA Notice Board',
    requiredDocs: ['Passport Photo (JPG)', 'Signature (JPG)', 'Class X / XII Certificate'],
  },
  {
    id: 'gate-iit',
    genre: 'student',
    title: 'GATE / PG Engineering Admission & Fellowship Forms',
    portalName: 'gate2026.iitg.ac.in / gate.iit',
    sourceKind: 'Official Portal',
    url: 'https://gate2025.iitr.ac.in/',
    summary: 'Postgraduate engineering entrance registration, scorecard downloads, and PSU eligibility notices.',
    updateCadence: 'Annual registration window (Aug–Oct) · Exam Feb',
    requiredDocs: ['Passport Photo', 'Signature', 'Degree / Bonafide PDF', 'ID Proof'],
  },
  {
    id: 'apaar-abc',
    genre: 'student',
    title: 'ABC / APAAR Academic Bank of Credits & University Verification',
    portalName: 'abc.gov.in',
    sourceKind: 'Official Portal',
    url: 'https://www.abc.gov.in/',
    summary: 'Academic credit ID portal required by universities and scholarship registration forms.',
    updateCadence: 'Open year-round for student registration',
    requiredDocs: ['Student ID', 'Personal & University Details'],
  },

  // GOVT JOB
  {
    id: 'sarkari-result',
    genre: 'govt-job',
    title: 'SarkariResult — Upcoming Govt Forms, Admit Cards & Results',
    portalName: 'sarkariresult.com',
    sourceKind: 'Exam Aggregator',
    url: 'https://www.sarkariresult.com/',
    summary: 'Centralized tracker for latest central/state govt vacancies, SSC/RRB/Police/Bank forms, and last dates.',
    updateCadence: 'Updated daily on portal · Open directly & autofill with FormSaathi Extension',
    requiredDocs: ['Passport Photo (JPG)', 'Signature (JPG/PNG)', 'ID Proof', 'Educational Marksheets'],
  },
  {
    id: 'ssc-gov',
    genre: 'govt-job',
    title: 'Staff Selection Commission (SSC) — CGL, CHSL, MTS, GD Notices',
    portalName: 'ssc.gov.in',
    sourceKind: 'Official Portal',
    url: 'https://ssc.gov.in/',
    summary: 'Official One-Time Registration (OTR), examination notices, calendars, and direct apply links.',
    updateCadence: 'Published per SSC annual exam calendar',
    requiredDocs: ['Passport Photo', 'Signature Scan', 'OTR Profile & Class X/XII/Degree'],
  },
  {
    id: 'upsc-online',
    genre: 'govt-job',
    title: 'UPSC — Civil Services, CDS, NDA, IES Active Notifications',
    portalName: 'upsconline.nic.in / upsc.gov.in',
    sourceKind: 'Official Portal',
    url: 'https://upsconline.nic.in/',
    summary: 'Union Public Service Commission official OTR and DAF application portals.',
    updateCadence: 'Published per UPSC annual schedule',
    requiredDocs: ['Photo + Signature (Strict pixel/KB JPG)', 'Photo ID PDF', 'Degree Certificate'],
  },
  {
    id: 'ibps-banking',
    genre: 'govt-job',
    title: 'IBPS Banking Recruitment (PO, Clerk, SO, RRB)',
    portalName: 'ibps.in',
    sourceKind: 'Official Portal',
    url: 'https://www.ibps.in/',
    summary: 'Public sector bank common recruitment notifications, application forms, and call letters.',
    updateCadence: 'Annual recruitment calendar (Jun–Nov)',
    requiredDocs: ['Photo (20-50 KB JPG)', 'Signature (10-20 KB JPG)', 'Thumb & Handwritten Declaration'],
  },
  {
    id: 'ncs-govt',
    genre: 'govt-job',
    title: 'National Career Service (NCS) — Govt & PSU Job Alerts',
    portalName: 'ncs.gov.in',
    sourceKind: 'Official Portal',
    url: 'https://www.ncs.gov.in/',
    summary: 'Ministry of Labour & Employment official job & apprenticeship portal across India.',
    updateCadence: 'Updated continuously on official portal',
    requiredDocs: ['Resume PDF', 'ID Proof', 'Education & Skill Details'],
  },

  // PRIVATE JOB
  {
    id: 'internshala',
    genre: 'private-job',
    title: 'Internshala — Student Internships & Fresher Private Jobs',
    portalName: 'internshala.com',
    sourceKind: 'Hiring Platform',
    url: 'https://internshala.com/internships/',
    summary: 'Verified engineering, software, design, and management internships & entry-level private roles.',
    updateCadence: 'Daily postings · Apply fast using Resume PDF & Portfolio links',
    requiredDocs: ['Resume PDF', 'GitHub / LinkedIn / Portfolio URL'],
  },
  {
    id: 'unstop-hiring',
    genre: 'private-job',
    title: 'Unstop — Off-Campus Hiring Challenges, Hackathons & Drives',
    portalName: 'unstop.com',
    sourceKind: 'Hiring Platform',
    url: 'https://unstop.com/jobs',
    summary: 'Company hiring challenges, summer internships, and campus placement competitions.',
    updateCadence: 'Weekly & seasonal hiring drives',
    requiredDocs: ['Resume PDF', 'College Roll / Registration No', 'CGPA'],
  },
  {
    id: 'linkedin-jobs',
    genre: 'private-job',
    title: 'LinkedIn Jobs — Private Sector & Startup Openings',
    portalName: 'linkedin.com/jobs',
    sourceKind: 'Hiring Platform',
    url: 'https://www.linkedin.com/jobs/',
    summary: 'Direct corporate career applications & startup job forms across software and core industries.',
    updateCadence: 'Real-time listings on platform',
    requiredDocs: ['Resume PDF / DOCX', 'LinkedIn & GitHub URLs'],
  },
  {
    id: 'naukri-fresher',
    genre: 'private-job',
    title: 'Naukri Campus — Graduate & Off-Campus Job Applications',
    portalName: 'naukri.com',
    sourceKind: 'Hiring Platform',
    url: 'https://www.naukri.com/campus/',
    summary: 'Private sector fresher openings, IT services off-campus drives, and corporate portals.',
    updateCadence: 'Updated daily on platform',
    requiredDocs: ['Resume PDF', 'Degree CGPA & Class X/XII %'],
  },
];

const PREFS_STORAGE_KEY = 'formsaathi_opportunity_prefs_v1';

export interface OpportunityPreferences {
  genres: OpportunityGenre[];
  customSources: OpportunityPortalItem[];
}

export function sanitizePortalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function loadOpportunityPreferences(): OpportunityPreferences {
  try {
    if (typeof localStorage === 'undefined') {
      return { genres: DEFAULT_SELECTED_GENRES, customSources: [] };
    }
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { genres: DEFAULT_SELECTED_GENRES, customSources: [] };
    const parsed = JSON.parse(raw) as Partial<OpportunityPreferences>;
    const validGenres = Array.isArray(parsed.genres)
      ? parsed.genres.filter((g): g is OpportunityGenre => g === 'student' || g === 'govt-job' || g === 'private-job')
      : DEFAULT_SELECTED_GENRES;
    const validCustom = Array.isArray(parsed.customSources)
      ? parsed.customSources.filter(
          (item): item is OpportunityPortalItem =>
            Boolean(item && typeof item.id === 'string' && typeof item.title === 'string' && sanitizePortalUrl(item.url)),
        )
      : [];
    return {
      genres: validGenres.length > 0 ? validGenres : DEFAULT_SELECTED_GENRES,
      customSources: validCustom,
    };
  } catch {
    return { genres: DEFAULT_SELECTED_GENRES, customSources: [] };
  }
}

export function saveOpportunityPreferences(prefs: OpportunityPreferences): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function filterOpportunitiesByGenres(
  selectedGenres: OpportunityGenre[],
  customSources: OpportunityPortalItem[] = [],
): OpportunityPortalItem[] {
  const genreSet = new Set(selectedGenres);
  const combined = [...customSources, ...CURATED_OPPORTUNITY_PORTALS];
  if (genreSet.size === 0) return [];
  return combined.filter((item) => genreSet.has(item.genre));
}

function stripXmlTags(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Safely parses RSS 2.0, Atom XML, or JSON notice feeds into plain sanitized notices.
 * Rejects non-http(s) links to block javascript:/data: injection.
 */
export function parseNoticeFeedText(rawText: string, fallbackBaseUrl?: string): LiveFeedNoticeItem[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  // 1. JSON feed support ({ items: [...] } or [...])
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const json = JSON.parse(trimmed) as unknown;
      const arr = Array.isArray(json)
        ? json
        : Array.isArray((json as { items?: unknown[] }).items)
          ? (json as { items: unknown[] }).items
          : Array.isArray((json as { notices?: unknown[] }).notices)
            ? (json as { notices: unknown[] }).notices
            : [];
      const out: LiveFeedNoticeItem[] = [];
      for (const entry of arr.slice(0, 12)) {
        if (!entry || typeof entry !== 'object') continue;
        const rec = entry as Record<string, unknown>;
        const title = typeof rec.title === 'string' ? stripXmlTags(rec.title) : '';
        const rawUrl =
          typeof rec.url === 'string'
            ? rec.url
            : typeof rec.link === 'string'
              ? rec.link
              : fallbackBaseUrl ?? '';
        const safeUrl = sanitizePortalUrl(rawUrl);
        if (title && safeUrl) {
          out.push({
            title,
            link: safeUrl,
            publishedAt:
              typeof rec.date === 'string'
                ? rec.date
                : typeof rec.pubDate === 'string'
                  ? rec.pubDate
                  : typeof rec.publishedAt === 'string'
                    ? rec.publishedAt
                    : undefined,
          });
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  // 2. RSS <item> / Atom <entry> XML parsing without executing HTML/scripts
  const items: LiveFeedNoticeItem[] = [];
  const blockMatches = [...trimmed.matchAll(/<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi)];
  for (const m of blockMatches.slice(0, 12)) {
    const block = m[1] ?? '';
    const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block);
    const linkTextMatch = /<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block);
    const linkHrefMatch = /<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
    const dateMatch = /<(?:pubDate|published|updated)\b[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated)>/i.exec(block);

    const title = titleMatch?.[1] ? stripXmlTags(titleMatch[1]) : '';
    const rawLink = linkHrefMatch?.[1] ?? (linkTextMatch?.[1] ? stripXmlTags(linkTextMatch[1]) : fallbackBaseUrl ?? '');
    const safeLink = sanitizePortalUrl(rawLink);
    if (title && safeLink) {
      items.push({
        title,
        link: safeLink,
        publishedAt: dateMatch?.[1] ? stripXmlTags(dateMatch[1]) : undefined,
      });
    }
  }
  return items;
}

/**
 * Fetches a user-requested public notice feed with credentials omitted (never sends profile data).
 */
export async function fetchPublicNoticeFeed(feedUrl: string, portalUrl: string): Promise<LiveFeedNoticeItem[]> {
  const safeFeed = sanitizePortalUrl(feedUrl);
  if (!safeFeed) {
    throw new Error('Invalid feed URL. Use https:// or http://.');
  }
  const response = await fetch(safeFeed, {
    method: 'GET',
    credentials: 'omit',
    mode: 'cors',
  });
  if (!response.ok) {
    throw new Error(`Portal returned HTTP ${response.status}`);
  }
  const body = await response.text();
  return parseNoticeFeedText(body, portalUrl);
}
