// Rounding for numbers the LLM reads (notes, snapshots): `d` decimals.

export const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** A measured value: 6 decimals, and 6 significant digits below 0.1, so a value of 3e-8 does not become 0. */
export const roundValue = (v: number) => (Math.abs(v) >= 0.1 ? round(v, 6) : Number(v.toPrecision(6)));
