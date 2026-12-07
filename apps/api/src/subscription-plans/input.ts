import { fields, invalid, text } from '../catalog/input.js';

export const planFields = ['name', 'term', 'priceToman', 'isActive'] as const;
export const planTerms = ['one_month', 'three_months', 'one_year'] as const;
export const planNameLimit = 250;
const maxBigint = 9_223_372_036_854_775_807n;

function term(value: unknown) {
  const match = planTerms.find(term => term === value);
  if (match === undefined) invalid();
  return match;
}

function price(value: unknown): bigint {
  if (typeof value !== 'string' || /[^0-9]/.test(value)) invalid();
  const digits = value.replace(/^0+/, '');
  if (!digits || digits.length > 19) invalid();
  const amount = BigInt(digits);
  if (amount > maxBigint) invalid();
  return amount;
}

function active(value: unknown): boolean {
  if (typeof value !== 'boolean') invalid();
  return value;
}

export function createPlanInput(body: unknown) {
  const input = fields(body, planFields);
  return {
    name: text(input.name, planNameLimit),
    term: term(input.term),
    price_toman: price(input.priceToman),
    is_active: active(input.isActive),
  };
}

export function updatePlanInput(body: unknown) {
  const input = fields(body, planFields);
  if (!Object.keys(input).length) invalid();
  return {
    ...(Object.hasOwn(input, 'name') ? { name: text(input.name, planNameLimit) } : {}),
    ...(Object.hasOwn(input, 'term') ? { term: term(input.term) } : {}),
    ...(Object.hasOwn(input, 'priceToman') ? { price_toman: price(input.priceToman) } : {}),
    ...(Object.hasOwn(input, 'isActive') ? { is_active: active(input.isActive) } : {}),
  };
}
