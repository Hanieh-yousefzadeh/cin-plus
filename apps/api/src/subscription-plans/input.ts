import { fields, invalid, text } from '../catalog/input.ts';
import { SubscriptionPlanIcon } from '../generated/prisma/enums.ts';
import { validatedSvg } from '../static-pages/about-assets.ts';

export const requiredPlanFields = ['name', 'term', 'priceToman', 'isActive'] as const;
export const planFields = [...requiredPlanFields, 'discountPriceToman', 'features', 'badge', 'icon', 'iconSvg'] as const;
export const planTerms = ['one_month', 'three_months', 'one_year'] as const;
export const planIcons = Object.values(SubscriptionPlanIcon);
export const planNameLimit = 250;
export const planBadgeLimit = 80;
export const planFeatureLimit = 160;
export const planFeatureCount = 12;
export const planIconSvgLimit = 16 * 1024;
export const planIconBase64Limit = Math.ceil(planIconSvgLimit / 3) * 4;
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

function icon(value: unknown) {
  if (value === null) return null;
  const match = planIcons.find(choice => choice === value);
  if (!match) invalid();
  return match;
}

function svgIcon(value: unknown) {
  if (typeof value !== 'string' || value.length > planIconBase64Limit || !/^[a-zA-Z0-9+/]+={0,2}$/.test(value)) invalid();
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length > planIconSvgLimit || bytes.toString('base64') !== value) invalid();
  return validatedSvg(bytes);
}

function features(value: unknown) {
  if (!Array.isArray(value) || value.length > planFeatureCount) invalid();
  return value.map(item => text(item, planFeatureLimit));
}

function details(input: Record<string, unknown>) {
  return {
    ...(Object.hasOwn(input, 'discountPriceToman')
      ? { discount_price_toman: input.discountPriceToman === null ? null : price(input.discountPriceToman) } : {}),
    ...(Object.hasOwn(input, 'features') ? { features: features(input.features) } : {}),
    ...(Object.hasOwn(input, 'badge') ? { badge: input.badge === null ? null : text(input.badge, planBadgeLimit) } : {}),
    ...(Object.hasOwn(input, 'icon') ? { icon: icon(input.icon) } : {}),
    ...(Object.hasOwn(input, 'iconSvg') ? { icon_svg: svgIcon(input.iconSvg) } : {}),
  };
}

export function validateDiscount(regular: bigint, discounted: bigint | null | undefined) {
  if (discounted != null && discounted >= regular) invalid();
}

export function createPlanInput(body: unknown) {
  const input = fields(body, planFields);
  const regular = price(input.priceToman);
  const extra = details(input);
  validateDiscount(regular, extra.discount_price_toman);
  return {
    name: text(input.name, planNameLimit),
    term: term(input.term),
    price_toman: regular,
    is_active: active(input.isActive),
    ...extra,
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
    ...details(input),
  };
}
