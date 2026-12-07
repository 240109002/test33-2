// Preliminary admission eligibility assessment.
//
// This is NOT an admission or grant decision. It compares the applicant's entered UNT data with the
// thresholds an administrator stored for the program and admission year, and explains every step.
//
// Three different things are kept apart on purpose:
//   1. Published minimums ("Пороговый балл"): grant_min_score and paid_min_score on the rule.
//   2. Historical competitive scores (last year's pass score): grant_reference_score and the
//      program_threshold_history table. Shown for context only, never used as a cut-off.
//   3. Actual awards: only the official decision of the admissions committee / grant competition.
//
// Result categories:
//   A  meets the published grant threshold (paid threshold not published or not offered)
//   B  meets the published paid threshold but not the grant threshold
//   C  meets both published thresholds
//   D  below the published thresholds, or a hard requirement (subject combination) is not met
//   E  cannot be determined: thresholds missing, outdated or unverified for this admission year,
//      or an additional requirement (entrance exam etc.) has not been checked yet

const CATEGORY = {
  A: "Meets the published grant threshold",
  B: "Meets the paid-study threshold, below the grant threshold",
  C: "Meets both the grant and paid-study thresholds",
  D: "Does not meet the published requirements",
  E: "Cannot be determined yet",
};

// Old status keys are still returned for compatibility with existing screens and tests.
const STATUS = {
  incomplete: "Not enough information yet",
  ...Object.fromEntries(Object.entries(CATEGORY).map(([k, v]) => [`category_${k}`, v])),
};

// The single note shown to applicants with an assessment.
const DISCLAIMER =
  "Assessment is based on the published requirements currently available. Final admission and grant decisions are made by the university and the official grant competition.";
// Kept as a separate field for older callers; it carries the same note.
const GRANT_NOTICE = DISCLAIMER;

// Applicant-facing status of an assessment. The A–E categories stay internal.
const RESULT_STATUS = {
  meets: "Meets published threshold",
  below: "Below published threshold",
  awaiting: "Awaiting threshold verification",
  review: "Additional review required",
};

const DATA_STATUS_LABELS = {
  verified: "Verified for this admission year",
  needs_verification: "Needs verification",
  missing: "Not published",
  outdated: "Outdated",
};

function check(ok, text) {
  return { ok, text };
}

const isInt = (x) => Number.isInteger(x);

/**
 * Evaluate one program for a UNT result.
 * program: row with is_active, accepting_applications, combination_ids (array), entrance_exam
 * rule: program_admission_rules row for the admission year, or null
 * unt: { total_score, combination_id, profile1_score, profile2_score } or null
 * opts.history: latest historical/published-without-year values, for an indicative comparison only
 */
function evaluateProgram(program, rule, unt, { history } = {}) {
  const checks = [];
  const unverified = [];
  const reasons = [];
  const missingRequirements = [];
  const funding = [];
  const indicative = [];

  const accepting = Boolean(program.is_active && program.accepting_applications);
  checks.push(check(accepting, "Program is accepting applications"));
  if (!accepting) reasons.push("This program is not accepting applications at the moment.");

  // Subject combination
  const combos = program.combination_ids || [];
  const examOnly = Boolean(program.entrance_exam) && !combos.length;
  let compatible = false;
  let combinationKnown = true;
  if (!unt || !unt.combination_id) {
    combinationKnown = false;
    checks.push(check(null, "UNT profile-subject combination"));
  } else if (!combos.length) {
    if (examOnly) {
      compatible = true;
      checks.push(check(null, "No UNT profile-subject combination applies; admission is through an entrance exam"));
    } else {
      combinationKnown = false;
      unverified.push("No accepted subject combination is stored for this program yet.");
      checks.push(check(null, "Profile-subject combination (not configured for this program)"));
    }
  } else {
    compatible = combos.includes(unt.combination_id);
    checks.push(check(compatible, "Your profile-subject combination is accepted for this program"));
    if (!compatible) reasons.push(`Subject combination mismatch: this program accepts ${(program.combinations || []).join(" or ") || "a different combination"}.`);
  }

  // Additional requirements that the platform cannot check
  const extra = [];
  if (program.entrance_exam) extra.push(program.entrance_exam);
  if (rule && rule.entrance_exam && rule.entrance_exam !== program.entrance_exam) extra.push(rule.entrance_exam);
  if (rule && rule.extra_requirements) extra.push(rule.extra_requirements);
  for (const e of extra) missingRequirements.push(`Not checked yet: ${e}`);

  if (rule && isInt(rule.min_profile_score)) {
    const p1 = unt?.profile1_score;
    const p2 = unt?.profile2_score;
    if (isInt(p1) && isInt(p2)) {
      const ok = p1 >= rule.min_profile_score && p2 >= rule.min_profile_score;
      checks.push(check(ok, `Each profile subject score is at least ${rule.min_profile_score}`));
      if (!ok) reasons.push(`Each profile-subject score must be at least ${rule.min_profile_score}.`);
    } else {
      missingRequirements.push(`A minimum of ${rule.min_profile_score} per profile subject applies; add your subject scores so it can be checked.`);
    }
  }

  // Thresholds
  const score = unt && isInt(unt.total_score) ? unt.total_score : null;
  const dataStatus = rule ? rule.data_status || (rule.verified ? "verified" : "needs_verification") : "missing";
  const thresholdsUsable = Boolean(rule) && dataStatus === "verified";
  let grantOk = null;
  let paidOk = null;
  const thresholds = [];
  if (!rule) {
    unverified.push("No thresholds are stored for this program and admission year.");
  } else if (!thresholdsUsable) {
    unverified.push(
      dataStatus === "outdated"
        ? `The stored thresholds are outdated and have not been confirmed for ${rule.admission_year}.`
        : dataStatus === "missing"
          ? `Official thresholds for ${rule.admission_year} have not been published yet.`
          : `Thresholds for ${rule.admission_year} are awaiting verification.`
    );
  }
  if (thresholdsUsable && score !== null) {
    if (isInt(rule.grant_min_score)) {
      grantOk = score >= rule.grant_min_score;
      thresholds.push({ kind: "grant", label: "Grant threshold", value: rule.grant_min_score, meets: grantOk });
      checks.push(check(grantOk, `Total UNT score ${score} ${grantOk ? "meets" : "is below"} the published grant threshold of ${rule.grant_min_score}`));
    } else if (rule.grant_available === 0) {
      funding.push("No state grant places are offered for this program.");
    } else {
      unverified.push("The grant threshold for this program is not stored.");
    }
    if (rule.paid_available === 0) {
      funding.push("Paid study is not offered for this program.");
    } else if (isInt(rule.paid_min_score)) {
      paidOk = score >= rule.paid_min_score;
      thresholds.push({ kind: "paid", label: "Paid-study threshold", value: rule.paid_min_score, meets: paidOk });
      checks.push(check(paidOk, `Total UNT score ${score} ${paidOk ? "meets" : "is below"} the published paid-study threshold of ${rule.paid_min_score}`));
    } else {
      unverified.push("The paid-study threshold for this program is not stored.");
    }
  }
  if (rule && isInt(rule.grant_reference_score)) {
    funding.push(`Historical competitive grant score: ${rule.grant_reference_score}. This is past competition data, not a minimum and not a promise.`);
  }
  if (rule && isInt(rule.grant_quota)) funding.push(`Grant places stored for this program: ${rule.grant_quota}. Grants go to the highest-ranked applicants in the national competition.`);

  // Indicative comparison with values that are not confirmed for this admission year
  if (!thresholdsUsable && score !== null && history) {
    const when = history.year ? ` (${history.year})` : "";
    if (isInt(history.grant_min_score)) indicative.push(`Grant threshold${when}: ${history.grant_min_score}. Your score ${score} is ${score >= history.grant_min_score ? "at or above" : "below"} it.`);
    if (isInt(history.paid_min_score)) indicative.push(`Paid-study threshold${when}: ${history.paid_min_score}. Your score ${score} is ${score >= history.paid_min_score ? "at or above" : "below"} it.`);
  }

  // Category
  let category;
  const structuralFail = !accepting || (combinationKnown && !compatible);
  const hardFail = structuralFail || reasons.some((r) => /profile-subject score/.test(r));
  if (score === null || !combinationKnown) category = "E";
  else if (hardFail) category = "D";
  else if (!thresholdsUsable) category = "E";
  else {
    const g = grantOk;
    const p = paidOk;
    if (g === true && p === true) category = "C";
    else if (g === true && p === null) category = "A";
    else if (g === false && p === true) category = "B";
    else if (g === null && p === true) category = rule.grant_available === 0 ? "B" : "E";
    else if (g === false && (p === false || rule.paid_available === 0)) category = "D";
    else if (g === null && p === false) category = "D";
    else if (g === true && p === false) category = "A"; // grant threshold met although the paid one is higher; unusual data
    else category = "E";
    if (category !== "D" && missingRequirements.length) category = "E";
  }
  const belowBoth = category === "D";
  const outlook = fundingOutlook({ score, hardFail, thresholdsUsable, rule, history });

  // Applicant-facing status
  let status;
  if (category === "D") status = structuralFail ? "review" : "below";
  else if (!thresholdsUsable) status = "awaiting";
  else if (category === "E") status = "review";
  else status = "meets";

  return {
    category,
    category_label: CATEGORY[category],
    result_status: status,
    status_label: RESULT_STATUS[status],
    thresholds,
    compatible,
    meetsMinimum: !belowBoth,
    eligible: accepting && compatible && !belowBoth,
    accepting,
    checks,
    unverified,
    reasons,
    missing_requirements: missingRequirements,
    funding,
    indicative,
    data_status: dataStatus,
    outlook,
    // kept for older callers
    outcome: `category_${category}`,
  };
}

// One plain answer for the applicant: grant, paid, below, not eligible or not known yet, plus the thresholds
// it was read from. Current-year thresholds are used once verified; until then the latest published values
// (with their year) are used, so the label always says which year it is based on.
const OUTLOOK_LABELS = { grant: "Grant", paid: "Paid", below: "Below threshold", not_eligible: "Not eligible", unknown: "Not known yet" };
function fundingOutlook({ score, hardFail, thresholdsUsable, rule, history }) {
  const make = (kind, src) => ({ kind, label: OUTLOOK_LABELS[kind], basis: src ? src.basis : null, year: src ? src.year : null, grant_min_score: src ? src.grant : null, paid_min_score: src ? src.paid : null });
  if (score === null) return make("unknown");
  if (hardFail) return make("not_eligible");
  let src = null;
  if (thresholdsUsable) {
    src = { basis: "current", year: rule.admission_year, grant: rule.grant_available === 0 ? null : rule.grant_min_score ?? null, paid: rule.paid_available === 0 ? null : rule.paid_min_score ?? null };
  } else if (history && (isInt(history.grant_min_score) || isInt(history.paid_min_score))) {
    src = { basis: "previous", year: history.year ?? null, grant: isInt(history.grant_min_score) ? history.grant_min_score : null, paid: isInt(history.paid_min_score) ? history.paid_min_score : null };
  }
  if (!src || (!isInt(src.grant) && !isInt(src.paid))) return make("unknown", src);
  if (isInt(src.grant) && score >= src.grant) return make("grant", src);
  if (isInt(src.paid) && score >= src.paid) return make("paid", src);
  return make("below", src);
}

const SUMMARIES = {
  A: "Your score meets the published grant threshold for this program.",
  B: "Your score meets the published paid-study threshold and is below the grant threshold.",
  C: "Your score meets the published grant and paid-study thresholds.",
  D: "Your result does not meet the published requirements for this program.",
  E: "An assessment can be made once the remaining requirements are confirmed.",
};

// One short sentence for the applicant's result card.
function summaryFor(result, rule) {
  if (result.result_status === "awaiting") return `Thresholds for ${rule ? rule.admission_year : "this admission year"} are pending confirmation, so the score cannot be compared yet.`;
  if (result.result_status === "review") {
    if (result.reasons.length) return result.reasons[0];
    if (result.missing_requirements.length) return "This program has an additional admission requirement that is checked by the university.";
    return "Some requirements for this program still need to be checked.";
  }
  return SUMMARIES[result.category];
}

/**
 * Overall assessment for an application.
 * ctx: { program, rule, unt, docs: { requiredCount, approvedCount, missing, needsCorrection }, history }
 */
function assessApplication(ctx) {
  const { program, rule, unt, docs } = ctx;
  const missing = [];
  if (!unt || unt.status === "incomplete" || !unt.combination_id || !isInt(unt.total_score)) missing.push("Enter your UNT total score and profile subjects.");
  if (!program) missing.push("Choose a bachelor's program.");
  if (missing.length) {
    return {
      status: "incomplete",
      category: null,
      label: STATUS.incomplete,
      status_label: STATUS.incomplete,
      result_status: null,
      thresholds: [],
      summary: "Enter your UNT results and choose a program to see your assessment.",
      checks: [],
      reasons: missing,
      unverified: [],
      missing_requirements: [],
      funding: [],
      indicative: [],
      outlook: null,
      verification: [],
      projected: null,
      grant_notice: GRANT_NOTICE,
      disclaimer: DISCLAIMER,
    };
  }

  const result = evaluateProgram(program, rule, unt, { history: ctx.history });
  const verification = [];
  if (unt.status !== "verified") verification.push(unt.status === "needs_review" ? "Your UNT results need correction (see the officer's comment)." : "Your UNT results have not been verified by an admissions officer yet.");
  if (docs.missing > 0) verification.push(`${docs.missing} required document(s) are not uploaded yet.`);
  if (docs.needsCorrection > 0) verification.push(`${docs.needsCorrection} document(s) need correction.`);
  if (docs.requiredCount - docs.approvedCount - docs.missing - docs.needsCorrection > 0) verification.push("Some required documents are still waiting for officer review.");

  return {
    status: result.outcome,
    category: result.category,
    label: result.status_label,
    status_label: result.status_label,
    result_status: result.result_status,
    category_label: result.category_label,
    thresholds: result.thresholds,
    summary: summaryFor(result, rule),
    checks: result.checks,
    reasons: result.reasons,
    unverified: result.unverified,
    verification,
    missing_requirements: result.missing_requirements,
    funding: result.funding,
    indicative: result.indicative,
    outlook: result.outlook,
    projected: null,
    data_status: result.data_status,
    data_status_label: DATA_STATUS_LABELS[result.data_status] || result.data_status,
    rule: rule ? publicRule(rule) : null,
    grant_notice: GRANT_NOTICE,
    disclaimer: DISCLAIMER,
  };
}

function publicRule(rule) {
  return {
    admission_year: rule.admission_year,
    grant_min_score: rule.grant_min_score ?? null,
    paid_min_score: rule.paid_min_score ?? null,
    min_profile_score: rule.min_profile_score,
    grant_available: rule.grant_available,
    grant_quota: rule.grant_quota,
    grant_reference_score: rule.grant_reference_score,
    paid_available: rule.paid_available,
    data_status: rule.data_status || (rule.verified ? "verified" : "needs_verification"),
    data_status_label: DATA_STATUS_LABELS[rule.data_status] || "",
    source_url: rule.source_url || null,
    verified_at: rule.verified_at || null,
    entrance_exam: rule.entrance_exam || null,
    combination_note: rule.combination_note || null,
    verified: rule.verified,
  };
}

module.exports = { evaluateProgram, fundingOutlook, OUTLOOK_LABELS, assessApplication, publicRule, summaryFor, SUMMARIES, STATUS, CATEGORY, RESULT_STATUS, DISCLAIMER, GRANT_NOTICE, DATA_STATUS_LABELS };
