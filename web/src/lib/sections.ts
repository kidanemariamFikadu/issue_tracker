/**
 * The sections of the tabbed pages (Reports, Settings). One list per page,
 * read by the sidebar group, the route guard and the page header, so a section
 * is added in one place.
 */
export type SectionDef<K extends string = string> = {
  key: K;
  label: string;
  description: string;
};

export type ReportSection =
  | 'general'
  | 'user'
  | 'triage'
  | 'response'
  | 'reopens'
  | 'backlog'
  | 'incidents';
export const REPORT_SECTIONS: SectionDef<ReportSection>[] = [
  {
    key: 'general',
    label: 'General',
    description: 'Issues created and resolved per period, who resolved them, and how old the open ones are.',
  },
  {
    key: 'user',
    label: 'By user',
    description: 'What one person reported and resolved, period by period.',
  },
  {
    key: 'triage',
    label: 'Triage health',
    description: 'New issues triaged within one working day, and open issues still waiting for a priority or an assignee.',
  },
  {
    key: 'response',
    label: 'Response time',
    description:
      'How quickly new issues get an assignee and a first reply the reporter can read, against the target for their priority.',
  },
  {
    key: 'reopens',
    label: 'Reopen rate',
    description: 'How often a resolved issue comes back to Open, and where it happens.',
  },
  {
    key: 'backlog',
    label: 'Backlog trend',
    description: 'How many issues were open at the end of each day or month, and what moved them.',
  },
  {
    key: 'incidents',
    label: 'Incidents',
    description:
      'Incidents by class, type and severity, response times, follow-up actions and external reporting.',
  },
];

export type SettingsSection =
  | 'users'
  | 'applications'
  | 'categories'
  | 'manuals'
  | 'incident-types'
  | 'languages'
  | 'branding'
  | 'backups';
export const SETTINGS_SECTIONS: SectionDef<SettingsSection>[] = [
  { key: 'users', label: 'Users', description: 'Invite people, set roles and deactivate accounts.' },
  {
    key: 'applications',
    label: 'Applications',
    description: 'The products issues are filed against, and the embedded module keys.',
  },
  { key: 'categories', label: 'Categories', description: 'The triage taxonomy for issues.' },
  { key: 'manuals', label: 'User manuals', description: 'The guides people read inside the tracker.' },
  {
    key: 'incident-types',
    label: 'Incident types',
    description: 'The types people choose from within each incident class. The three classes are fixed.',
  },
  {
    key: 'languages',
    label: 'Languages',
    description: 'Review and publish module translations for the embedded reporting module.',
  },
  { key: 'branding', label: 'Branding', description: 'Product name, logo and brand colours.' },
  {
    key: 'backups',
    label: 'Backups',
    description: 'When the last backup and restore test ran, and whether a backup is overdue.',
  },
];
