/** Shorten only redundant food names. Keep the source label and all amounts unchanged. */
export function withoutPortionFoodName(description, foodName) {
  if (typeof description !== 'string' || typeof foodName !== 'string') return description;
  const clean = value => value.normalize('NFKD').replace(/\p{M}/gu, '')
    .toLowerCase().trim().replace(/\s+/g, ' ');
  const equivalent = (a, b) => a === b || a + 's' === b || a === b + 's';
  const names = [clean(foodName), clean(foodName.split(',')[0])].filter(Boolean);
  const label = description.trim();
  const measured = label.match(/^((?:extra\s+small|extra\s+large|medium|average|small|large|jumbo|mediana|mediano|pequeña|pequeño|grande|tazas?|cups?|slices?|pieces?|rebanadas?|trozos?|tablespoons?|teaspoons?|cucharaditas?|cucharadas?)\s+)([^(),]+)(.*)$/iu);
  if (!measured) return description;
  const repeated = clean(measured[2]);
  if (!names.some(name => equivalent(repeated, name))) return description;
  return measured[1].trim() + (measured[3].startsWith('(') ? ' ' : '') + measured[3];
}
