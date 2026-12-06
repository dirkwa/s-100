// S-111 surface currents drawn as the product specification portrays them
// (S-111 Edition 1.0.1, section 9.2): an arrow per position, pointing where
// the current flows, its colour the speed band's, its length growing with
// the speed.

/** The speed bands (knots, upper bounds; the last has none) and their day colours. */
export const CURRENT_SPEED_BANDS = [
  { below: 0.5, colour: '#7652e2' },
  { below: 1, colour: '#4898d3' },
  { below: 2, colour: '#61cbe5' },
  { below: 3, colour: '#6dbc45' },
  { below: 5, colour: '#b4dc00' },
  { below: 7, colour: '#cdc100' },
  { below: 10, colour: '#f8a718' },
  { below: 13, colour: '#f7a29d' },
  { below: Infinity, colour: '#ff1e1e' }
] as const

/** An arrow at the reference speed is the reference length. */
const REFERENCE_LENGTH_MM = 10
const REFERENCE_SPEED_KN = 5
/** Slower currents still get a small arrow, faster ones no longer one. */
const LOWEST_SPEED_KN = 0.01
const HIGHEST_SPEED_KN = 13

/** The band (1 to 9) of a speed in knots. */
export function speedBand(knots: number): number {
  return CURRENT_SPEED_BANDS.findIndex((b) => knots < b.below) + 1
}

export function speedColour(knots: number): string {
  return CURRENT_SPEED_BANDS[speedBand(knots) - 1].colour
}

/** The arrow's length on the screen, in millimetres. */
export function arrowLength(knots: number): number {
  const clamped = Math.min(Math.max(LOWEST_SPEED_KN, knots), HIGHEST_SPEED_KN)
  return (REFERENCE_LENGTH_MM * clamped) / REFERENCE_SPEED_KN
}
