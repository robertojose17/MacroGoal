const fractions: Record<string, string> = {
  '¼': '1/4', '½': '1/2', '¾': '3/4', '⅐': '1/7', '⅑': '1/9', '⅒': '1/10',
  '⅓': '1/3', '⅔': '2/3', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5',
  '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
};

export function parseRecipeAmount(raw: string): { quantity: number; unit: string } | null {
  const text = raw.trim().replace(/[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/gu, (fraction, index: number, value: string) =>
    (index > 0 && /\d/.test(value[index - 1]) ? ' ' : '') + fractions[fraction]).replace(/⁄/g, '/');
  // Do not turn ranges, fractions with stray slashes, or multipack amounts into one number.
  const match = text.match(/^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)(?![\d.,])\s*(.*)$/)
    ?? text.match(/^()(\d+(?:[.,]\d+)?|[.,]\d+)()(?![\d.,])\s*(.*)$/);
  if (!match) return null;
  const [, whole, numerator, denominator, rawUnit] = match;
  const unit = rawUnit.trim();
  if (/^(?:[\d.,/–—+-]|(?:x|×|to|a)\s*\d)/i.test(unit)) return null;
  // 1,000 is ambiguous between a decimal quantity and a thousands separator.
  if (!denominator && /^\d{1,3},\d{3}$/.test(numerator)) return null;
  const quantity = denominator ? Number(whole || 0) + Number(numerator) / Number(denominator) : Number(numerator.replace(',', '.'));
  return Number.isFinite(quantity) && quantity > 0 ? { quantity, unit } : null;
}

const unitWords = [['cup', 'cups'], ['slice', 'slices'], ['piece', 'pieces'], ['can', 'cans'], ['clove', 'cloves'], ['serving', 'servings'],
  ['tablespoon', 'tablespoons'], ['teaspoon', 'teaspoons'], ['taza', 'tazas'], ['rebanada', 'rebanadas'],
  ['cucharada', 'cucharadas'], ['cucharadita', 'cucharaditas'], ['lata', 'latas'], ['diente', 'dientes'], ['porción', 'porciones']];

export function formatRecipeUnit(unit: string, quantity: number): string {
  const words = unitWords.find(pair => pair.includes(unit.toLowerCase()));
  return words ? words[quantity <= 1 + 1e-10 ? 0 : 1] : unit;
}

export function scaleRecipeAmount(raw: string, ratio: number, locale = 'en'): string | null {
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  const parsed = parseRecipeAmount(raw);
  if (!parsed) return null;
  if (ratio === 1) return raw;
  const quantity = parsed.quantity * ratio;
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  // Keep an exact kitchen fraction when it is representable in standard eighths/thirds.
  const whole = Math.floor(quantity);
  const remainder = quantity - whole;
  const fraction = [[1, 8], [1, 4], [1, 3], [3, 8], [1, 2], [5, 8], [2, 3], [3, 4], [7, 8]]
    .find(([numerator, denominator]) => Math.abs(remainder - numerator / denominator) <= 1e-10);
  const formatter = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 6 });
  const formatted = fraction ? (whole ? formatter.format(whole) + ' ' : '') + fraction.join('/') : formatter.format(quantity);
  if (Number(formatted.replace(',', '.')) === 0) return null;
  const unit = formatRecipeUnit(parsed.unit, quantity);
  return unit ? formatted + ' ' + unit : formatted;
}

/** Read one complete positive decimal from a portion field. No grouping or units. */
export function parsePlanPortion(raw: string): number | null {
  const text = raw.trim();
  if (!/^(?:[0-9]+(?:[.,][0-9]+)?|[.,][0-9]+)$/.test(text)) return null;
  // Never guess whether a pasted value like 1,000 means one or a thousand.
  if (/^[1-9][0-9]{0,2},[0-9]{3}$/.test(text)) return null;
  const value = Number(text.replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : null;
}
