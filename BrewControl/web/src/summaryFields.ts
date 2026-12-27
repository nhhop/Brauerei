// The fields of the recipe and the brew list, for the firmware's lines see
// recipeSummaryLine and brewSummaryLine (RecipeFiles.h). No imports: BrewServer
// uses this file too.
export const RECIPE_SUMMARY_FIELDS = [
  'id', 'name', 'style', 'volumeL', 'volumeBasis', 'status', 'rootId', 'version', 'updatedAt',
  'ogPlato', 'abvPct', 'ibu', 'ebc',
] as const;

export const BREW_SUMMARY_FIELDS = [
  'id', 'number', 'name', 'recipeId', 'rootId', 'version', 'status', 'brewDate', 'fermenterId', 'occupiedFrom',
  'occupiedUntil', 'updatedAt', 'ogPlato', 'ogActual', 'mashEffPct', 'yieldPct', 'bottledL', 'abvPct', 'attenuationPct',
  'fgPlato',
] as const;
