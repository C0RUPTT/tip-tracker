/*
 * tax.js: estimates the share of pay that goes to taxes, WITHOUT a paystub.
 *
 * Set up for: Oregon, single filer. All numbers live in TAX_TABLES below;
 * update them once a year (IRS + Oregon publish new figures every fall).
 *
 * Method (yearly, then turned into one percentage):
 *   income        = projected yearly wages + tips, cash included (from the pace of logged shifts)
 *   federal tax   = brackets on (income - standard deduction - tips deduction*)
 *   FICA          = 7.65% of income (Social Security up to the wage base + Medicare)
 *   Oregon tax    = brackets on (income - tips deduction* - federal tax subtraction - OR standard deduction)
 *                   minus the personal exemption credit
 *   Paid Leave OR = employee share of income; Oregon transit tax = 0.1% of income
 *   rate          = total / income
 *   * "No tax on tips": up to $25,000 of tips a year (2025-2028), phased out above $150,000.
 *     Oregon kept this deduction for 2026 (SB 1507).
 *
 * Cash tips are taxable income like card tips, so they count here. The tips deduction covers them only if
 * they're reported (to the employer, or on Form 4137), which this assumes.
 * Credits such as the Earned Income Credit are NOT included, so the estimate may be a bit high.
 */
(function (root) {
  'use strict';

  const TAX_TABLES = {
    2026: {
      federal: {
        standardDeduction: 16100,
        brackets: [[12400, 0.10], [50400, 0.12], [105700, 0.22], [201775, 0.24], [256225, 0.32], [640600, 0.35], [Infinity, 0.37]],
        tipsDeductionMax: 25000, tipsPhaseoutStart: 150000, tipsPhaseoutRate: 0.10,
        socialSecurity: 0.062, socialSecurityWageBase: 184500, medicare: 0.0145,
      },
      oregon: {
        standardDeduction: 2910,
        brackets: [[4550, 0.0475], [11400, 0.0675], [125000, 0.0875], [Infinity, 0.099]],
        exemptionCredit: 263,
        federalTaxSubtractionMax: 8750,
        keepsTipsDeduction: true,
        paidLeave: 0.006, paidLeaveWageBase: 184500,
        transit: 0.001,
      },
    },
  };

  function tablesFor(year) {
    const years = Object.keys(TAX_TABLES).map(Number).sort((a, b) => a - b);
    let pick = years[0];
    for (const y of years) if (y <= year) pick = y;
    return { year: pick, t: TAX_TABLES[pick] };
  }

  function bracketTax(income, brackets) {
    let tax = 0, low = 0;
    for (const [top, rate] of brackets) {
      if (income <= low) break;
      tax += (Math.min(income, top) - low) * rate;
      low = top;
    }
    return tax;
  }

  /** Yearly taxes for a given yearly income (wages + tips) and tips amount. */
  function yearlyTaxes(income, tips, year) {
    const { t } = tablesFor(year);
    const F = t.federal, O = t.oregon;
    income = Math.max(0, income); tips = Math.max(0, Math.min(tips, income));
    let tipsDed = Math.min(tips, F.tipsDeductionMax);
    if (income > F.tipsPhaseoutStart) tipsDed = Math.max(0, tipsDed - (income - F.tipsPhaseoutStart) * F.tipsPhaseoutRate);
    const federal = bracketTax(Math.max(0, income - F.standardDeduction - tipsDed), F.brackets);
    const fica = Math.min(income, F.socialSecurityWageBase) * F.socialSecurity + income * F.medicare;
    const orTaxable = Math.max(0, income - (O.keepsTipsDeduction ? tipsDed : 0) - Math.min(federal, O.federalTaxSubtractionMax) - O.standardDeduction);
    const oregon = Math.max(0, bracketTax(orTaxable, O.brackets) - O.exemptionCredit);
    const paidLeave = Math.min(income, O.paidLeaveWageBase) * O.paidLeave;
    const transit = income * O.transit;
    const total = federal + fica + oregon + paidLeave + transit;
    return { income, tipsDeduction: tipsDed, federal, fica, oregon, paidLeave, transit, total, rate: income > 0 ? total / income : (F.socialSecurity + F.medicare + O.paidLeave + O.transit) };
  }

  /**
   * Projects a year from the logged shifts and returns the estimate.
   * Pace window: the last 90 days, but never shorter than 14 days (so one shift
   * isn't treated as a whole week's work).
   */
  function estimateFromShifts(shifts, todayISO) {
    const C = root.TipCalc || require('./calc.js');
    const today = C.parseISODate(todayISO);
    const from = new Date(today); from.setDate(from.getDate() - 89);
    const fromISO = C.toISODate(from);
    const recent = shifts.filter(s => s.date >= fromISO && s.date <= todayISO);
    let pay = 0, tips = 0, earliest = todayISO;
    for (const s of recent) {
      const p = C.shiftPay(s);
      pay += p.wages + p.declared + p.tipIn + p.cash; tips += p.declared + p.tipIn + p.cash;
      if (s.date < earliest) earliest = s.date;
    }
    const days = Math.min(90, Math.max(14, Math.round((today - C.parseISODate(earliest)) / 864e5) + 1));
    const factor = 365 / days;
    const est = yearlyTaxes(pay * factor, tips * factor, today.getFullYear());
    est.shiftsUsed = recent.length;
    est.taxYear = tablesFor(today.getFullYear()).year;
    return est;
  }

  const api = { TAX_TABLES, yearlyTaxes, estimateFromShifts, bracketTax };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TipTax = api;
})(typeof self !== 'undefined' ? self : this);
