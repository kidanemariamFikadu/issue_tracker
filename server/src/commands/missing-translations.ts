import { SOURCE_LANGUAGE, cleanStrings, fileLanguages, loadLanguages } from '../domain/languages.js';
import { refreshLanguageOverlay } from '../modules/admin/language-store.js';
import { prisma } from '../prisma.js';

/**
 * What is not translated yet, language by language.
 *
 *   npm --workspace server run translations:missing              (draft file + admin edits)
 *   npm --workspace server run translations:missing -- --file    (draft file only, no database)
 *
 * Exits with 1 when a drafted language lacks a string English has, so it can sit
 * in a checklist. Sidamo is listed but never fails the run: it is undrafted on
 * purpose and must not be filled with machine output.
 */
const fileOnly = process.argv.includes('--file');
const UNDRAFTED_BY_RULE = ['sid'];

async function main() {
  if (!fileOnly) await refreshLanguageOverlay();
  const languages = fileOnly ? fileLanguages() : loadLanguages().languages;
  const english = Object.keys(languages[SOURCE_LANGUAGE]?.strings ?? {});
  let failed = false;

  console.log(`English has ${english.length} strings.\n`);
  for (const [code, entry] of Object.entries(languages)) {
    if (code === SOURCE_LANGUAGE) continue;
    const have = new Set(Object.keys(cleanStrings(entry.strings ?? {})));
    const missing = english.filter((key) => !have.has(key));
    const state = entry.reviewed ? 'reviewed' : 'draft';
    console.log(
      `${code.padEnd(4)} ${entry.name.padEnd(12)} ${state.padEnd(9)} ${english.length - missing.length}/${english.length}`,
    );
    if (missing.length > 0 && !UNDRAFTED_BY_RULE.includes(code)) {
      failed = true;
      console.log(`     missing: ${missing.join(', ')}`);
    } else if (missing.length > 0) {
      console.log('     (not drafted on purpose: needs a translator)');
    }
    const months: string[] = [];
    if (!entry.gregorianMonths?.length) months.push('Gregorian month names');
    if (!entry.ethiopicMonths?.length) months.push('Ethiopian month names');
    if (months.length) console.log(`     calendar names not filled in: ${months.join(', ')}`);
  }
  if (!fileOnly) await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

void main();
