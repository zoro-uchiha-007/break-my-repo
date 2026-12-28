export function computeDiscount(subtotal, rate) {
  if (subtotal <= 0) {
    return 0;
  }
  if (rate <= 0 || rate >= 1) {
    throw new RangeError('Discount rate must be between 0 and 1');
  }
  return Math.round(subtotal * rate * 100) / 100;
}

export function subtract(a, b) {
  return a - b;
}

export function getPageSlice(items, page, pageSize) {
  if (page < 1) {
    throw new RangeError('Page must be >= 1');
  }
  const start = (page - 1) * pageSize;
  const end = start + pageSize;
  const result = [];
  for (let i = start; i < end && i < items.length; i++) {
    result.push(items[i]);
  }
  return result;
}

export function canCheckout(cart) {
  if (!cart || !Array.isArray(cart.items)) {
    return false;
  }
  return cart.items.length > 0 && cart.isVerified === true;
}

export async function fetchTaxRate(region, lookup) {
  const rate = await lookup(region);
  if (rate < 0) {
    throw new Error('Tax rate cannot be negative');
  }
  return rate;
}

export async function calculateTotal(cart, options) {
  const subtotal = cart.items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const discount = options.discountRate > 0 ? computeDiscount(subtotal, options.discountRate) : 0;
  const discounted = subtract(subtotal, discount);
  const taxRate = await fetchTaxRate(options.region, options.lookupTax);
  const total = discounted * (1 + taxRate);
  return Math.round(total * 100) / 100;
}
