/*
 * gas.js: what gas cost, by month, so nobody has to type it in ($ a gallon, regular).
 * EIA monthly average, West Coast except California (it has no Oregon-only number):
 * https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s=EMM_EPMR_PTE_R5XCA_DPG&f=M
 * A month that isn't listed uses the latest one before it. Add new months to the end.
 */
(function (root) {
  'use strict';
  const GAS_PRICES = {
    '2024-01': 3.61, '2024-02': 3.61, '2024-03': 3.93, '2024-04': 4.33, '2024-05': 4.28, '2024-06': 4.02, '2024-07': 3.86, '2024-08': 3.77, '2024-09': 3.71, '2024-10': 3.63, '2024-11': 3.55, '2024-12': 3.46,
    '2025-01': 3.46, '2025-02': 3.67, '2025-03': 3.69, '2025-04': 3.81, '2025-05': 3.80, '2025-06': 3.83, '2025-07': 3.77, '2025-08': 3.79, '2025-09': 3.99, '2025-10': 3.91, '2025-11': 3.76, '2025-12': 3.52,
    '2026-01': 3.31, '2026-02': 3.56, '2026-03': 4.44, '2026-04': 4.95, '2026-05': 5.17, '2026-06': 4.82, '2026-07': 4.50, '2026-08': 4.73, '2026-09': 5.07, '2026-10': 5.02, '2026-11': 4.43, '2026-12': 3.89,
  };
  const months = Object.keys(GAS_PRICES).sort();
  /** Price for a date ("2026-12-31"); no date = the latest known. */
  function priceOn(iso) {
    const m = iso ? String(iso).slice(0, 7) : '9999-99';
    return GAS_PRICES[months.filter(x => x <= m).pop() || months[0]];
  }
  const api = { GAS_PRICES, priceOn };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TipGas = api;
})(typeof self !== 'undefined' ? self : this);
