import { getJson, postJson } from '../lib/http.mjs';
import { toIso, formatSalary } from '../lib/text.mjs';

// Some boards disable the public posting API; their jobs are only on the GraphQL board (set "api": "graphql").
const GQL = 'https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobBoardWithTeams';
const GQL_QUERY = 'query ApiJobBoardWithTeams($organizationHostedJobsPageName: String!) { jobBoard: jobBoardWithTeams(organizationHostedJobsPageName: $organizationHostedJobsPageName) { jobPostings { id title locationName workplaceType secondaryLocations { locationName } } } }';

async function fetchAshbyGraphql(c, titleMatch) {
  const data = await postJson(GQL, { operationName: 'ApiJobBoardWithTeams', variables: { organizationHostedJobsPageName: c.slug }, query: GQL_QUERY });
  const posts = data?.data?.jobBoard?.jobPostings || [];
  return posts.filter((j) => titleMatch(j.title)).map((j) => {
    const url = `https://jobs.ashbyhq.com/${encodeURIComponent(c.slug)}/${j.id}`;
    return {
      externalId: `${c.slug}:${j.id}`,
      title: j.title,
      location: [j.locationName, ...(j.secondaryLocations || []).map((s) => s.locationName)].filter(Boolean).join('; '),
      remote: null,
      workplace: j.workplaceType,
      description: '',
      url,
      applyUrl: `${url}/application`,
      postedAt: null,
      salary: null,
    };
  });
}

export async function fetchAshby(c0, { titleMatch }) {
  // Slugs may arrive pre-encoded ("Hyperliquid%20Labs"); normalise so they are encoded exactly once.
  const c = { ...c0, slug: decodeURIComponent(c0.slug) };
  if (c.api === 'graphql') return fetchAshbyGraphql(c, titleMatch);
  const data = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(c.slug)}?includeCompensation=true`);
  return (data.jobs || []).filter((j) => j.isListed !== false && titleMatch(j.title)).map((j) => {
    // Yearly salary components carry the numbers behind the summary string ("$383K - $425K").
    const sal = (j.compensation?.summaryComponents || []).filter((c) => c.compensationType === 'Salary' && /year/i.test(c.interval || '') && Number(c.maxValue) > 0 && c.currencyCode);
    const top = sal.reduce((a, b) => (!a || Number(b.maxValue) > Number(a.maxValue) ? b : a), null);
    const locs = [j.location, ...(j.secondaryLocations || []).map((s) => s.location), j.address?.postalAddress?.addressCountry].filter(Boolean);
    return {
      externalId: `${c.slug}:${j.id}`,
      title: j.title,
      location: [...new Set(locs)].join('; '),
      remote: j.isRemote === true ? true : null,
      workplace: j.workplaceType,
      employmentType: j.employmentType || '',
      description: j.descriptionPlain || '',
      url: j.jobUrl,
      applyUrl: j.applyUrl || `${j.jobUrl}/application`,
      postedAt: toIso(j.publishedAt),
      salary: formatSalary({ text: j.compensation?.scrapeableCompensationSalarySummary || j.compensation?.compensationTierSummary }),
      ...(top ? { payMin: Number(top.minValue) || Number(top.maxValue), payMax: Number(top.maxValue), payCurrency: top.currencyCode } : {}),
    };
  });
}
