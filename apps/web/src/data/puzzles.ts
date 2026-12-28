export type BugType =
  | 'flipped-condition'
  | 'off-by-one'
  | 'removed-await'
  | 'swapped-arguments'
  | 'removed-check';

export interface Puzzle {
  id: string;
  title: string;
  file: string;
  bugType: BugType;
  bugLabel: string;
  difficulty: 'Warmup' | 'Standard' | 'Tricky';
  summary: string;
  failingTest: string;
  failingOutput: string;
  code: string;
  bugLine: number; // 1-indexed
  fixedLine: string;
  brokenLine: string;
  hints: string[];
  explanation: string;
}

export const PUZZLES: Puzzle[] = [
  {
    id: 'session-guard',
    title: 'The Expired Pass',
    file: 'src/auth/verifySession.ts',
    bugType: 'flipped-condition',
    bugLabel: 'Flipped condition',
    difficulty: 'Warmup',
    summary: 'Valid users are suddenly getting 401 Unauthorized, while expired tokens slip right through.',
    failingTest: 'PASS? rejects expired session tokens & allows active ones',
    failingOutput: 'AssertionError: expected false to be true (active session rejected at verifySession)',
    bugLine: 15,
    fixedLine: '  if (now >= session.expiresAt) {',
    brokenLine: '  if (now < session.expiresAt) {',
    code: `export interface Session {
  userId: string;
  expiresAt: number;
  revoked: boolean;
}

export function verifySession(
  session: Session | null,
  now = Date.now()
): { valid: boolean; reason?: string } {
  if (!session || session.revoked) {
    return { valid: false, reason: 'missing_or_revoked' };
  }

  if (now < session.expiresAt) {
    return { valid: false, reason: 'expired' };
  }

  return { valid: true };
}`,
    hints: [
      'Category: Flipped condition — a comparison operator points the wrong way.',
      'Look at the guard that returns reason: "expired".',
      'Check lines 13–17 where `now` is compared against `session.expiresAt`.',
    ],
    explanation:
      'The expiration comparison was flipped from `now >= session.expiresAt` to `now < session.expiresAt`, rejecting every valid token before its expiry and accepting expired ones.',
  },
  {
    id: 'page-slice',
    title: 'The Phantom Item',
    file: 'src/api/paginate.ts',
    bugType: 'off-by-one',
    bugLabel: 'Off-by-one error',
    difficulty: 'Warmup',
    summary: 'Every API page is returning one extra item and overlapping with the next page.',
    failingTest: 'paginate() returns exactly pageSize items per page',
    failingOutput: 'AssertionError: expected [ "a", "b", "c" ] to deeply equal [ "a", "b" ]',
    bugLine: 20,
    fixedLine: '  for (let i = start; i < end && i < items.length; i++) {',
    brokenLine: '  for (let i = start; i <= end && i < items.length; i++) {',
    code: `export interface PageResult<T> {
  data: T[];
  page: number;
  totalPages: number;
}

export function paginate<T>(
  items: T[],
  page: number,
  pageSize: number
): PageResult<T> {
  if (page < 1 || pageSize < 1) {
    throw new RangeError('page and pageSize must be >= 1');
  }

  const start = (page - 1) * pageSize;
  const end = start + pageSize;
  const data: T[] = [];

  for (let i = start; i <= end && i < items.length; i++) {
    data.push(items[i]);
  }

  return {
    data,
    page,
    totalPages: Math.max(1, Math.ceil(items.length / pageSize)),
  };
}`,
    hints: [
      'Category: Off-by-one error — an inclusive bound sneaked in where an exclusive bound belongs.',
      'Focus on the loop building the `data` array.',
      'Check lines 18–22 where `i` is compared with `end`.',
    ],
    explanation:
      'The loop condition used `<= end` instead of `< end`, so it read one element past the end of the page window on every page slice.',
  },
  {
    id: 'tax-promise',
    title: 'The NaN Invoice',
    file: 'src/billing/charge.ts',
    bugType: 'removed-await',
    bugLabel: 'Removed await',
    difficulty: 'Standard',
    summary: 'Checkout totals started turning into NaN right after a quick refactor.',
    failingTest: 'calculateInvoiceTotal() adds async tax rate to discounted subtotal',
    failingOutput: 'AssertionError: expected NaN to equal 108',
    bugLine: 16,
    fixedLine: '  const taxRate = await getTaxRate(region);',
    brokenLine: '  const taxRate = getTaxRate(region);',
    code: `export interface InvoiceInput {
  subtotal: number;
  discount: number;
  region: string;
}

export async function calculateInvoiceTotal(
  input: InvoiceInput,
  getTaxRate: (region: string) => Promise<number>
): Promise<number> {
  if (input.subtotal < 0) {
    throw new RangeError('Subtotal cannot be negative');
  }

  const taxable = Math.max(0, input.subtotal - input.discount);
  const taxRate = getTaxRate(input.region);
  const total = taxable * (1 + taxRate);

  return Math.round(total * 100) / 100;
}`,
    hints: [
      'Category: Removed await — a Promise is being treated like a number.',
      'In JavaScript, `1 + Promise {}` produces a string, and multiplying it yields `NaN`.',
      'Look at lines 14–17 where `getTaxRate` is called.',
    ],
    explanation:
      'Without `await`, `taxRate` holds a `Promise<number>` object instead of a numeric rate. Computing `1 + taxRate` coerces the Promise to `"[object Promise]"`, turning `total` into `NaN`.',
  },
  {
    id: 'ledger-transfer',
    title: 'Backwards Transfer',
    file: 'src/ledger/transfer.ts',
    bugType: 'swapped-arguments',
    bugLabel: 'Swapped arguments',
    difficulty: 'Standard',
    summary: 'Refunds are crediting the wrong account and debiting the customer twice.',
    failingTest: 'transferFunds() moves amount from sender to recipient',
    failingOutput: 'AssertionError: expected alice.balance (150) to equal 50',
    bugLine: 29,
    fixedLine: '  return applyEntry(fromAccount, toAccount, amount);',
    brokenLine: '  return applyEntry(toAccount, fromAccount, amount);',
    code: `export interface Account {
  id: string;
  balance: number;
}

function applyEntry(
  debit: Account,
  credit: Account,
  amount: number
): [Account, Account] {
  return [
    { ...debit, balance: debit.balance - amount },
    { ...credit, balance: credit.balance + amount },
  ];
}

export function transferFunds(
  fromAccount: Account,
  toAccount: Account,
  amount: number
): [Account, Account] {
  if (amount <= 0) {
    throw new RangeError('Transfer amount must be positive');
  }
  if (fromAccount.balance < amount) {
    throw new Error('Insufficient funds');
  }

  return applyEntry(toAccount, fromAccount, amount);
}`,
    hints: [
      'Category: Swapped arguments — both parameters share the exact same TypeScript type.',
      'Because both arguments are `Account`, the compiler didn’t catch the reversal.',
      'Check the `applyEntry(...)` call at the bottom of `transferFunds`.',
    ],
    explanation:
      '`applyEntry` expects `(debit, credit, amount)`, so passing `(toAccount, fromAccount, amount)` silently debited the recipient and credited the sender.',
  },
  {
    id: 'stock-guard',
    title: 'Oversold Drop',
    file: 'src/orders/reserve.ts',
    bugType: 'removed-check',
    bugLabel: 'Removed check',
    difficulty: 'Tricky',
    summary: 'A flash sale let stock drop to -14 even though negative reservations are supposed to throw.',
    failingTest: 'reserveStock() throws when requested quantity exceeds available stock',
    failingOutput: 'AssertionError: missing expected exception (InsufficientStockError)',
    bugLine: 15,
    fixedLine: '  if (qty > item.available) throw new Error(\'InsufficientStockError\');',
    brokenLine: '  // <-- guard check was deleted here!',
    code: `export interface Inventory {
  sku: string;
  available: number;
  reserved: number;
}

export function reserveStock(
  item: Inventory,
  qty: number
): Inventory {
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new RangeError('Quantity must be a positive integer');
  }

  const nextAvailable = item.available - qty;
  const nextReserved = item.reserved + qty;

  return {
    ...item,
    available: nextAvailable,
    reserved: nextReserved,
  };
}`,
    hints: [
      'Category: Removed check — a guard statement was deleted before updating state.',
      'The function validates `qty` is positive, then immediately subtracts it from `item.available`.',
      'Pinpoint lines 14–16 right where the subtraction happens without checking available stock.',
    ],
    explanation:
      'The guard `if (qty > item.available) throw new Error("InsufficientStockError")` was removed right before subtracting `qty` from `item.available`, allowing inventory to go negative.',
  },
];
