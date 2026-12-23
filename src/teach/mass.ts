import { COMBINED_MASS_LIMIT_G, LB } from "../sim/constants";

/** Combined robot + corresponding guardian must stay under 1 lb. */
export const COMPETITION_MASS_KG = COMBINED_MASS_LIMIT_G / 1000;
export const MASS_SLIDER_MIN_KG = 0.16;
export const MASS_SLIDER_MAX_KG = 0.36;

export function combinedMassG(massKg: number, guardianLb: number): number {
  return massKg * 1000 + guardianLb * LB * 1000;
}

export function isNonCompetitionMass(massKg: number, guardianLb = 0): boolean {
  return combinedMassG(massKg, guardianLb) >= COMBINED_MASS_LIMIT_G - 1e-6;
}

export function massBadge(massKg: number, guardianLb = 0): string {
  const combined = combinedMassG(massKg, guardianLb);
  if (isNonCompetitionMass(massKg, guardianLb)) {
    return `Over 1 lb combined (${combined.toFixed(0)} g with guardian)`;
  }
  return `Legal combined mass ${combined.toFixed(0)} g / 453.6 g`;
}

export function formatMassKg(massKg: number): string {
  return `${massKg.toFixed(2)} kg (${Math.round(massKg * 1000)} g)`;
}
