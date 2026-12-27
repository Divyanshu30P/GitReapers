import { describe, expect, it } from 'vitest';
import {
  CURATED_OPPORTUNITY_PORTALS,
  filterOpportunitiesByGenres,
  parseNoticeFeedText,
  sanitizePortalUrl,
} from '../opportunities/opportunitiesCatalog';

describe('Genre-Based Opportunities & Notices Catalog', () => {
  it('filters official portals and college/job feeds cleanly by selected genres', () => {
    const studentAndGovt = filterOpportunitiesByGenres(['student', 'govt-job']);
    expect(studentAndGovt.some((p) => p.portalName === 'sarkariresult.com')).toBe(true);
    expect(studentAndGovt.some((p) => p.portalName === 'scholarships.gov.in')).toBe(true);
    expect(studentAndGovt.some((p) => p.genre === 'private-job')).toBe(false);

    const privateOnly = filterOpportunitiesByGenres(['private-job']);
    expect(privateOnly.every((p) => p.genre === 'private-job')).toBe(true);
    expect(privateOnly.some((p) => p.portalName === 'internshala.com')).toBe(true);
    expect(CURATED_OPPORTUNITY_PORTALS.length).toBeGreaterThanOrEqual(10);
  });

  it('sanitizes custom portal URLs and parses RSS/Atom/JSON feeds while blocking javascript URLs', () => {
    expect(sanitizePortalUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizePortalUrl('data:text/html,<script>1</script>')).toBeNull();
    expect(sanitizePortalUrl('notices.college.edu.in/exam')).toBe('https://notices.college.edu.in/exam');

    const rss = `
      <rss><channel>
        <item>
          <title><![CDATA[End Semester Examination Form 2026]]></title>
          <link>https://college.edu.in/notice/sem-2026</link>
          <pubDate>2026-12-20</pubDate>
        </item>
        <item>
          <title>Unsafe Link</title>
          <link>javascript:alert(1)</link>
        </item>
      </channel></rss>
    `;
    const parsedRss = parseNoticeFeedText(rss);
    expect(parsedRss).toHaveLength(1);
    expect(parsedRss[0]?.title).toBe('End Semester Examination Form 2026');
    expect(parsedRss[0]?.link).toBe('https://college.edu.in/notice/sem-2026');

    const jsonFeed = JSON.stringify({
      notices: [
        { title: 'SSC CGL Notification', url: 'https://ssc.gov.in/cgl', date: '2026-12-25' },
        { title: 'Bad Entry', url: 'javascript:void(0)' },
      ],
    });
    const parsedJson = parseNoticeFeedText(jsonFeed);
    expect(parsedJson).toHaveLength(1);
    expect(parsedJson[0]?.title).toBe('SSC CGL Notification');
  });
});
