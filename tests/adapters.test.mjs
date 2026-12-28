import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTeachingVacancy, parseNhsXml, nhsSalary, PUBLIC_UK } from '../scraper/adapters/public-uk.mjs';
import { parseFeed } from '../scraper/adapters/rss.mjs';
import { AGGREGATORS } from '../scraper/adapters/aggregators.mjs';
import { validateShape } from '../scraper/verify-companies.mjs';
import { exampleProfile } from './helpers.mjs';

test('Teaching Vacancies: schema.org JobPosting to a raw row', () => {
  const j = parseTeachingVacancy({
    title: 'Class Teacher (KS2)', url: 'https://teaching-vacancies.service.gov.uk/jobs/class-teacher-ks2',
    datePosted: '2026-12-10T09:00:00Z', validThrough: '2027-01-10T12:00:00Z', employmentType: ['FULL_TIME'],
    description: '<p>Join our <b>friendly</b> school.</p>',
    hiringOrganization: { name: 'Example Primary School', identifier: '100000' },
    jobLocation: { address: { addressLocality: 'Leeds', addressRegion: 'West Yorkshire', postalCode: 'LS1 1AA', addressCountry: 'GB' } },
    baseSalary: { value: { value: 'Main pay range 1 to Upper pay range 3, £32,916 to £51,048', unitText: 'YEAR' } },
  });
  assert.equal(j.company, 'Example Primary School');
  assert.equal(j.location, 'Leeds, West Yorkshire, LS1 1AA, United Kingdom');
  assert.equal(j.externalId, 'class-teacher-ks2');
  assert.equal(j.companySector, 'Education');
  assert.equal(j.description, 'Join our friendly school.');
  assert.match(j.salary, /£51,048 a year$/);
  assert.equal(j.closesAt, '2027-01-10T12:00:00.000Z');
});

test('NHS Jobs: XML search results to raw rows', () => {
  const xml = `<nhsJobsSearchResults><totalPages>3</totalPages><vacancyDetails><id>abc</id><reference>C9123-25-0001</reference>
    <title>Medical Secretary</title><employer>Example Hospitals NHS Trust</employer><type>Permanent</type>
    <description><![CDATA[<p>Typing clinic letters</p>]]></description><url>https://www.jobs.nhs.uk/candidate/jobadvert/C9123-25-0001</url>
    <postDate>2026-12-15T10:00:00.1234567</postDate><closeDate>2027-01-05T23:59:00</closeDate>
    <salary>£25760.00 to £27476.00</salary><locations><location>Leeds, LS9 7TF</location></locations></vacancyDetails></nhsJobsSearchResults>`;
  const { jobs, totalPages } = parseNhsXml(xml);
  assert.equal(totalPages, 3);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].externalId, 'C9123-25-0001');
  assert.equal(jobs[0].location, 'Leeds, LS9 7TF, United Kingdom');
  assert.equal(jobs[0].salary, '£25,760 to £27,476 a year');
  assert.equal(jobs[0].description, 'Typing clinic letters.');
  assert.equal(jobs[0].companySector, 'Healthcare');
});

test('NHS salary text', () => {
  assert.equal(nhsSalary('£12.45 an hour'), '£12.45 an hour');
  assert.equal(nhsSalary('£12.37 to £13.11'), '£12.37 to £13.11 an hour');
  assert.equal(nhsSalary('£31049.00'), '£31,049 a year');
  assert.equal(nhsSalary('Depending on experience'), 'Depending on experience');
});

test('RSS and Atom feeds', () => {
  const rss = parseFeed(`<rss><channel><item><title>Admin Officer</title><link>https://example.gov.uk/jobs/123</link>
    <description>&lt;p&gt;Council admin role&lt;/p&gt;</description><pubDate>Mon, 14 Dec 2026 09:00:00 GMT</pubDate></item>
    <item><title>No link</title></item></channel></rss>`, { defaultLocation: 'Exampleton' });
  assert.equal(rss.length, 1);
  assert.equal(rss[0].location, 'Exampleton');
  assert.equal(rss[0].externalId, '123');
  assert.equal(rss[0].description, 'Council admin role.');
  const atom = parseFeed('<feed><entry><title>Library Assistant</title><link href="https://example.ac.uk/v/9"/><updated>2026-12-12T00:00:00Z</updated></entry></feed>');
  assert.equal(atom[0].url, 'https://example.ac.uk/v/9');
  assert.equal(atom[0].postedAt, '2026-12-12T00:00:00.000Z');
});

test('switched-off and keyless sources return null and make no request', async () => {
  const profile = exampleProfile();
  for (const p of PUBLIC_UK) assert.equal(await p.run({ titleMatch: () => true, profile, terms: [], places: [] }), null, p.name);
  for (const name of ['Adzuna', 'Reed']) {
    const a = AGGREGATORS.find((x) => x.name === name);
    assert.equal(await a.run({ titleMatch: () => true, env: {}, profile, terms: ['admin'], places: ['Leeds'] }), null, name);
  }
});

test('companies.json entries are checked for shape', () => {
  assert.deepEqual(validateShape({ name: 'A', ats: 'greenhouse', slug: 'a' }), []);
  assert.deepEqual(validateShape({ name: 'B', ats: 'rss', url: 'https://example.org/jobs.rss' }), []);
  assert.ok(validateShape({ name: 'C', ats: 'rss', url: 'http://example.org/jobs.rss' }).length);
  assert.ok(validateShape({ name: 'D', ats: 'workday', slug: 'd' }).length);
  assert.ok(validateShape({ name: 'E', ats: 'myspace', slug: 'e' }).length);
  assert.ok(validateShape({ name: 'F', ats: 'teamtailor', slug: 'f', host: 'localhost' }).length);
});
