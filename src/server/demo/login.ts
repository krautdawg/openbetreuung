import { randomUUID } from 'node:crypto';
import type { UiLang } from '../../shared/lang.ts';
import { msg } from '../lang/index.ts';

/**
 * Public credentials of the demo organisation, shown on the demo's sign-in page with one-tap sign-in: the
 * guardian and a relative who helps (built-in role Mithilfe).
 */
export const DEMO_LOGIN = { email: 'betreuerin@openbetreuung.example', password: 'openbetreuung-demo' };
export const DEMO_STAFF_LOGIN = { email: 'mithilfe@openbetreuung.example', password: 'openbetreuung-mithilfe' };
/** The two public accounts with role and hint in the visitor's language. */
export const demoLogins = (lang: UiLang) => [
  { role: msg(lang, 'demo.admin.role'), hint: msg(lang, 'demo.admin.hint'), ...DEMO_LOGIN },
  { role: msg(lang, 'demo.staff.role'), hint: msg(lang, 'demo.staff.hint'), ...DEMO_STAFF_LOGIN },
];

/** Per-process secret: only the demo seed may run setup on a demo instance (and its organisation is marked as demo). */
export const DEMO_SEED_KEY = randomUUID();
