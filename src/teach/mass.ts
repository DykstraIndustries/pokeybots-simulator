/** Official Capture The Balloon weigh-in limit. */
export const COMPETITION_MASS_KG = 0.3;
export const MASS_SLIDER_MIN_KG = 0.18;
export const MASS_SLIDER_MAX_KG = 0.48;

export function isNonCompetitionMass(massKg: number): boolean {
  return massKg > COMPETITION_MASS_KG + 1e-9;
}

export function massBadge(massKg: number): string {
  if (isNonCompetitionMass(massKg)) return "Non-competition experiment (>300 g)";
  return "Competition mass (≤300 g)";
}

export function formatMassKg(massKg: number): string {
  return `${massKg.toFixed(2)} kg (${Math.round(massKg * 1000)} g)`;
}
