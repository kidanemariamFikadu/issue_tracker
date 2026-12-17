/**
 * Built-in guides. They live in code, not the database, so they ship with
 * every build and no admin screen can remove them.
 *
 * Every factual claim here should be checkable in the repo. The sources are
 * noted next to the blocks they back (lifecycle.ts, permissions.ts, uploads.ts,
 * visibility.ts, notifications.ts, webhooks.ts, integrations.ts, modules/embed).
 */

export type GuideBlock =
  | { type: 'heading'; text: string }
  /** A smaller heading inside a section. It is not listed in the table of contents. */
  | { type: 'subheading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'steps'; items: string[] }
  | { type: 'bullets'; items: string[] }
  | { type: 'code'; language?: string; code: string }
  | { type: 'note'; tone: 'note' | 'warning'; text: string }
  /** Shows the address of this tracker, taken from the browser. */
  | { type: 'origin' }
  /** The "Start here" box. The reading time is worked out from the guide's word count. */
  | { type: 'startHere'; who: string; outcomes: string[] }
  /** A one-line summary that closes a section. */
  | { type: 'inShort'; text: string }
  /** The status diagram of the issue lifecycle. */
  | { type: 'statusFlow' }
  /** A table. A cell of '@yes' or '@no' draws a tick or a dash with a hidden word for screen readers. */
  | { type: 'table'; caption: string; headers: string[]; rows: string[][]; mono?: number[] }
  | { type: 'story'; items: { title: string; who: string; sees: string; notified: string }[] }
  | { type: 'compare'; items: { field: string; weak: string; strong: string; why: string }[] }
  | { type: 'glossary'; items: { term: string; def: string }[] }
  | { type: 'faq'; items: { q: string; a: string }[] }
  | { type: 'callout'; tone: 'note' | 'warning' | 'success'; title: string; items: string[] }
  /** Numbered steps, each with a "How to know it worked" check and optional code. */
  | {
      type: 'walkthrough';
      items: { title: string; text: string; check: string; code?: string; language?: string }[];
    }
  | {
      type: 'sequence';
      actors: { id: string; label: string; detail: string; secret?: boolean }[];
      messages: { from: string; to: string; text: string }[];
    };

export interface Guide {
  slug: string;
  title: string;
  summary: string;
  blocks: GuideBlock[];
}

const h = (text: string): GuideBlock => ({ type: 'heading', text });
const sub = (text: string): GuideBlock => ({ type: 'subheading', text });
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
const inShort = (text: string): GuideBlock => ({ type: 'inShort', text });
const table = (
  caption: string,
  headers: string[],
  rows: string[][],
  mono?: number[],
): GuideBlock => ({ type: 'table', caption, headers, rows, mono });

const YES = '@yes';
const NO = '@no';

const usingTracker: Guide = {
  slug: 'using-the-issue-tracker',
  title: 'Using the Issue Tracker',
  summary: 'Sign in, report a problem, follow it to a fix, and find your way around.',
  blocks: [
    {
      type: 'startHere',
      who: 'Anyone who uses the tracker: people who report problems, developers who fix them, and administrators who look after the system. You do not need any earlier experience.',
      outcomes: [
        'File a clear issue that a developer can act on the same day.',
        'Report an incident, and know what happens next and who can see it.',
        'Understand what each status means and who can change it.',
        'Know who hears about each change, and why you can or cannot see an issue.',
        'Find the settings that match your role.',
      ],
    },

    h('What the tracker is for'),
    p('An issue is one problem report. The tracker keeps every report in one place, so nothing is lost in a chat or an email. Each issue has a number, an owner and a status, so everyone can see who is working on it and how far it has got.'),
    p('Think of it as a queue with memory. A reporter adds a problem. A developer picks it up. Everyone involved can see each step, and comes back to it later if it is still not fixed.'),
    inShort('The tracker turns a loose problem report into a numbered issue with a clear owner and status.'),

    h('Roles and who can do what'),
    p('Your role decides what you can do. There are three roles: Reporter (the default for most people), Developer and Administrator. Each role includes everything the one before it can do.'),
    table(
      'What each role can do',
      ['Action', 'Reporter', 'Developer', 'Administrator'],
      [
        ['File a new issue', YES, YES, YES],
        ['See your own issues', YES, YES, YES],
        ['Comment on an issue you can see', YES, YES, YES],
        ['Follow an issue', YES, YES, YES],
        ['Reopen your own resolved issue (within 14 days)', YES, YES, YES],
        ['Edit the wording and files of an issue you reported, while Open or In Progress', YES, YES, YES],
        ['Send a comment to the person who reported from inside an app', NO, YES, YES],
        ['Read the manuals', YES, YES, YES],
        ['See every issue', NO, YES, YES],
        ['Triage: set category, application, priority, status', NO, YES, YES],
        ['Close a duplicate', NO, YES, YES],
        ['Filter by assigned person', NO, YES, YES],
        ['Triage several issues at once', NO, YES, YES],
        ['Assign an issue to someone', NO, NO, YES],
        ['Export the list to CSV', NO, NO, YES],
        ['Delete and restore issues', NO, NO, YES],
        ['Report an incident', YES, YES, YES],
        ['See service incidents of your own applications', YES, YES, YES],
        ['See every service incident', NO, YES, YES],
        ['Acknowledge a service incident, or take its lead when it has none', NO, YES, YES],
        ['See every incident, assign leads and participants, close, delete and export', NO, NO, YES],
        ['See Reports', NO, NO, YES],
        ['Manage Settings (users, applications, categories, manuals, incident types, languages)', NO, NO, YES],
      ],
    ),
    note('The screen hides buttons you cannot use, but the server also checks your role on every action. A hidden button is a convenience, not the lock.'),
    inShort('Reporters report and follow. Developers triage and fix. Administrators assign, delete, report and configure.'),

    h('Signing in and your profile'),
    p('New people join through an invite link sent by an administrator. Developers and administrators must use two-factor sign-in: after your password, you confirm it is you a second way. Reporters may turn it on if they want to. There are two ways, and you can have both:'),
    bullets(
      'A passkey. Your phone or computer confirms it is you with your fingerprint, face or screen lock (or you touch a security key). Nothing to type. At sign-in, choose "Use passkey". To sign in on a computer with a passkey on your phone, choose your phone in the window that opens and follow the prompt on the phone.',
      'An authenticator app, such as Google Authenticator or Microsoft Authenticator, which shows a new 6-digit code every 30 seconds. When you set it up on the phone that has the app, tap "Open in my authenticator app" instead of scanning: you cannot scan your own screen. On a computer, scan the QR code with your phone, or copy the key and type it into the app.',
    ),
    p('When you turn two-factor on for the first time you get eight recovery codes. Keep them somewhere safe, away from your phone. If you lose your phone or passkey, each recovery code signs you in once. If a code is not accepted, check that the time on your phone is set automatically, then wait for the next code.'),
    p('If you have lost your phone and passkeys and your recovery codes too, you cannot sign in, and no screen in the tracker can let you back in. Tell an administrator, who asks the person running the server to reset your sign-in. You then get a new one-time link: it lets you choose a new password but does not sign you in. Sign in with the new password; developers and administrators then set up two-factor again before they can do anything else. Your old password, passkeys and codes stop working, you are signed out everywhere, and your API tokens are revoked. The administrators are told that your account was reset.'),
    p('Open the menu under your avatar at the top right to reach these:'),
    bullets(
      'My profile and security: your name, email, password, photo and two-factor sign-in. Under Two-factor authentication you can add, rename and remove passkeys, and set up or replace your authenticator app. Developers and administrators must always keep at least one passkey or the app.',
      'My issues: the issues you reported.',
      'Sign out.',
    ),
    p('Changing your email address or password, creating an API token, and adding or removing a passkey or the authenticator app, ask for your current password. If two-factor sign-in is on, they also ask you to confirm with your passkey, or to enter a current code from your authenticator app or one of your recovery codes. Each code works once.'),
    inShort('Use your invite link once, then sign in with your password, plus your passkey or a code if two-factor is on.'),

    h('Finding your way around'),
    bullets(
      'The left menu holds Dashboard, Issues, Incidents, Reports (administrators only), Settings (administrators only) and Manuals. Reports and Settings open into a sub-menu with one entry for each report or settings section.',
      'On a small screen, use the menu button to open the left menu.',
      'The New issue button is always in the top-right bar, next to the notification bell.',
    ),
    inShort('Everything starts from the left menu, and New issue is always one click away.'),

    h('Reporting an issue'),
    p('A good report saves a developer a round of questions. Fill in the form like this:'),
    steps(
      'Choose New issue in the top bar.',
      'Pick the Application the problem is in. An application is one of the apps or systems people report problems against.',
      'Write a short Title.',
      'Under "What happened?", describe the problem in your own words.',
      'Under "Steps to reproduce", list what you did before it went wrong.',
      'Under "Expected and actual result", say what you expected and what you got instead.',
      'Optionally choose a Category, which is a label such as the kind of problem.',
      'Attach screenshots, videos or files if they help, then submit.',
    ),
    p('Every issue gets a number such as IR-00042. Numbers are never reused, so a number always points at one issue.'),
    p('While your issue is Open or In Progress you can correct it: use "Edit this issue" on its page to change the application, title, description, steps, expected and actual result, or to add and remove files. Only the person who filed an issue can do this. Developers and administrators set the category, application, priority and status of other people\u2019s issues, but cannot rewrite them; they can add files in a comment. The history records every edit, and the assignee and followers are told.'),
    inShort('Pick the application, then say what happened, how to repeat it, and what you expected.'),

    h('What makes a good report'),
    p('The developer who reads your report was not there when it happened. Write so that they can repeat the problem without asking you anything. The examples below describe an imaginary shopping app and a problem with its order summary screen.'),
    {
      type: 'compare',
      items: [
        {
          field: 'Title',
          weak: 'App is broken',
          strong: 'Order summary shows the wrong total after removing an item',
          why: 'A title that names the screen and the symptom is easy to find and easy to tell apart from other issues.',
        },
        {
          field: 'What happened?',
          weak: 'The total is wrong.',
          strong: 'I had three items in my basket. I removed one, but the total on the order summary screen still showed the price of all three.',
          why: 'It says what you did, what you saw, and which screen it was on.',
        },
        {
          field: 'Steps to reproduce',
          weak: 'Just use the app and you will see it.',
          strong: '1. Add three items to the basket.\n2. Open the basket and tap Remove on the second item.\n3. Tap Continue to open the order summary.',
          why: 'Numbered steps let someone else repeat the problem exactly. If it does not happen every time, say how often.',
        },
        {
          field: 'Expected and actual result',
          weak: 'It should work.',
          strong: 'Expected: the total shows the price of two items.\nActual: the total still shows the price of three items.',
          why: 'The difference between what you expected and what you got is the bug, so state both.',
        },
      ],
    },
    inShort('Name the screen, number the steps, and state both the expected and the actual result.'),

    h('Attachments'),
    p('A screenshot or a short video often explains more than a paragraph. You can attach up to 10 files to an issue.'),
    bullets(
      'Images (PNG, JPG, WebP, GIF): up to 10 MB each.',
      'Videos (MP4, WebM, MOV): up to 50 MB each.',
      'PDF: up to 10 MB each.',
      'Text logs (.txt, .log): up to 10 MB each.',
    ),
    note('The system checks what a file really is, not what its name says. A file renamed to look like something else is refused.'),
    p('Every attachment has two actions. View opens the file right in the page: an image or video is shown, a PDF opens in a viewer, and a text log is shown as plain text (the first megabyte; download it for the rest). Use Previous and Next, or the left and right keys, to move through every file of the issue in order: first the issue’s own files, then the files on each comment. Download saves the file to your device.'),
    p('Before you send, each file you picked is listed with a preview: a picture for an image, the first frame for a video, the name and size for a PDF, and the first lines for a text log. Remove takes a file out of the list.'),
    inShort('Attach up to 10 files of the listed types, within the size limits, and use View or Download on any of them.'),

    h('How an issue moves between statuses'),
    p('Status says where an issue is in its life. There are four: Open (waiting), In Progress (someone is working on it), Resolved (a fix is in) and Closed (finished). The diagram shows the usual path. The table lists every move that is allowed and who may make it. Any move not in the table is refused.'),
    { type: 'statusFlow' },
    table(
      'Allowed status changes and who may make them',
      ['From', 'To', 'Who may do it'],
      [
        ['Open', 'In Progress', 'Developer or administrator'],
        ['In Progress', 'Resolved', 'Developer or administrator'],
        ['In Progress', 'Open', 'Developer or administrator (pick it back up)'],
        ['Open', 'Closed', 'Developer or administrator, with a reason (not a bug or other)'],
        ['In Progress', 'Closed', 'Developer or administrator'],
        ['Resolved', 'Closed', 'Automatic 14 days after resolution, or a developer or administrator'],
        ['Resolved', 'Open (reopen)', 'The reporter within 14 days of resolution, or a developer or administrator'],
      ],
    ),
    p('Closing an issue that is not Resolved always asks for a reason. A duplicate is closed differently: use "Close as duplicate" in the Triage panel and give the original issue number, so the two are linked. "Duplicate" is not offered as an ordinary close reason, on the board or in bulk triage.'),
    p('Why a window for reopening? A fix usually shows whether it works within a couple of weeks. After 14 days a Resolved issue closes by itself, and a reporter can no longer reopen it. If the problem comes back after that, ask a developer or administrator to reopen it, or file a new issue and mention the old number.'),
    inShort('Open, then In Progress, then Resolved, then Closed. Reporters can reopen a Resolved issue for 14 days.'),

    h('Follow one issue from start to finish'),
    p('This story uses invented people: Selam reports a problem, Dawit is a developer and Meron is an administrator. It shows who does what, and who is told.'),
    {
      type: 'story',
      items: [
        {
          title: 'Selam reports the problem',
          who: 'Selam, a reporter.',
          sees: 'She fills in the New issue form and submits it. The issue appears with a number such as IR-00042 and the status Open.',
          notified: 'Every administrator (Meron). Selam is not told about her own action.',
        },
        {
          title: 'Meron assigns it',
          who: 'Meron, an administrator. Only administrators can assign.',
          sees: 'She opens the issue and chooses Dawit as the assignee. An assignee is the person responsible for the issue, and has to be an active developer or administrator.',
          notified: 'Dawit (the new assignee), Selam (who created it) and anyone following it. Meron is not told.',
        },
        {
          title: 'Dawit starts work',
          who: 'Dawit, a developer.',
          sees: 'He sets a priority and moves the status to In Progress. This is triage: giving the issue an owner and a priority.',
          notified: 'Selam, and anyone following. Dawit is not told.',
        },
        {
          title: 'Dawit asks a question',
          who: 'Dawit.',
          sees: 'He adds a comment asking which phone Selam uses.',
          notified: 'Selam, the assignee, followers and earlier commenters, except the author of the comment. So Selam is told, Dawit is not.',
        },
        {
          title: 'Selam answers',
          who: 'Selam.',
          sees: 'She replies in the comment thread.',
          notified: 'Dawit (the assignee), followers and earlier commenters. Selam is not told.',
        },
        {
          title: 'Dawit resolves it',
          who: 'Dawit.',
          sees: 'He changes the status from In Progress to Resolved. The 14-day reopen window starts.',
          notified: 'Selam and anyone following.',
        },
        {
          title: 'Selam checks the fix',
          who: 'Selam.',
          sees: 'If it works, she does nothing, and the issue closes by itself 14 days after resolution. If it still fails, she reopens it from the issue page within those 14 days, and the status goes back to Open.',
          notified: 'If she reopens: the assignee, followers and every administrator, but not Selam.',
        },
      ],
    },
    inShort('Each step has one actor, and the tracker tells everyone with an interest except the person who acted.'),

    h('Priority and triage'),
    p('Priority is High, Medium, Low or Not set. Triage means giving an issue an assignee and a priority, so the right person sees it and the urgent ones come first. The target is to triage each issue within one working day. Monday to Saturday are working days; Sundays and Ethiopian public holidays are not.'),
    p('For example: an issue filed late on a Saturday is not late on Sunday. The clock starts again on the next working day.'),
    p('A first reply the reporter can read has a target too, set by the issue\'s current priority.'),
    table(
      'Target for the first reply to an issue',
      ['Priority', 'Target'],
      [
        ['High', 'Within 4 working hours'],
        ['Medium or Not set', 'Within 1 working day: by the end of the next working day after filing'],
        ['Low', 'Within 3 working days: by the end of the third working day after filing'],
      ],
    ),
    p('Working hours are Monday to Friday 08:30 to 17:30, not counting 12:30 to 13:30, and Saturday 08:30 to 12:30, East Africa Time, excluding public holidays.'),
    inShort('Triage means owner plus priority, within one working day.'),

    h('Comments, following and notifications'),
    bullets(
      'Comment on an issue to add detail or answer a question.',
      'Follow an issue to be notified when something changes on it. Use the Follow button on the issue page.',
      'Notifications appear in the bell and on the Notifications page.',
    ),
    table(
      'Who is notified about each kind of change',
      ['What happened', 'Who is told', 'Never told'],
      [
        ['Issue created', 'All administrators', 'The person who created it'],
        ['Issue assigned', 'The new assignee, the previous assignee, the creator, followers', 'Whoever assigned it'],
        ['Issue updated (for example a status change)', 'The assignee, the creator, followers', 'Whoever made the change'],
        ['Comment added', 'The creator, the assignee, followers, earlier commenters', 'The author of the comment'],
        ['Issue resolved', 'The creator, followers', 'Whoever resolved it'],
        ['Issue reopened', 'The assignee, the creator, followers, all administrators', 'Whoever reopened it'],
      ],
    ),
    p('People who have been made inactive stop receiving notifications. You are only ever told about issues you can see. If you lose sight of an issue, for example because you were removed from its application or it was deleted, its notifications leave your bell and the Notifications page too. The same goes for incidents.'),
    p('When an issue is closed as a duplicate, the person who reported it starts following the original, but only if they can see the original.'),
    note('Issues filed from inside another app: staff comments on them are internal by default. The person who reported the issue only sees comments marked as visible to the reporter. Developers and administrators choose this with "Send to the reporter", when writing a comment or when editing one later. Other staff can still comment on such an issue and always see what they wrote, but the person who reported it does not. That person has no tracker account, so they get no bell notification. Their app is told through a webhook instead. Such an issue always stays with the app it came from: its application cannot be changed.'),
    inShort('Follow what you care about. You hear about other people’s actions, never your own.'),

    h('The issue list'),
    p('Search, filters, sort order and page number are all kept in the web address. That means you can bookmark a view or share its link with a colleague and they will see the same list.'),
    p('The issue list opens as a board with one column per status; the Table / Board switch at the top changes to the table, which shows the same issues. Drag a card to another column to change its status. Only columns you are allowed to move that issue to will accept it, and closing an Open or In Progress issue asks for a reason. Search and filters apply to both views; the board is not available while viewing deleted issues. A column shows 20 cards at a time: use "Show more" for the next 20, as far as the column goes.'),
    p('On the issue list, the Source filter offers staff-filed issues, issues from any app, or issues from one registered app. In the table you can sort by issue, title, application, source, category, priority, status, assignee and date. "Clear filters" also empties the search box. Developers and administrators can open the issue page of an in-app issue and select the reporter’s name to list everything that person has filed; their email and phone are never shown in a list.'),
    bullets(
      'Use the "mine" shortcut to see only your issues.',
      'Administrators can export the list to CSV.',
      'Developers and administrators can select several issues and triage them together. Each issue is checked on its own, and the tracker tells you about any it skipped, for example one being closed without a reason.',
    ),
    inShort('The web address is the view, so copy it to share what you see.'),

    h('The dashboard'),
    p('Choose a period (Week, which is the default, Month or Year) and, if you like, one application. Both are kept in the web address.'),
    bullets(
      'Totals by status and the most recent issues.',
      'A trend chart.',
      'A breakdown by priority, source and application.',
      'A triage panel and an in-app reports panel.',
      'Your queue: the issues assigned to you, or for reporters the issues you filed.',
    ),
    p('Each total at the top (Created, Open, In progress, Done) opens the issue list filtered to match: the same application, issues filed since the period began and, for Done, both resolved and closed. The queue link keeps the application you chose. On the list, "Created from", "Created to" and the status "Done (resolved or closed)" show those filters; empty them or use "Clear filters" to see everything again.'),
    p('You only ever see figures for issues you are allowed to see, so a reporter’s dashboard counts that reporter’s issues.'),
    inShort('Pick a period, optionally an application, and read the totals, trend and your queue.'),

    h('Reports'),
    p('Administrators have seven reports, each its own entry under Reports in the left menu.'),
    bullets(
      'General: issues created and resolved over the last twelve weeks, months or years, or a date range of your own (day by day up to about three months, then month by month), median time to resolve, resolved per person and open issues by age.',
      'By user: one person as reporter and as resolver: what they reported and resolved, their median time to resolve, open issues by age (those they reported and those assigned to them), and how many were ever assigned to them.',
      'Triage health: the open issues still waiting for a priority or an assignee once a whole working day has passed after the day they were filed, and the share of new issues that got both within that time. The list is a live view of the queue; the dates choose only which new issues the share counts, and one still waiting inside its time is pending and not counted.',
      'Response time: how long reporters wait for a first assignment and a first reply they can read, with the median, the 90th percentile, the share answered within the target for each priority (an unanswered issue still inside its target is pending and not counted) and the share answered before the next working day began.',
      'Reopen rate: how many resolved issues came back, by application, category and the person who resolved them. An automatic close is not a reopen.',
      'Backlog trend: how many issues were Open or In Progress at the end of each day or month, and whether the backlog is growing.',
      'Incidents: see "The incident list and report" in the incidents part of this guide.',
    ),
    p('Every issue report can be narrowed by a period (Week, Month or Year) or a custom date range, and by application, category, priority, source (filed in the tracker or through the module) and assignee. The filters you choose are kept in the web address, so you can bookmark a view or send the link to a colleague. In a custom range both the first and the last day are included.'),
    inShort('Reports are for administrators.'),

    h('Incidents'),
    p('An incident is an event that has already caused harm, or is about to: an outage, a stolen device, an injury in the field. It needs one person to lead the response, a time-stamped account of what was done, and follow-up so it does not happen again. An ordinary defect or request is still an issue.'),
    p('Incidents are separate records. They have their own numbers, such as INC-00001, their own severity and statuses, and their own rules about who can see them. Only people with a tracker account report them; the reporting widget inside other apps never shows or creates one. The tracker measures response times but does not escalate anything by itself, and there is no on-call rota: whoever sees an incident first acts.'),
    sub('Reporting an incident'),
    steps(
      'Open Incidents in the left menu and choose Report an incident.',
      'Choose the class first: Service, Security, or Field and safety. The rest of the form depends on it.',
      'Choose a type, write a title and a description, and propose a severity.',
      'Say when it happened and when it was noticed, in your own local time. Neither can be in the future, and it cannot have been noticed before it happened.',
      'Fill in the fields for the class. A service incident needs at least one affected application and an estimate of how many users are affected (enter 0 if none). A field and safety incident needs the region and place.',
      'Attach files if they help. The limits are the same as for issues: an incident holds up to 10 files, including any added later.',
    ),
    warning('Never paste passwords, keys or tokens into a security incident, or attach a file or screenshot that shows one. Say which account is involved, not its secret.'),
    p('On a field and safety incident, describe the people involved by role in the details. Put names and phone numbers only in the People involved rows. Only the lead and administrators see those rows, so after you submit you will not see them yourself unless you are one of those.'),
    table(
      'What each severity means',
      ['Level', 'Service', 'Security', 'Field and safety'],
      [
        ['SEV1 Critical', 'A main application is down for most users, or data is being lost', 'Confirmed breach or active attack, or personal data exposed', 'Serious injury, danger to life, or violence'],
        ['SEV2 High', 'A key function is unusable with no workaround', 'Compromised account or lost device with access to data', 'Injury needing treatment, or significant fraud or loss'],
        ['SEV3 Medium', 'Partial failure with a workaround', 'Suspicious activity contained, no data exposed', 'Minor injury, damage, or a serious complaint'],
        ['SEV4 Low', 'Minor or brief disruption', 'Policy lapse or blocked attempt', 'Near miss'],
      ],
    ),
    p('The severity you choose is a proposal. The lead or an administrator can change it, and must give a reason.'),
    inShort('Class first, then what happened, when, and how serious. No secrets, and names only in their own rows.'),

    h('Who can see an incident'),
    table(
      'Who can see each class of incident',
      ['Class', 'Who can see it'],
      [
        ['Service', 'Developers, administrators, the reporter, the lead, participants, and users of an affected application'],
        ['Security', 'Only the reporter, the lead, named participants and administrators'],
        ['Field and safety', 'Only the reporter, the lead, named participants and administrators'],
      ],
    ),
    p('To anyone else, a restricted incident does not exist: it is missing from lists, search, counts, notifications and exports, and its address answers "not found". Linking it to an issue changes nothing: someone who cannot see the incident sees no trace of it on the issue.'),
    bullets(
      'The reporter sees the status, the lead and the timeline updates that were shared, and can add files.',
      'The lead, participants and administrators also see unshared notes, the review and every follow-up action, and can add notes and link issues.',
      'Names and contacts of people involved are for the lead and administrators only.',
      'Administrators have an access log on each incident. It records who opened a restricted incident (once in any five minutes, however many times they save or reload it) or one of its files, who exported it, and changes to who can see it.',
    ),
    inShort('Service incidents are shared widely. Security and field and safety incidents are restricted.'),

    h('Responding to an incident'),
    p('Open the incident. The Response panel shows the status, severity, lead and the acknowledgement target, and offers only the moves you may make.'),
    table(
      'Allowed incident status changes and who may make them',
      ['From', 'To', 'Who may do it'],
      [
        ['Reported', 'Acknowledged', 'Administrator, or a developer for a service incident'],
        ['Reported', 'Rejected (not an incident), with a reason', 'Administrator'],
        ['Acknowledged', 'Investigating', 'The lead or an administrator'],
        ['Acknowledged or Investigating', 'Contained', 'The lead or an administrator'],
        ['Investigating or Contained', 'Resolved, with a resolution summary', 'The lead or an administrator'],
        ['Resolved', 'Closed (SEV1 and SEV2 only after the review)', 'Administrator'],
        ['Resolved or Closed', 'Investigating (reopen), with a reason', 'The lead or an administrator'],
      ],
    ),
    bullets(
      'Whoever acknowledges a service incident that has no lead becomes its lead, if they are a developer or administrator. Acknowledging a security or field and safety incident does not set a lead: only an administrator assigns one. The lead is always an active developer or administrator.',
      'Administrators assign the lead and add or remove participants. Participants must be active developers or administrators, and they count only while that is true: someone who becomes a reporter or is made inactive stays named on the record, but no longer sees a restricted incident or gets any notice about it. A developer can use Take lead on a service incident that has none.',
      'If a lead’s account is made inactive, or they become a reporter, the incidents they lead that are not closed or rejected pass to the administrator who made the change, together with the open follow-up actions the person owned on them, and the timeline says so. A rejected incident takes no follow-up actions, so its actions stay as they were. Closed and rejected incidents keep their name as lead, but not the lead’s access: they no longer see the people involved, and a restricted incident disappears for them unless they are also a participant.',
      'Timeline: status, severity and lead changes are recorded automatically. Add notes with the time the thing happened. A note is for responders only unless you tick Share with the reporter. Entries cannot be edited or deleted; correct one by adding another.',
      'Linked issues: add one by its number. On a service incident, Create issue from incident opens a prefilled issue and links it once filed. Check the copied text first, because people who can see the issue may not see the incident.',
      'The lead or an administrator can edit the details. Only an administrator can change the class, which changes who can see it. If the change ends the 72-hour external reporting duty (for example a SEV1 or SEV2 security incident becoming a service incident), the form asks for a written reason; it goes on the timeline and the other administrators are told.',
    ),
    table(
      'Time to acknowledge, counted from when the incident was reported',
      ['Severity', 'Target'],
      [
        ['SEV1', 'Within 1 hour'],
        ['SEV2', 'Within 4 hours'],
        ['SEV3', 'Within 1 working day'],
        ['SEV4', 'Within 3 working days'],
      ],
    ),
    p('Hours are clock hours. Working days are Monday to Saturday, not counting Ethiopian public holidays.'),
    inShort('Acknowledge, lead, keep the timeline, resolve with a summary, then review and close.'),

    h('Review, actions and external reporting'),
    p('A post-incident review records what happened, the impact, the root cause or contributing factors, what went well and what did not. It is required before a SEV1 or SEV2 incident can be closed. It is about the system and the process, not about blaming a person. The lead or an administrator writes it.'),
    bullets(
      'A follow-up action has a description, an owner, a due date and can point to a linked issue. The owner must be someone who can already see the incident.',
      'The owner can mark their action done, or dropped with a reason. The lead, participants and administrators can also edit or reopen it.',
      'An action is overdue from the day after its due date. Closing the incident does not close its actions. The Incidents page lists your open actions; administrators also see every overdue one there.',
      'A rejected incident takes no follow-up actions. Those it already has stay on the record as history: they cannot be added to or changed, are never overdue, are not listed with your actions, and send no reminders. Rejection cannot be undone.',
    ),
    p('A security incident at SEV1 or SEV2 must be reported outside the organization within 72 hours of the time it was noticed, even if it was raised to that level later. The incident shows the deadline and the time left. Administrators and the lead are reminded 48 hours after it was noticed, and again when the deadline passes. Three audiences must be told: the national cyber security authority, affected partners and affected individuals. For each, an administrator records when they were told, to whom and under what reference. If no partners or no individuals are affected, an administrator can mark that group as none affected and give the reason; the authority must always be told. A "none affected" decision counts from the moment it is recorded, so one recorded after the deadline counts as late. The duty is overdue until all three are settled, and the reminders continue until then; the in-app reminder names the groups still to be told, while the email does not. Once all three are settled it shows as reported, or reported late if any group was settled after the deadline. Administrators write and send the report themselves; it should say what happened and when, what data and which people are affected, what has been done to contain it so far, and whom to contact. Lowering the severity removes the duty, and the reason for the change is recorded; once all three groups are settled, the deadline and the record stay. A record rejected as not an incident carries no such duty and no acknowledgement target; anything already recorded on it is kept.'),
    inShort('Review serious incidents, follow up with owned and dated actions, and meet the 72-hour deadline for serious security incidents.'),

    h('Incident notifications and email'),
    table(
      'Who is notified in the tracker',
      ['What happened', 'Who is told'],
      [
        ['Incident reported', 'All administrators, and developers for a service incident'],
        ['Lead assigned or participant added', 'That person and the reporter'],
        ['Status or severity changed', 'The reporter, the lead and participants'],
        ['Shared timeline note', 'The reporter, the lead and participants'],
        ['Follow-up action assigned', 'The owner'],
        ['Follow-up action overdue', 'The owner and administrators'],
        ['External reporting reminder or missed deadline', 'Administrators and the lead'],
      ],
    ),
    p('Nobody is told about their own action, and nobody is told about an incident they cannot see.'),
    p('For SEV1 and SEV2 incidents only, the tracker also sends email to every active administrator and to the lead, once mail has been set up on the server. It is sent when such an incident is reported or raised to that level, on later changes of status or severity, and with the external reporting reminders. A newly assigned lead is emailed too. The email carries only the number, class, severity, status and a link that needs sign-in. A failed message is retried, and administrators see the failure on the incident. This is the only email the tracker sends.'),
    inShort('Everyone involved is told in the tracker; serious incidents are also emailed, without any of their content.'),

    h('The incident list and report'),
    bullets(
      'The Incidents page opens as a table; the Table / Board switch shows one column per status. The board is for looking: change a status on the incident itself.',
      'Search and filter by class, type, severity, status, application, region (the exact name), lead and the date reported. Filters, sort, page and view are kept in the web address.',
      'Administrators can export the filtered list to CSV. The ordinary export leaves out the names of people involved; including them is a separate button that asks you to confirm.',
      'Administrators can delete a record entered in error, with a reason, view deleted records and restore them. Numbers are never reused.',
      'Reports, Incidents (administrators): counts by class, type and severity, median and 90th percentile times to acknowledge, contain and resolve, acknowledgement targets, reopened incidents, open and overdue actions, and external reports outstanding, overdue or late, with the groups still to be told and those told late. It covers the last 90 days unless you choose other dates. Actions and external reports are shown as they stand now. Rejected incidents are left out of all of these figures; the report shows only how many were rejected in the period. They stay in the list, the board and the CSV export.',
    ),
    p('Records are kept for a limited time. Names and contacts of people involved are removed 2 years after the incident is closed, or 2 years after it is rejected. For an incident that is neither (including a reopened one), they are removed 2 years after it was reported, unless someone has updated it in the last 6 months. Only the people details go; the rest of the record stays. Security and field and safety incidents, with their files, are removed 7 years after closing or rejection, or, if neither and quiet for 6 months, 7 years after they were reported. Service incidents are kept indefinitely.'),
    inShort('Filter the list, share its address, and use the report to see how quickly incidents are handled.'),

    h('Settings (administrators)'),
    bullets(
      'Users: invite people, and activate or deactivate accounts.',
      'Applications: the apps people can report issues against, including registering the embedded reporting module and seeing which webhook deliveries failed. Deleting an application that anything uses (issues, incidents, in-app reporters or a module registration) deactivates it instead.',
      'Categories: the list of issue categories. Deleting one that is in use deactivates it instead.',
      'Incident types: the types within the three incident classes. Add, rename or retire them. A type that has been used can only be retired; an unused one can be deleted. The three classes are fixed.',
      'User manuals: links to extra manuals, shown under More manuals. Their title, address and order can be changed.',
      'Languages: translate the reporting widget or add a language. Every language can also have its month names translated (Gregorian and Ethiopian) and choose which calendar its dates use.',
      'Branding: the product name, logo and colours (see the next section).',
    ),
    inShort('Settings is where administrators manage people, apps, categories, manuals, incident types, languages and branding.'),

    h('Make it yours (administrators)'),
    p('Under Settings, Branding, you can make the tracker look like your own product.'),
    bullets(
      'Product name: shown in the sidebar for signed-in people.',
      'Logo: a PNG, JPG, WebP or GIF up to 2 MB. SVG is refused. The sign-in page stays unbranded.',
      'Primary colour: used for buttons and the active menu item.',
      'Secondary colour: used for links and highlights.',
      'Colours from your logo: after you upload a logo, the page offers the two most prominent colours in it. They only fill the two fields. Review them, then choose Save. A black, white or grey logo has no colour to pick.',
    ),
    p('The server refuses a colour that is too pale to read on white, so text always stays readable. Status and priority colours do not change.'),
    p('Under Settings, Languages, you edit the translations of the reporting widget or add a language. Editing a translation clears its "reviewed" flag. Only the "Mark as reviewed" button sets it again, and a language that has not been reviewed is not shown to real users in production. This protects the people who read it: a wrong word reaches a customer, not a developer.'),
    inShort('Branding sets name, logo and colours. Languages needs a native speaker’s review before a language goes live.'),

    h('Glossary'),
    {
      type: 'glossary',
      items: [
        { term: 'Incident', def: 'An event that needs a coordinated response, with a number such as INC-00001, one lead, a severity, a timeline and follow-up actions.' },
        { term: 'Lead', def: 'The developer or administrator who runs the response to an incident.' },
        { term: 'Issue', def: 'One problem report, with a number such as IR-00042, a status, a priority and a history.' },
        { term: 'Application', def: 'The app or system an issue is about. You choose it when you report.' },
        { term: 'Category', def: 'An optional label that groups issues, chosen from a list the administrators keep.' },
        { term: 'Priority', def: 'How urgent an issue is: High, Medium, Low or Not set.' },
        { term: 'Triage', def: 'The first look at a new issue: give it an assignee and a priority. The target is one working day.' },
        { term: 'Assignee', def: 'The developer or administrator responsible for an issue. Only administrators can assign.' },
        { term: 'Follow', def: 'Choosing to be notified about changes on an issue you do not own.' },
        { term: 'Soft delete', def: 'Deleting an issue hides it but keeps it. An administrator can restore it, and its number is never used again.' },
        { term: 'Source (in-app)', def: 'Where an issue was filed: in the tracker itself, or from inside another app through the reporting widget (shown as "from inside the app").' },
        { term: 'Working day', def: 'A day that counts toward the triage, first-reply and acknowledgement targets: Monday to Saturday. Sundays and Ethiopian public holidays do not.' },
      ],
    },

    h('Common questions'),
    {
      type: 'faq',
      items: [
        {
          q: 'Why can’t I see someone else’s issue?',
          a: 'Developers and administrators see every issue. A reporter sees the issues they created, and the issues of applications they have been attached to. Anything else is not shown to you. If you need to see an issue, ask an administrator.',
        },
        {
          q: 'Why was my issue closed?',
          a: 'There are two usual reasons. A developer or administrator closed it, for example because it duplicated another issue or was not a bug. Or it was Resolved and 14 days passed, so it closed by itself. Open the issue to read its comments and history. If you still need it fixed, ask a developer or administrator to reopen it, or file a new issue and mention the old number.',
        },
        {
          q: 'Why can’t I reopen my resolved issue?',
          a: 'A reporter can only reopen an issue within 14 days of it being resolved. After that, ask a developer or administrator.',
        },
        {
          q: 'Why did my attachment get refused?',
          a: 'The tracker reads the file’s real content, not its name. A file is refused if it is not one of PNG, JPG, WebP, GIF, MP4, WebM, MOV, PDF, TXT or LOG; if its content does not match its extension (for example a PNG renamed to .jpg); if it is over the size limit (10 MB, or 50 MB for video); or if a .txt or .log file looks like a binary file. You can attach at most 10 files.',
        },
        {
          q: 'Where do notifications go?',
          a: 'To the bell at the top right and to the Notifications page. People with no tracker account, who report through another app, get no bell notification. Their app receives a webhook instead.',
        },
        {
          q: 'Why do I not see Reports or Settings?',
          a: 'Those are for administrators. Your role does not include them.',
        },
      ],
    },

    h('Checklist'),
    bullets(
      'Two-factor sign-in is on with a passkey or an authenticator app (required for developers and administrators), and your recovery codes are saved somewhere safe.',
      'New issues name the application and include steps to reproduce and the expected and actual result.',
      'Attachments are within the size limits.',
      'You follow the issues you care about.',
      'Developers triage new issues within one working day.',
    ),
    inShort('Report clearly, triage within a day, and follow what matters to you.'),
  ],
};

const widgetGuide: Guide = {
  slug: 'adding-the-reporting-widget',
  title: 'Adding the reporting widget to your app',
  summary: 'Register your app, sign an identity token on your backend, and embed the module in a web page or mobile app.',
  blocks: [
    {
      type: 'startHere',
      who: 'A backend developer and a web or mobile developer who want their app’s users to report problems without a tracker account. You should know how to run a small backend service and put a web page or WebView on screen. You do not need to know iframes or signed tokens yet. They are explained below.',
      outcomes: [
        'Explain what the secret, the public key and the identity token are for, and which of them may be seen by the browser.',
        'Sign an identity token on your backend.',
        'Show the reporting module in a web page or a mobile WebView.',
        'Receive and verify webhooks, and fix the common errors.',
      ],
    },
    { type: 'origin' },
    note('Examples use the placeholder host tracker.example.com. Replace it with this tracker’s address, shown above.'),

    h('How it works'),
    p('The reporting widget is called the module. It is a small hosted page that your app shows inside an iframe. An iframe is a web page placed inside another web page. The module lets your users file and follow issues without a tracker account.'),
    p('The tracker still has to know who the user is, and it must not simply believe the browser. So your backend, which knows who is signed in, signs a short note about the user. That note is called an identity token. The tracker can check the signature, because only your backend and the tracker know the secret that made it.'),
    p('Here are the people and systems involved, and the order in which they talk. Only your backend holds the secret.'),
    {
      type: 'sequence',
      actors: [
        {
          id: 'backend',
          label: 'Your backend',
          detail: 'Knows who is signed in. Signs tokens. Receives webhooks.',
          secret: true,
        },
        {
          id: 'page',
          label: 'Your web page or mobile app',
          detail: 'Shows the iframe or WebView and passes the token to it.',
        },
        {
          id: 'module',
          label: 'The module (iframe)',
          detail: 'The reporting page, hosted by the tracker. It holds the token only in memory.',
        },
        {
          id: 'tracker',
          label: 'The tracker',
          detail: 'Checks the token and stores the issues. It also keeps a copy of your secret, encrypted.',
          secret: true,
        },
      ],
      messages: [
        {
          from: 'backend',
          to: 'page',
          text: 'The user is signed in to your app. Your backend signs an identity token with the secret and returns it to your page. The token is valid for 15 minutes in the example below.',
        },
        {
          from: 'page',
          to: 'module',
          text: 'Your page puts an iframe on screen. Its address holds your public key and no token.',
        },
        {
          from: 'module',
          to: 'page',
          text: 'The module loads and sends the message issue-tracker:ready. It means: "I am here, give me the token."',
        },
        {
          from: 'page',
          to: 'module',
          text: 'Your page replies with the message issue-tracker:identity, which carries the token.',
        },
        {
          from: 'module',
          to: 'tracker',
          text: 'The module calls the tracker’s API with your public key and the token. The tracker verifies the signature and then shows only that user’s own issues.',
        },
        {
          from: 'tracker',
          to: 'backend',
          text: 'Later, when staff reply to the user, or resolve, close or reopen the issue, the tracker sends a signed webhook to your backend, which can tell the user.',
        },
      ],
    },
    inShort('Your backend signs, your page passes the token on, the module uses it, and a webhook tells your backend about replies.'),

    h('Before you start'),
    sub('What the administrator gives you'),
    p('An administrator registers your app under Settings, Applications, Embedded reporting module. You then receive:'),
    bullets(
      'A public key that starts with pk_. It names your app. It is not secret, because it appears in the page address.',
      'A secret that starts with sk_. It is shown once, so copy it at once. It is also shown once when it is rotated.',
      'A list of allowed origins: the sites that may show the module. An origin is the scheme, host and port of a site, for example https://app.example.com, with no path.',
      'Optionally, a webhook URL on your backend, where the tracker sends events.',
    ),
    sub('What you need'),
    bullets(
      'A backend that can sign an HS256 JWT. JWT means JSON Web Token, a signed piece of JSON. Most languages have a library for it. The examples below use Node.',
      'A way for your backend to know who is signed in: a user id, a name, and an email or a phone number.',
      'A safe place for the secret on the backend, such as an environment variable or a secrets manager.',
      'The exact address your page is served from, so the administrator can add it to the allowed origins.',
    ),
    warning('The secret is shown once, at registration and again at rotation. Copy it somewhere safe straight away. Keep it on your backend only, never in a web page or a mobile app binary. When the secret is rotated, the previous one keeps working for 24 hours, so you can change it without signing users out.'),
    inShort('Get a public key, a secret, your allowed origins and optionally a webhook URL from an administrator.'),

    h('Your first integration'),
    p('Follow the steps in order. After each one there is a check, so you find a problem where it started and not three steps later.'),
    {
      type: 'walkthrough',
      items: [
        {
          title: 'Ask for your app to be registered',
          text: 'Give the administrator your app’s name, the exact origin of your page, and (if you want webhooks) your webhook URL. They register it and hand you the public key and the secret.',
          check: 'You hold a key starting with pk_ and a secret starting with sk_, and you have stored the secret in your backend’s configuration, not in your code repository.',
        },
        {
          title: 'Check that the module page loads',
          text: 'Open the module address in a browser tab, using your own public key. Without an identity it cannot start, but it shows that the key is known.',
          code: 'https://tracker.example.com/api/embed/module?key=PUBLIC_KEY',
          language: 'text',
          check: 'You see a spinner and then a message that the form cannot start, because no token arrived. If you see "This reporting form is not available", the key is wrong or the integration is switched off.',
        },
        {
          title: 'Add a token endpoint to your backend',
          text: 'Add a route that only a signed-in user can call. It signs a token for that user and returns it. See the full backend example below.',
          check: 'Calling the route while signed in returns a long string with two dots in it. Calling it while signed out is refused by your own login check.',
        },
        {
          title: 'Embed the iframe and answer the ready message',
          text: 'Put the iframe on a page of your app. When the module says it is ready, fetch a token from your backend and post it back. See the page example below.',
          check: 'The spinner is replaced by the reporting screen, with the user’s own issues (an empty list at first).',
        },
        {
          title: 'File a test issue',
          text: 'Use the form to report a test problem as a real user.',
          check: 'The issue appears in your list in the module. In the tracker itself, staff can see it, marked as coming from inside the app. The person’s email or phone is visible to developers and administrators only.',
        },
        {
          title: 'Receive a webhook (optional)',
          text: 'If you gave a webhook URL, ask a developer to reply to your test issue with a comment visible to the reporter, or to resolve it.',
          check: 'Your webhook route receives a POST, the signature check passes, and you answer with a 2xx status. An administrator can see each delivery attempt for your app.',
        },
      ],
    },
    inShort('Register, check the page, sign a token, embed, file a test issue, then add webhooks.'),

    h('Backend example'),
    p('This Node example uses Express and the jsonwebtoken package. It has two routes: one that signs the identity token and one that receives webhooks. Replace requireSignedIn with your own login check. It must set req.user to the signed-in user.'),
    code(
      'js',
      `import express from 'express';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

const APP_PUBLIC_KEY = process.env.TRACKER_PUBLIC_KEY; // pk_... (not secret)
const APP_SECRET = process.env.TRACKER_SECRET;         // sk_... (BACKEND ONLY)

const app = express();

// 1. Sign an identity token for the user who is signed in right now.
app.get('/api/tracker-token', requireSignedIn, (req, res) => {
  const user = req.user;
  const token = jwt.sign(
    { name: user.name, email: user.email },  // at least one of email or phone
    APP_SECRET,
    {
      algorithm: 'HS256',
      subject: String(user.id),              // your own id for this user
      audience: APP_PUBLIC_KEY,              // must equal the public key
      expiresIn: 900,                        // 15 minutes, never more than 1 hour
    },
  );
  res.json({ token });
});

// 2. Receive webhooks. Use the RAW body: the signature covers the exact bytes.
app.post('/tracker-webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const timestamp = req.header('x-issue-tracker-timestamp') ?? '';  // Unix seconds
  const signature = req.header('x-issue-tracker-signature') ?? '';
  const rawBody = req.body.toString('utf8');

  const expected = crypto
    .createHmac('sha256', APP_SECRET)
    .update(timestamp + '.' + rawBody)
    .digest('hex');

  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  const signatureOk = a.length === b.length && crypto.timingSafeEqual(a, b);
  const ageSeconds = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!signatureOk || !(ageSeconds < 300)) return res.sendStatus(401); // pick your own window

  const event = JSON.parse(rawBody);
  // Store the event first, then tell your user in your own way.
  res.sendStatus(200);
});

app.listen(3000);`,
    ),
    p('Why the raw body? The signature is a fingerprint of the exact text the tracker sent. If you parse the JSON and write it out again, spacing can change and the fingerprint no longer matches.'),
    inShort('Sign with HS256, audience equal to the public key, and verify webhooks over the raw body.'),

    h('Page example'),
    p('This page shows the iframe and answers the module’s ready message with a token from your backend. It does two safety checks: the message must come from the tracker’s origin and from your iframe.'),
    code(
      'html',
      `<iframe id="report" title="Report a problem"
        src="https://tracker.example.com/api/embed/module?key=PUBLIC_KEY"
        style="width:100%;height:640px;border:0"></iframe>

<script>
  const TRACKER = 'https://tracker.example.com';
  const frame = document.getElementById('report');

  window.addEventListener('message', async (event) => {
    if (event.origin !== TRACKER) return;                   // who sent it?
    if (event.source !== frame.contentWindow) return;       // was it our frame?
    if (event.data?.type !== 'issue-tracker:ready') return;

    const response = await fetch('/api/tracker-token', { credentials: 'same-origin' });
    const { token } = await response.json();

    frame.contentWindow.postMessage(
      {
        type: 'issue-tracker:identity',
        token,
        language: 'am',                                     // optional
        context: {                                          // optional
          appVersion: '4.2.0',
          platform: 'web',
          screen: '/orders/summary',
        },
      },
      TRACKER,                                              // only deliver to the tracker
    );
  });
</script>`,
    ),
    p('The tracker only allows framing from your app’s allowed origins. A site that is not on the list cannot frame the module, and a browser request from an origin that is not on the list is refused.'),
    inShort('Check event.origin, answer the ready message, and post the token to the tracker’s origin only.'),

    h('Mobile apps and WebViews'),
    p('A WebView is a web page shown inside a mobile app. A WebView is not an iframe, so the module is the top-level page. It does not send the ready message. Your app passes the token in directly instead.'),
    {
      type: 'walkthrough',
      items: [
        {
          title: 'Get a token from your backend',
          text: 'Your app calls your own token endpoint with the user’s existing sign-in. Do not sign tokens inside the app, because the secret must never be in the app.',
          check: 'The app has a token string for the signed-in user.',
        },
        {
          title: 'Load the module address in the WebView',
          text: 'Open the same address as for the web, with your public key. Do not add the token to the address.',
          code: 'https://tracker.example.com/api/embed/module?key=PUBLIC_KEY',
          language: 'text',
          check: 'The WebView shows a spinner.',
        },
        {
          title: 'Hand the token to the page',
          text: 'After the page has finished loading, use your WebView’s run-JavaScript method to call the function below. Pass the token as a string. The language and the app context are optional; pass null as the language if you only have context.',
          code: `window.issueTrackerSetIdentity('<token>', 'am', {
  appVersion: '4.2.0', platform: 'android', osVersion: '14',
  deviceModel: 'Tecno Spark 10', screen: 'OrderSummary'
})`,
          language: 'js',
          check: 'The spinner is replaced by the list of the user’s issues. If no token arrives within about 10 seconds, the module shows a message that it cannot start.',
        },
      ],
    },
    p('You can also skip the hosted page and build your own screens. Call the /embed endpoints directly and send the same two headers on every request: x-app-key with your public key, and authorization with Bearer and the identity token. The endpoints are:'),
    bullets(
      'GET and POST /embed/issues',
      'GET /embed/issues/:number',
      'POST /embed/issues/:number/comments',
      'POST /embed/issues/:number/reopen',
      'GET /embed/attachments/:id',
      'GET /embed/unread',
    ),
    p('From a browser on your own origin these calls work only if that origin is on the app’s allowed list. GET /embed/unread lists the user’s reports that have news: a reply they can read or a status change made by someone else. Each entry has an activityAt time. The tracker does not record what a user has opened, so compare activityAt with what your screens have shown; ?since=<time> limits the list.'),
    p('The hosted module does this for you: it marks reports with news and shows how many there are. It remembers what has been opened on that device only, so on a new device, or if the browser blocks storage, older news shows as new again.'),
    inShort('In a WebView, load the module address, then call window.issueTrackerSetIdentity with a token from your backend.'),

    h('App context'),
    p('The context tells staff where a problem happened. The module sends it with each new report; the person reporting is not asked and cannot edit it. Developers and administrators see it on the issue. Pass it as context in the identity message, or as the third argument of window.issueTrackerSetIdentity. Longer values are cut to the limit, and unknown fields are ignored. If you build your own screens, send the same object as the clientContext field of POST /embed/issues; there the limits are enforced and anything else is refused.'),
    table(
      'App context fields, all optional',
      ['Field', 'Meaning', 'Limit'],
      [
        ['appVersion', 'The version of your app', '60 characters'],
        ['platform', 'web, android or ios. If you give none, the module records web inside an iframe and nothing in a WebView', 'one of the three'],
        ['osVersion', 'Operating system version', '60 characters'],
        ['deviceModel', 'The device', '120 characters'],
        ['screen', 'The screen or route the user was on. Otherwise the framing page’s address, if the browser gives it', '200 characters'],
        ['language', 'Your app’s language. Otherwise the language you passed, or the device’s', '35 characters'],
      ],
      [0],
    ),
    inShort('Pass what your app knows next to the token; do not put personal data in it.'),

    h('The identity token fields'),
    p('The token is a JWT signed with HS256 and your secret. The tracker checks the signature, the audience and the expiry. It allows 30 seconds of clock difference.'),
    table(
      'Identity token fields',
      ['Field', 'Required?', 'Meaning', 'Example'],
      [
        ['sub (subject)', 'Yes', 'Your own unique id for the user. The tracker uses it to recognise the same person next time.', 'user-1042'],
        ['name', 'Yes', 'The name shown to staff and to the user.', 'Hana Tesfaye'],
        ['email', 'One of email or phone', 'How staff can contact the user. Only developers and administrators can see it.', 'hana@example.com'],
        ['phone', 'One of email or phone', 'The same, as a phone number.', '+2519XXXXXXXX'],
        ['aud (audience)', 'Yes', 'Must be your app’s public key. This stops a token for one app being used for another.', 'your pk_ public key'],
        ['iat (issued at)', 'Yes', 'The time the token was made. The signing library adds it.', 'added automatically'],
        ['exp (expires)', 'Yes', 'When the token stops working. It may be at most one hour after iat. 900 seconds is a good choice.', 'expiresIn: 900'],
        ['language', 'No', 'The module language your app wants for this user. It is only used if that language has been reviewed.', 'am'],
      ],
      [0],
    ),
    inShort('Send the user id, a name, an email or phone, the public key as audience, and a short expiry.'),

    h('Webhooks'),
    p('A webhook is a message that the tracker sends to your backend when something happens, so you do not have to keep asking. Give an administrator a webhook URL to turn them on. The tracker sends a webhook only for issues filed through the module.'),
    table(
      'Webhook events and when they fire',
      ['Event', 'Fires when'],
      [
        ['comment.visible', 'Staff add a comment that the reporter is allowed to read, or later make an internal one readable. Internal notes never send a webhook. The payload also has a comment with an excerpt (the first 140 characters) and authorName.'],
        ['issue.resolved', 'A developer or administrator sets the status to Resolved.'],
        ['issue.closed', 'The issue is closed: by staff, as a duplicate, or automatically after the reopen window.'],
        ['issue.reopened', 'Staff move a Resolved issue back to Open. When the reporter reopens it themselves, no webhook is sent, because your app already knows.'],
      ],
      [0],
    ),
    p('Each request is a JSON POST with these fields. The event name is also sent in the x-issue-tracker-event header.'),
    code(
      'json',
      `{ "event": "issue.resolved", "issueNumber": "IR-00042", "status": "resolved", "externalUserId": "lersha-user-88412", "application": "Lersha Agent App", "occurredAt": "2026-11-16T06:12:00.000Z" }`,
    ),
    p('Verify every request before you trust it. The signature is an HMAC-SHA256 over the timestamp, a dot, and the raw body, using your app secret. It arrives in the headers x-issue-tracker-timestamp (in Unix seconds) and x-issue-tracker-signature. A full receiver is in the backend example above.'),
    code(
      'js',
      `const expected = crypto.createHmac('sha256', APP_SECRET)
  .update(\`\${req.header('x-issue-tracker-timestamp')}.\${rawBody}\`).digest('hex');
// compare with x-issue-tracker-signature using timingSafeEqual,
// and reject a timestamp far from your own clock`,
    ),
    p('Reply with a 2xx status once you have stored the event. The tracker waits up to 10 seconds for an answer. Anything else is retried with growing gaps (1, 5, 15, 60 minutes and so on, up to a day), then abandoned after about 24 hours. An administrator can see every attempt.'),
    p('After the secret is rotated, the previous secret keeps working for 24 hours. During that time each webhook carries a second signature in the header x-issue-tracker-signature-previous, made the same way with the previous secret. A receiver that has not yet been given the new secret can verify against that header; one that has the new secret uses x-issue-tracker-signature. Accept the request if either matches the secret you hold. After 24 hours the second header is no longer sent.'),
    inShort('Check the signature and the time, store the event, then answer 2xx.'),

    h('What reporters can see'),
    bullets(
      'A reporter only ever sees their own issues through the module. Anything else comes back as "not found".',
      'Staff comments are internal by default and are not shown unless a developer or administrator marks them visible to the reporter.',
      'Staff see the reporter’s name. Only developers and administrators can see their email or phone.',
    ),
    inShort('A reporter sees their own issues and the comments meant for them, nothing else.'),

    h('Languages'),
    p('The module is planned in English, Amharic, Afaan Oromo, Tigrinya, Somali and Sidamo. It picks a language in this order: the language your app sends with the token (a language claim, or a language field next to the token in the postMessage), then ?lang=<code> in the address, then the browser’s language, and finally English.'),
    p('A language only appears for real users once a native speaker has reviewed it. A reviewer can preview a draft by adding &lang=<code>&preview=1 to the module address, ideally on a phone. Amharic and Tigrinya show Ethiopian dates once both the text and the month names have been reviewed.'),
    inShort('Real users see only reviewed languages. Everyone else gets English.'),

    h('Security: what you must never do'),
    {
      type: 'callout',
      tone: 'warning',
      title: 'Never do these',
      items: [
        'Never put the secret (sk_) in a web page, a mobile app, a public repository or a log. Anyone who has it can act as any user of your app.',
        'Never put the token in a URL. Addresses end up in browser history, logs and shared links. Pass it with postMessage or the WebView call.',
        'Never accept a webhook without checking its signature and its timestamp.',
        'Never skip the event.origin check in your message handler. Without it, any page could answer the module, or send you messages you would treat as real.',
        'Never sign a long-lived token. Fifteen minutes is enough, and an hour is the most the tracker accepts.',
      ],
    },
    inShort('The secret stays on the backend. Everything arriving from outside is checked.'),

    h('Troubleshooting'),
    p('Find the symptom, check the likely cause, and apply the fix. The messages in quotes are what the tracker returns.'),
    table(
      'Troubleshooting',
      ['Symptom', 'Likely cause', 'Fix'],
      [
        ['The frame is blank or the browser refuses to show it', 'Your page’s origin is not on the app’s allowed origins, or the list is empty.', 'Ask an administrator to add the exact origin, such as https://app.example.com.'],
        ['The frame says "This reporting form is not available." (404)', 'The key in the address is unknown, the integration is switched off, or the application is inactive.', 'Check the key you copied. Ask an administrator if the integration is enabled.'],
        ['A spinner, then a message that the form cannot start', 'No token arrived within about 10 seconds.', 'On the web, check that your page answers the ready message and posts to the tracker’s origin. In a WebView, call window.issueTrackerSetIdentity after the page loads.'],
        ['401 "Missing app key."', 'Your own screens did not send the x-app-key header.', 'Send your public key in x-app-key on every request.'],
        ['401 "That app key is not valid."', 'The key is wrong, or the integration is disabled.', 'Check the key. Ask an administrator.'],
        ['403 "That application is no longer accepting issues."', 'The application has been switched off in the tracker.', 'Ask an administrator.'],
        ['401 "Missing identity token."', 'No Bearer token in the authorization header.', 'Send authorization: Bearer <token>.'],
        ['401 "That identity token is not valid for this app."', 'Wrong secret, audience not equal to the public key, the token has expired, or it is not HS256. A secret rotated more than 24 hours ago no longer works.', 'Sign again with the current secret, audience set to the public key, and algorithm HS256. Check your server clock.'],
        ['401 "…missing its issue or expiry time."', 'The token has no iat or exp.', 'Use expiresIn when signing so the library adds both.'],
        ['401 "…valid for longer than an hour."', 'exp is more than an hour after iat.', 'Use expiresIn: 900.'],
        ['401 "…carries no user id", "…no name", or "…neither an email address nor a phone number."', 'A required claim is missing.', 'Set subject, name, and at least one of email or phone.'],
        ['403 "This site is not allowed to use the reporting module for that app."', 'Your own screens called the API from a browser origin that is not on the allowed list.', 'Ask an administrator to add the origin.'],
        ['404 "We cannot find that report."', 'The issue number does not exist, or it belongs to another reporter. The two look the same on purpose.', 'Use only numbers from the user’s own list.'],
        ['422 on reopen', 'The issue is not Resolved, or more than 14 days have passed.', 'Ask staff to reopen it, or file a new issue.'],
        ['422 "You can attach at most 10 files."', 'More than 10 attachments.', 'Attach fewer files.'],
        ['410 "File removed after retention period"', 'The attachment was removed after its retention period.', 'Nothing to fix. The file is gone.'],
        ['429 "Too many requests from this app" or "You have reported a lot of issues in the last hour"', 'A rate limit was reached: 600 requests a minute per app, or 20 new issues an hour per reporter.', 'Wait and try again. Check that your code does not loop.'],
        ['The webhook never arrives', 'No webhook URL, the integration is disabled, the issue was not filed through the module, the comment was internal, or the reporter caused the change themselves.', 'Check each cause with an administrator. They can see every delivery attempt.'],
        ['Your webhook check fails', 'You used a parsed body instead of the raw one, or the wrong secret.', 'Hash the timestamp, a dot and the raw body with the current secret.'],
        ['A language does not show in production', 'It has not been reviewed yet.', 'Only reviewed languages are shown to real users. Preview with &preview=1.'],
      ],
    ),
    inShort('Read the exact message. It names the cause.'),

    h('Glossary'),
    {
      type: 'glossary',
      items: [
        { term: 'Public key', def: 'The pk_ value that names your app. It appears in the module address, so it is not secret.' },
        { term: 'Secret', def: 'The sk_ value used to sign tokens and to verify webhooks. It belongs on your backend only, and is shown once.' },
        { term: 'Identity token', def: 'A short-lived signed note (a JWT) from your backend that says who the user is. The tracker believes it only if the signature checks out.' },
        { term: 'Allowed origin', def: 'A site, written as scheme, host and port, that may show the module for your app. Anything else is refused.' },
        { term: 'Webhook', def: 'A signed message the tracker sends to your backend when an issue gets a visible reply or is resolved, closed or reopened.' },
        { term: 'External reporter', def: 'A person who reports through your app and has no tracker account. The tracker recognises them by their user id in the token, and shows them only their own issues.' },
        { term: 'Iframe', def: 'A web page shown inside another web page. The module runs in one.' },
        { term: 'postMessage', def: 'The browser’s way for a page and an iframe to send each other messages safely across sites.' },
        { term: 'Module', def: 'The hosted reporting page that your app shows to its users.' },
      ],
    },

    h('Checklist'),
    bullets(
      'The app is registered and the secret is stored on your backend only.',
      'Your site is on the allowed origins list.',
      'Your backend signs tokens with the audience set to the public key and a short expiry.',
      'The token goes over postMessage or the bridge, never in the URL.',
      'If you use webhooks, you verify the signature and reject old timestamps.',
      'You have replaced tracker.example.com with this tracker’s address.',
    ),
    inShort('Secret on the backend, token over postMessage, webhooks verified, and the right address in place.'),
  ],
};

export const GUIDES: Guide[] = [usingTracker, widgetGuide];

export function findGuide(slug: string | undefined): Guide | undefined {
  return GUIDES.find((guide) => guide.slug === slug);
}

const SKIPPED_KEYS = new Set(['type', 'tone', 'code', 'language', 'mono']);

function countWords(value: unknown): number {
  if (typeof value === 'string') {
    if (value === '@yes' || value === '@no') return 0;
    return value.split(/\s+/).filter(Boolean).length;
  }
  if (Array.isArray(value)) return value.reduce<number>((sum, v) => sum + countWords(v), 0);
  if (value && typeof value === 'object') {
    return Object.entries(value).reduce(
      (sum, [key, v]) => (SKIPPED_KEYS.has(key) ? sum : sum + countWords(v)),
      0,
    );
  }
  return 0;
}

/** Whole minutes to read a guide at about 200 words a minute; code is not counted. */
export function readingMinutes(guide: Guide): number {
  return Math.max(1, Math.ceil(countWords(guide.blocks) / 200));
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
