# Personal job board

A private job board that updates itself every morning. You give Claude your CV. Claude finds the jobs that fit you, ranks them, and puts them on your own web page.

It never applies for jobs for you. You read each role and decide.

## What you get

- A web page with today's matching roles, best fit first.
- Filters for location, sector, hours and pay. Sorts by fit, newest, highest pay, location and company rating.
- A "High pay" label on roles that post pay over the line you choose.
- A tracker for the roles you save and apply to, kept in your own browser.
- A cover letter template that fills in the job title and employer for you.
- An optional helper that fills in your name, email and CV on application forms. You check the form and press submit yourself.
- An optional daily message on Telegram with the new roles.

The scan reads public job feeds: employers' own job pages (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Teamtailor and others), plus NHS Jobs and Teaching Vacancies when they fit your work.

## What you need

1. A Claude subscription with Claude Code. For example, the Code tab in the Claude desktop app.
2. A free GitHub account (github.com). GitHub stores your copy and runs the scan every day.
3. A free Vercel account (vercel.com). Vercel puts your board on the web.
4. Your CV as a PDF or Word file.

You make the two accounts yourself. Claude does the rest and tells you when it needs you to log in.

## Start here

1. Make your own copy. On GitHub, press "Use this template", then "Create a new repository". Choose "Private". If you only have the link, skip this step: Claude makes a private copy for you in step 3.
2. Open the copy in Claude Code. In the desktop app, open the Code tab and choose the folder, or paste the repository link and ask Claude to clone it.
3. Type: **Set up my job board**
4. Add your CV when Claude asks for it.
5. Answer Claude's questions about the work you want. Claude shows you the first results before anything goes online.

Setup takes about an hour. After that the board updates every morning on its own.

## Privacy

- Your CV stays on your computer. It is never uploaded to GitHub.
- Your name, email, phone number and CV for the form helper stay in your browser only.
- Your copy on GitHub is private. It holds your job preferences and the scan results.
- The board's web address is hard to guess and search engines are told not to list it. It has no password on the free Vercel plan, so do not share the address. The page holds job adverts and your board title only.

## Rules the code keeps

- It never submits an application, never clicks "Submit" and never sends a message to an employer.
- It reads only public job feeds that allow this use, and it waits between requests.

More detail for the curious: [docs/how-it-works.md](docs/how-it-works.md).
