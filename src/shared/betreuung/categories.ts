import { z } from 'zod';

/** A fixed list as an aid for the person: the courts ask for a clear description, not for a category. */
export const INCOME_CATEGORIES = ['pension', 'wages', 'benefits', 'care_benefits', 'interest', 'rent_received', 'refunds', 'other_income'] as const;
export const EXPENSE_CATEGORIES = ['care', 'housing', 'utilities', 'living', 'pocket_money', 'health', 'insurance', 'leisure', 'debts', 'fees', 'allowance', 'other_expense'] as const;
/** `transfer` is neither income nor expense: it belongs to a pair of bookings between own accounts. */
export const CATEGORIES = [...INCOME_CATEGORIES, ...EXPENSE_CATEGORIES, 'transfer'] as const;
export type Category = (typeof CATEGORIES)[number];
export const category = z.enum(CATEGORIES);

/** The categories offered for an amount: a refund may lie on the income side of an expense, so nothing is refused. */
export const categoriesFor = (amountCents: number): readonly Category[] => (amountCents > 0 ? INCOME_CATEGORIES : EXPENSE_CATEGORIES);
