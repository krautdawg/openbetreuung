import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { GuardianshipListItem } from '../../../../shared/betreuung/guardianships.ts';
import { api } from '../../../lib/api.ts';

/** Every page of a guardianship gets the signed-in user; the id comes from the address (useCaseId). */
export interface PageProps { me: Me }

/** The guardianship of the page: /b/:id/… */
export const useCaseId = () => useParams<{ id: string }>().id!;

/** The modules wait until the second factor is set up: only where the operator requires one (MFA_MODULES). */
export const isLocked = (me: Me) => me.mfa.required && !me.mfa.enrolled;

/** All guardianships of this user: switcher, start page and list share the answer. Invalidate ['guardianships'] after adding, renaming or deleting one. */
export function useGuardianships(me: Me) {
  const enabled = !isLocked(me) && (me.permissions.guardianships ?? 'none') !== 'none';
  return { enabled, ...useQuery({ queryKey: ['guardianships'], queryFn: () => api<GuardianshipListItem[]>('/guardianships'), enabled }) };
}
