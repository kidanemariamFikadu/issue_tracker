/**
 * Built-in guides. They live in code, not the database, so they ship with
 * every build and no admin screen can remove them.
 */

export type GuideBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'steps'; items: string[] }
  | { type: 'bullets'; items: string[] }
  | { type: 'code'; language?: string; code: string }
  | { type: 'note'; tone: 'note' | 'warning'; text: string }
  /** Shows the address of this tracker, taken from the browser. */
  | { type: 'origin' };

export interface Guide {
  slug: string;
  title: string;
  summary: string;
  blocks: GuideBlock[];
}

const h = (text: string): GuideBlock => ({ type: 'heading', text });
const p = (text: string): GuideBlock => ({ type: 'paragraph', text });
const steps = (...items: string[]): GuideBlock => ({ type: 'steps', items });
const bullets = (...items: string[]): GuideBlock => ({ type: 'bullets', items });
const code = (language: string, body: string): GuideBlock => ({
  type: 'code',
  language,
  code: body,
});
const note = (text: string): GuideBlock => ({ type: 'note', tone: 'note', text });
const warning = (text: string): GuideBlock => ({ type: 'note', tone: 'warning', text });

const usingTracker: Guide = {
  slug: 'using-the-issue-tracker',
  title: 'Using the Issue Tracker',
  summary: 'Sign in, report a problem, follow it to a fix, and find your way around.',
  blocks: [
    p('This guide is for everyone who uses the tracker: people who report problems, the developers who fix them, and the administrators who look after the system.'),

    h('Roles'),
    p('What you can do depends on your role.'),
    bullets(
      'Reporter: file issues, see your own issues, comment, follow issues, reopen your own resolved issues, and read the manuals.',
      'Developer: everything a reporter can do, plus see all issues and triage them (set the category, application, priority and status), close duplicates, filter by assigned person and triage several issues at once.',
      'Administrator: everything a developer can do, plus assign issues, export the list to CSV, delete and restore issues, see Reports, and manage Settings (users, applications, categories, manuals and languages).',
    ),
    note('Deleting an issue is a soft delete: an administrator can restore it, and its number is never used again.'),

    h('Signing in and your profile'),
    p('New people join through an invite link sent by an administrator. Developers and administrators must use two-factor sign-in, which asks for a code from an authenticator app each time you sign in. Reporters may turn it on if they want to.'),
    p('Open the menu under your avatar at the top right to reach these:'),
    bullets(
      'My profile and security: your name, email, password, photo and two-factor sign-in.',
      'My issues: the issues you reported.',
      'Sign out.',
    ),

    h('Finding your way around'),
    bullets(
      'The left menu holds Dashboard, Issues, Reports (administrators only), Settings (administrators only) and Manuals.',
      'On a small screen, use the menu button to open the left menu.',
      'The New issue button is always in the top-right bar, next to the notification bell.',
    ),

    h('Reporting an issue'),
    steps(
      'Choose New issue in the top bar.',
      'Pick the Application the problem is in.',
      'Write a short Title.',
      'Under "What happened?", describe the problem in your own words.',
      'Under "Steps to reproduce", list what you did before it went wrong.',
      'Under "Expected and actual result", say what you expected and what you got instead.',
      'Optionally choose a Category.',
      'Attach screenshots, videos or files if they help, then submit.',
    ),
    p('Every issue gets a number such as IR-00042. Numbers are never reused.'),
    h('Attachments'),
    p('You can attach up to 10 files to an issue.'),
    bullets(
      'Images (PNG, JPG, WebP, GIF): up to 10 MB each.',
      'Videos (MP4, WebM, MOV): up to 50 MB each.',
      'PDF: up to 10 MB each.',
      'Text logs (.txt, .log): up to 10 MB each.',
    ),
    note('The system checks what a file really is, not what its name says. A file renamed to look like something else is refused.'),

    h('What happens to an issue'),
    p('An issue moves through these statuses: Open, then In Progress, then Resolved.'),
    bullets(
      'Developers and administrators can Close an Open or In Progress issue, for example a duplicate.',
      'Developers can send an In Progress issue back to Open.',
      'A Resolved issue closes by itself after the reopen window has passed.',
      'If the fix did not work, the reporter can reopen their own resolved issue for a limited number of days after it was resolved.',
    ),

    h('Priority and triage'),
    p('Priority is High, Medium, Low or Not set. Triage means giving an issue an assignee and a priority. The target is to triage each issue within one working day. Weekends and Ethiopian public holidays do not count as working days.'),

    h('Comments and notifications'),
    bullets(
      'Comment on an issue to add detail or answer a question.',
      'Follow an issue to be notified when something changes on it.',
      'Notifications appear in the bell and on the Notifications page.',
    ),
    note('Issues filed from inside another app: staff comments on them are internal by default. The person who reported the issue only sees comments marked as visible to the reporter.'),

    h('The issue list'),
    p('Search, filters, sort order and page number are all kept in the web address. That means you can bookmark a view or share its link with a colleague and they will see the same list.'),
    bullets(
      'Use the "mine" shortcut to see only your issues.',
      'Administrators can export the list to CSV.',
      'Developers and administrators can select several issues and triage them together. Each issue is checked on its own, and the tracker tells you about any it skipped.',
    ),

    h('The dashboard'),
    p('Choose a period (Week, which is the default, Month or Year) and, if you like, one application. Both are kept in the web address.'),
    bullets(
      'Totals by status and the most recent issues.',
      'A trend chart.',
      'A breakdown by priority, source and application.',
      'A triage panel and an in-app reports panel.',
      'Your queue: the issues waiting for you.',
    ),
    p('You only ever see figures for issues you are allowed to see, so a reporter’s dashboard counts that reporter’s issues.'),

    h('Reports'),
    p('Administrators have three kinds of report: general, per-user and triage.'),

    h('Settings (administrators)'),
    bullets(
      'Users: invite people, and activate or deactivate accounts.',
      'Applications: the apps people can report issues against, including registering the embedded reporting module.',
      'Categories: the list of issue categories.',
      'User manuals: links to extra manuals, shown under More manuals.',
      'Languages: translate the reporting widget or add a language.',
    ),
    p('Editing a translation clears its "reviewed" flag. Only the "Mark as reviewed" button sets it again. A language that has not been reviewed is not shown to real users in production.'),

    h('Checklist'),
    bullets(
      'Two-factor sign-in is on (required for developers and administrators).',
      'New issues name the application and include steps to reproduce and the expected and actual result.',
      'Attachments are within the size limits.',
      'You follow the issues you care about.',
      'Developers triage new issues within one working day.',
    ),
  ],
};

const widgetGuide: Guide = {
  slug: 'adding-the-reporting-widget',
  title: 'Adding the reporting widget to your app',
  summary: 'Register your app, sign an identity token on your backend, and embed the module in a web page or mobile app.',
  blocks: [
    p('This guide is for a backend and web or mobile developer who wants their app’s users to report issues without a tracker account. The embeddable reporting widget is called the module.'),
    { type: 'origin' },
    note('Examples use the placeholder host tracker.example.com. Replace it with this tracker’s address.'),

    h('How it works'),
    steps(
      'An administrator registers your app and gives you a public key and a secret.',
      'Your backend signs a short-lived identity token for the user who is signed in.',
      'Your page or app loads the module and hands it the token.',
      'The user files and follows issues. They only ever see their own.',
    ),

    h('1. Register your app'),
    p('An administrator opens Settings, then Applications, then Embedded reporting module, and registers the app. Registration gives you:'),
    bullets(
      'A public key that starts with pk_.',
      'A secret that starts with sk_.',
    ),
    p('The administrator also lists the allowed origins (the sites that may embed the module) and, optionally, a webhook URL.'),
    warning('The secret is shown once, at registration and again at rotation. Copy it somewhere safe straight away. Keep it on your backend only, never in a web page or a mobile app binary. When the secret is rotated, the previous one keeps working for 24 hours.'),

    h('2. Sign an identity token on your backend'),
    p('When a user is signed in to your app, your backend signs a short-lived HS256 JWT for them.'),
    code(
      'js',
      `jwt.sign(
  { name: user.name, email: user.email },  // at least one of email/phone
  APP_SECRET,                              // sk_… from registration
  { algorithm: 'HS256', subject: user.id, audience: APP_PUBLIC_KEY, expiresIn: 900 },
);`,
    ),
    p('The token must follow these rules:'),
    bullets(
      'The audience is your app’s public key.',
      'It carries a user id (the subject).',
      'It carries a name, and an email or a phone number.',
      'It may not live more than an hour past the time it was issued.',
    ),

    h('3. Embed in a web page'),
    p('Load the module in an iframe and hand over the token with postMessage once the page says it is ready.'),
    code(
      'html',
      `<iframe id="report" src="https://tracker.example.com/api/embed/module?key=pk_…"></iframe>
<script>
  window.addEventListener('message', (event) => {
    if (event.origin !== 'https://tracker.example.com') return;
    if (event.data?.type !== 'issue-tracker:ready') return;
    event.source.postMessage(
      { type: 'issue-tracker:identity', token: tokenFromYourBackend },
      'https://tracker.example.com',
    );
  });
</script>`,
    ),
    warning('Never put the token in the URL.'),
    p('The tracker only allows framing from your app’s allowed origins. A site that is not on the list cannot frame the module, and a browser request from an origin that is not on the list is refused.'),

    h('4. Embed in a mobile app'),
    p('Load the same URL in a WebView, then pass the token through the JavaScript bridge by calling:'),
    code('js', `window.issueTrackerSetIdentity('<token>')`),
    p('If you would rather build your own screens, call the /embed endpoints directly. Send the same two headers on every request: x-app-key with your public key, and authorization with Bearer and the identity token.'),
    bullets(
      'GET and POST /embed/issues',
      'GET /embed/issues/:number',
      'POST /embed/issues/:number/comments',
      'POST /embed/issues/:number/reopen',
      'GET /embed/attachments/:id',
      'GET /embed/unread',
    ),

    h('What reporters can see'),
    bullets(
      'A reporter only ever sees their own issues through the module. Anything else comes back as "not found".',
      'Staff comments are internal by default and are not shown unless they are marked visible to the reporter.',
    ),

    h('Languages'),
    p('The module is planned in English, Amharic, Afaan Oromo, Tigrinya, Somali and Sidamo. It picks a language from ?lang=<code> in the address first, then from the browser’s language, and falls back to English.'),
    p('A language only appears for real users once a native speaker has reviewed it. A reviewer can preview a draft by adding &lang=<code>&preview=1 to the module address, ideally on a phone. Amharic and Tigrinya show Ethiopian dates once both the text and the month names have been reviewed.'),

    h('Webhooks'),
    p('If you gave a webhook URL, the tracker sends a JSON POST when a reported issue gets a reply the reporter can see, or is resolved, closed or reopened.'),
    code(
      'json',
      `{ "event": "issue.resolved", "issueNumber": "IR-00042", "status": "resolved", "externalUserId": "lersha-user-88412", "application": "Lersha Agent App", "occurredAt": "2026-11-16T06:12:00.000Z" }`,
    ),
    p('Verify every request. The signature is an HMAC-SHA256 over the timestamp, a dot, and the raw body, using your app secret. It arrives in the headers x-issue-tracker-timestamp and x-issue-tracker-signature.'),
    code(
      'js',
      `const expected = crypto.createHmac('sha256', APP_SECRET)
  .update(\`\${req.header('x-issue-tracker-timestamp')}.\${rawBody}\`).digest('hex');
// compare with x-issue-tracker-signature using timingSafeEqual,
// and reject a timestamp far from your own clock`,
    ),
    p('Reply with a 2xx status once you have stored the event. Anything else is retried with growing gaps for 24 hours, then abandoned. An administrator can see every attempt.'),

    h('Troubleshooting'),
    bullets(
      'The frame is blank: your site’s origin is probably not on the app’s allowed origins list. Ask an administrator to add it.',
      'You get a 401: check the token’s audience (it must be your public key), that it has not expired, and that it carries a user id, a name, and an email or phone number.',
      'A language does not show in production: it has not been reviewed yet. Only reviewed languages are shown to real users.',
    ),

    h('Checklist'),
    bullets(
      'The app is registered and the secret is stored on your backend only.',
      'Your site is on the allowed origins list.',
      'Your backend signs tokens with the audience set to the public key and a short expiry.',
      'The token goes over postMessage or the bridge, never in the URL.',
      'If you use webhooks, you verify the signature and reject old timestamps.',
      'You have replaced tracker.example.com with this tracker’s address.',
    ),
  ],
};

export const GUIDES: Guide[] = [usingTracker, widgetGuide];

export function findGuide(slug: string | undefined): Guide | undefined {
  return GUIDES.find((guide) => guide.slug === slug);
}

/** Anchor id for a heading, unique within a guide. */
export function headingIds(blocks: GuideBlock[]): { id: string; text: string }[] {
  const seen = new Map<string, number>();
  const out: { id: string; text: string }[] = [];
  for (const block of blocks) {
    if (block.type !== 'heading') continue;
    const base =
      block.text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'section';
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ id: n ? `${base}-${n}` : base, text: block.text });
  }
  return out;
}
