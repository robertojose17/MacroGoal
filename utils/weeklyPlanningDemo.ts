const slots = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
const labels = { en: ['Breakfast', 'Lunch', 'Dinner', 'Snack'], es: ['Desayuno', 'Almuerzo', 'Cena', 'Merienda'] };
export type WeeklyPlanningDisplayDay = {
  totals: { kcal: number; protein: number; carbs: number; fats: number };
  items: readonly { meal_type: string; food_name: string; grams: number }[];
};

// Presentation-only fixtures: this is not a recipe, catalog item, or save payload.
export function weeklyPlanningDemo(es: boolean): readonly WeeklyPlanningDisplayDay[] {
  const names = labels[es ? 'es' : 'en'];
  return Array.from({ length: 7 }, (_, day) => {
    const protein = 110 + 2 * day, carbs = 180 + 3 * day, fats = 61 + day;
    return {
    totals: { kcal: protein * 4 + carbs * 4 + fats * 9, protein, carbs, fats },
    items: slots.map((meal_type, i) => ({
      meal_type,
      food_name: es ? names[i] + ' de ejemplo ' + (day + 1) : 'Sample ' + names[i].toLowerCase() + ' ' + (day + 1),
      grams: [210, 350, 325, 110][i] + 5 * day,
    })),
    };
  });
}
