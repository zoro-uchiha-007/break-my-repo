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
  // Beginner-mode fields (everyday language, zero jargon, no spoilers in line notes)
  beginnerTitle: string;
  shouldDo: string;
  goingWrong: string;
  lineExplanations: Record<number, string>;
  beginnerHints: [string, string, string];
  whatBroke: string;
  whyItMatters: string;
  howToFix: string;
  aiPrompt: string;
  // Optional metadata for client-side "Play Your Own Code" puzzles
  isCustom?: boolean;
  unverified?: boolean;
  skippedSummary?: string;
  removedLines?: string[]; // For removed-check pure deletions (single or multi-line)
}

export const PUZZLES: Puzzle[] = [
  {
    id: 'session-guard',
    title: 'The Expired Pass',
    beginnerTitle: 'Signed-out users get in',
    file: 'src/auth/verifySession.ts',
    bugType: 'flipped-condition',
    bugLabel: 'Flipped condition',
    difficulty: 'Warmup',
    summary: 'Valid users are suddenly getting 401 Unauthorized, while expired tokens slip right through.',
    failingTest: 'rejects expired session tokens & allows active ones',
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
    shouldDo: 'Let signed-in people with a fresh pass into the app, and block passes that have expired.',
    goingWrong: 'People with a fresh pass get locked out, while old expired passes can still get in.',
    lineExplanations: {
      1: 'Describes what information a user pass holds.',
      2: 'The ID of the person who owns this pass.',
      3: 'The time when this pass stops working.',
      4: 'Whether someone manually cancelled this pass.',
      5: 'Closes the description of a user pass.',
      7: 'Starts the check that decides if a pass can enter.',
      8: 'Takes the user’s pass (or nothing if they have none).',
      9: 'Takes the current time so we can compare it.',
      10: 'Says this check returns yes/no plus an optional reason.',
      11: 'Checks if the pass is missing or cancelled.',
      12: 'Stops right away and says the pass cannot enter.',
      13: 'Closes that check.',
      15: 'Compares the current time with the pass’s expiry time.',
      16: 'Stops and says the pass is expired.',
      17: 'Closes that check.',
      19: 'Lets the person in because all checks passed.',
      20: 'Ends the pass check.',
    },
    beginnerHints: [
      'Think about how you check if a milk carton is past its expiry date: is today before or after the date?',
      'Look at the lines that check the time and decide whether to say "expired".',
      'Look closely at line 15 — the < arrow is pointing the wrong way!',
    ],
    whatBroke: 'The app checks if right now is BEFORE the expiry date and treats that as expired — completely backwards.',
    whyItMatters: 'Active customers get locked out of their accounts, and old expired sign-in passes stay usable — a serious security risk.',
    howToFix: 'Change < to >= on line 15 so a pass is only expired once the current time reaches or passes its expiry time.',
    aiPrompt: 'In src/auth/verifySession.ts, valid sessions are rejected as expired while expired sessions are allowed through. Please check the expiration comparison in verifySession (around line 15) and flip it so a session is expired only when now >= session.expiresAt. Add tests for both active and expired sessions.',
  },
  {
    id: 'page-slice',
    title: 'The Phantom Item',
    beginnerTitle: 'One extra item per page',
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
    shouldDo: 'Split a big list into neat pages with the exact number of items you asked for (for example, 2 per page).',
    goingWrong: 'Each page sneaks in 1 extra item, so the same item shows up twice across pages.',
    lineExplanations: {
      1: 'Describes what a page of results looks like.',
      2: 'The list of items on this page.',
      3: 'Which page number this is.',
      4: 'How many pages there are in total.',
      5: 'Closes that description.',
      7: 'Starts the helper that slices a list into pages.',
      8: 'Takes the full list of items.',
      9: 'Takes the page number you want.',
      10: 'Takes how many items fit on one page.',
      11: 'Says this returns a page result.',
      12: 'Checks that page numbers and sizes are at least 1.',
      13: 'Stops with an error if those numbers don’t make sense.',
      14: 'Closes that check.',
      16: 'Calculates which item this page starts at.',
      17: 'Calculates where this page stops.',
      18: 'Creates an empty list to collect this page’s items.',
      20: 'Repeats from the start position up to the end position.',
      21: 'Adds the current item into this page’s list.',
      22: 'Ends the repeat loop.',
      24: 'Prepares the final answer to send back.',
      25: 'Includes the items collected for this page.',
      26: 'Includes the current page number.',
      27: 'Calculates the total number of pages.',
      28: 'Finishes sending the page back.',
      29: 'Ends the helper.',
    },
    beginnerHints: [
      'When you want 2 items starting at position 0, you grab 0 and 1 — NOT 0, 1, and 2.',
      'Look at the repeating line that copies items into the page list.',
      'Line 20 uses <= end, which grabs one extra step past where the page should stop!',
    ],
    whatBroke: 'The repeat loop uses <= ("up to and including") instead of < ("stop before"), so it grabs one item too many on every page.',
    whyItMatters: 'Product grids look crooked, shoppers see duplicate items when tapping Next Page, and mobile layouts can break.',
    howToFix: 'Change i <= end to i < end on line 20 so the page contains exactly pageSize items.',
    aiPrompt: 'In src/api/paginate.ts, paginate() returns pageSize + 1 items per page and overlaps with the next page. Please inspect the loop condition around line 20 and change `i <= end` to `i < end`. Add a test confirming page 1 and page 2 do not overlap.',
  },
  {
    id: 'tax-promise',
    title: 'The NaN Invoice',
    beginnerTitle: 'Checkout shows "NaN" total',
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
    shouldDo: 'Look up the tax rate for the shopper’s area, wait for the answer to come back, then calculate the final price.',
    goingWrong: 'The checkout tries to do math before the tax rate arrives, so the total becomes "NaN" (Not a Number).',
    lineExplanations: {
      1: 'Describes the order details needed for an invoice.',
      2: 'The price before discounts and tax.',
      3: 'Any coupon or discount subtracted from the order.',
      4: 'Where the shopper lives (used for tax).',
      5: 'Closes that description.',
      7: 'Starts the checkout total calculator.',
      8: 'Takes the order details.',
      9: 'Takes a lookup helper that fetches tax rates over the internet.',
      10: 'Says the final answer will arrive once waiting finishes.',
      11: 'Checks if the order price is below zero.',
      12: 'Stops with an error if the price is negative.',
      13: 'Closes that check.',
      15: 'Subtracts the discount while keeping the amount at zero or higher.',
      16: 'Asks the lookup helper for the tax rate.',
      17: 'Multiplies the price by 1 plus the tax rate.',
      19: 'Rounds the total to the nearest cent and sends it back.',
      20: 'Ends the calculator.',
    },
    beginnerHints: [
      'Imagine doing math with an empty receipt envelope before opening it to read the number inside.',
      'Look at the line that asks the internet helper for the tax rate.',
      'Line 16 is missing the word await in front of getTaxRate(input.region)!',
    ],
    whatBroke: 'The code forgot to wait (await) for the tax rate to come back, so it tried to add 1 to a "still loading" placeholder instead of a real number.',
    whyItMatters: 'Customers see "NaN" instead of a dollar amount at checkout, and payments fail completely.',
    howToFix: 'Add await before getTaxRate(input.region) on line 16 so JavaScript waits for the real tax number first.',
    aiPrompt: 'In src/billing/charge.ts, calculateInvoiceTotal() returns NaN because the tax rate lookup is not awaited. Please add `await` before `getTaxRate(input.region)` on line 16 and verify the tests pass.',
  },
  {
    id: 'ledger-transfer',
    title: 'Backwards Transfer',
    beginnerTitle: 'Money goes to the wrong person',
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
    shouldDo: 'Take money out of the sender’s account and put that same amount into the recipient’s account.',
    goingWrong: 'The transfer runs backwards: the sender gets richer and the recipient gets charged!',
    lineExplanations: {
      1: 'Describes what a bank account holds.',
      2: 'The account’s unique ID.',
      3: 'How much money is in the account.',
      4: 'Closes that description.',
      6: 'Starts a helper that updates two account balances.',
      7: 'First input: the account that loses money.',
      8: 'Second input: the account that gains money.',
      9: 'Third input: how much money moves.',
      10: 'Says it returns both updated accounts.',
      11: 'Starts returning the pair of updated accounts.',
      12: 'Subtracts money from the first account.',
      13: 'Adds money to the second account.',
      14: 'Finishes the pair.',
      15: 'Ends the helper.',
      17: 'Starts the main money transfer function.',
      18: 'The person sending the money.',
      19: 'The person receiving the money.',
      20: 'How much to send.',
      21: 'Says it returns both updated accounts.',
      22: 'Checks that the amount is greater than zero.',
      23: 'Stops with an error if the amount is zero or negative.',
      24: 'Closes that check.',
      25: 'Checks if the sender has enough money.',
      26: 'Stops with an error if the sender’s balance is too low.',
      27: 'Closes that check.',
      29: 'Calls the helper to move the money between the two accounts.',
      30: 'Ends the transfer function.',
    },
    beginnerHints: [
      'Check the order in which the two accounts are handed to applyEntry.',
      'The helper expects (who loses money, who gains money, amount).',
      'Look at line 29: toAccount and fromAccount are swapped!',
    ],
    whatBroke: 'The sender and recipient were handed to applyEntry in the reverse order, so the money moved backwards.',
    whyItMatters: 'Every transfer or refund charges the wrong person — a nightmare bug because the app doesn’t crash or show any error!',
    howToFix: 'Swap the first two items on line 29 so it reads applyEntry(fromAccount, toAccount, amount).',
    aiPrompt: 'In src/ledger/transfer.ts, transferFunds() moves money in the wrong direction because the arguments to applyEntry() are swapped. Please update line 29 to `applyEntry(fromAccount, toAccount, amount)` and add a unit test checking both balances.',
  },
  {
    id: 'stock-guard',
    title: 'Oversold Drop',
    beginnerTitle: 'Shop sells items out of stock',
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
    shouldDo: 'Reserve items from stock when a shopper buys them, and refuse orders if there aren’t enough left.',
    goingWrong: 'During a rush sale, shoppers keep buying even after stock hits zero, leaving stock at -14!',
    lineExplanations: {
      1: 'Describes what we track for a product.',
      2: 'The product’s SKU code.',
      3: 'How many are still left to buy.',
      4: 'How many have already been set aside for orders.',
      5: 'Closes that description.',
      7: 'Starts the function that reserves items for an order.',
      8: 'Takes the product’s current stock info.',
      9: 'Takes how many items the shopper wants.',
      10: 'Says it returns the updated stock info.',
      11: 'Checks that the requested quantity is a whole positive number.',
      12: 'Stops with an error if someone asks for 0, negative, or fractional items.',
      13: 'Closes that check.',
      15: 'Subtracts the ordered amount from the available stock.',
      16: 'Adds the ordered amount to the reserved count.',
      18: 'Starts returning the updated product info.',
      19: 'Keeps the existing product fields unchanged.',
      20: 'Saves the new available stock number.',
      21: 'Saves the new reserved number.',
      22: 'Finishes the updated product info.',
      23: 'Ends the function.',
    },
    beginnerHints: [
      'Is anything stopping a shopper from buying 10 items when only 3 are left?',
      'Look right before the code subtracts qty from item.available.',
      'Tap line 15 — a safety check for "not enough stock" is missing right there!',
    ],
    whatBroke: 'The safety check that verifies enough items are in stock was accidentally deleted right before subtracting the order amount.',
    whyItMatters: 'You end up promising items you don’t actually have, leading to angry customers, refunds, and overselling.',
    howToFix: 'Add a guard check before line 15 that stops with an error whenever qty is greater than item.available.',
    aiPrompt: 'In src/orders/reserve.ts, reserveStock() allows available stock to go negative when qty exceeds item.available. Please add a guard check before line 15 that throws InsufficientStockError when qty > item.available, and add a test for overselling.',
  },
];
