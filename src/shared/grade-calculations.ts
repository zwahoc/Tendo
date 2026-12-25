import type { GradeCoursePlan, GradeCourseResult } from './contracts';

/** Official TARUMT grading scale supplied by the product owner on 8 August 2026. */
export const TARUMT_GRADE_BANDS = [
  { minimum: 90, letter: 'A+', points: 4.0000 },
  { minimum: 80, letter: 'A', points: 4.0000 },
  { minimum: 75, letter: 'A−', points: 3.6700 },
  { minimum: 70, letter: 'B+', points: 3.3300 },
  { minimum: 65, letter: 'B', points: 3.0000 },
  { minimum: 60, letter: 'B−', points: 2.6700 },
  { minimum: 55, letter: 'C+', points: 2.3300 },
  { minimum: 50, letter: 'C', points: 2.0000 },
  { minimum: 0, letter: 'F', points: 0.0000 },
] as const;

export const TARUMT_COURSEWORK_THRESHOLD = 50;
export const TARUMT_FINAL_THRESHOLD = 40;

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundGradeAverage(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function gradeBand(percent: number): { letter: string; points: number } {
  const band = TARUMT_GRADE_BANDS.find((candidate) => percent >= candidate.minimum)
    ?? TARUMT_GRADE_BANDS[TARUMT_GRADE_BANDS.length - 1];
  return { letter: band.letter, points: band.points };
}

export function calculateGradeCourse(course: GradeCoursePlan): GradeCourseResult {
  const courseworkWeight = 100 - course.finalExamWeight;
  const effectiveWeight = (weight: number) => course.componentWeightMode === 'coursework'
    ? (weight / 100) * courseworkWeight
    : weight;
  const courseworkContribution = course.components.reduce((total, component) => {
    if (component.score === null || component.maximum === null || component.maximum <= 0) return total;
    return total + (component.score / component.maximum) * effectiveWeight(component.weight);
  }, 0);
  const projectedCourseworkContribution = course.components.reduce((total, component) => {
    const projectedScore = component.score ?? component.expectedScore ?? null;
    if (projectedScore === null || component.maximum === null || component.maximum <= 0) return total;
    return total + (projectedScore / component.maximum) * effectiveWeight(component.weight);
  }, 0);
  const courseworkComplete = course.components.every((component) => (component.score !== null || component.expectedScore != null) && component.maximum !== null);
  const actualCourseworkComplete = course.components.every((component) => component.score !== null && component.maximum !== null);
  const projectedCourseworkPercent = courseworkWeight > 0 && courseworkComplete
    ? (projectedCourseworkContribution / courseworkWeight) * 100
    : null;
  const courseworkThresholdStatus: GradeCourseResult['courseworkThresholdStatus'] = courseworkWeight <= 0
    ? 'not_applicable'
    : projectedCourseworkPercent === null
      ? 'pending'
      : projectedCourseworkPercent >= TARUMT_COURSEWORK_THRESHOLD ? 'met' : 'failed';
  const finalThresholdStatus: GradeCourseResult['finalThresholdStatus'] = course.finalExamWeight <= 0
    ? 'not_applicable'
    : course.projectedFinalPercent === null
      ? 'pending'
      : course.projectedFinalPercent >= TARUMT_FINAL_THRESHOLD ? 'met' : 'failed';
  const thresholdFailed = courseworkThresholdStatus === 'failed' || finalThresholdStatus === 'failed';
  const required = course.finalExamWeight > 0 && courseworkComplete && courseworkThresholdStatus === 'met'
    ? Math.max(
      TARUMT_FINAL_THRESHOLD,
      ((course.targetPercent - projectedCourseworkContribution) / course.finalExamWeight) * 100,
    )
    : null;
  const pendingCourseworkWeight = course.components
    .filter((component) => component.score === null || component.maximum === null)
    .reduce((sum, component) => sum + effectiveWeight(component.weight), 0);
  const bestPossible = courseworkContribution + pendingCourseworkWeight + course.finalExamWeight;
  const projectionComplete = courseworkComplete && (course.finalExamWeight === 0 || course.projectedFinalPercent !== null);
  const projected = projectionComplete
    ? projectedCourseworkContribution + ((course.projectedFinalPercent ?? 0) / 100) * course.finalExamWeight
    : null;
  const band = projected === null ? null : gradeBand(thresholdFailed ? 0 : projected);
  const actualCourseworkThresholdFailed = courseworkWeight > 0
    && actualCourseworkComplete
    && (courseworkContribution / courseworkWeight) * 100 < TARUMT_COURSEWORK_THRESHOLD;

  return {
    courseworkContribution: round(courseworkContribution),
    projectedCourseworkContribution: round(projectedCourseworkContribution),
    projectedCourseworkPercent: projectedCourseworkPercent === null ? null : round(projectedCourseworkPercent),
    courseworkThresholdStatus,
    finalThresholdStatus,
    thresholdFailed,
    requiredFinalPercent: required === null ? null : round(required),
    bestPossiblePercent: round(bestPossible),
    projectedOverallPercent: projected === null ? null : round(projected),
    projectedLetter: band?.letter ?? '—',
    projectedGradePoint: course.manualGradePoint ?? band?.points ?? null,
    targetReachable: bestPossible >= course.targetPercent && !actualCourseworkThresholdFailed,
  };
}

export function calculateGpa(courses: GradeCoursePlan[]): number {
  const projected = courses.map((course) => ({ course, result: calculateGradeCourse(course) }))
    .filter(({ result }) => result.projectedGradePoint !== null);
  const credits = projected.reduce((sum, { course }) => sum + course.creditHours, 0);
  if (credits <= 0) return 0;
  const points = projected.reduce(
    (sum, { course, result }) => sum + (result.projectedGradePoint ?? 0) * course.creditHours,
    0,
  );
  return roundGradeAverage(points / credits);
}

export function calculateCgpaEligibleCredits(
  totalEarnedCredits: number,
  transferredCredits: number,
  otherUngradedCredits: number,
): number {
  return Math.max(0, round(totalEarnedCredits - transferredCredits - otherUngradedCredits));
}

export function calculateCgpa(
  courses: GradeCoursePlan[],
  priorCgpa: number,
  totalEarnedCredits: number,
  transferredCredits = 0,
  otherUngradedCredits = 0,
): number {
  const cgpaEligibleCredits = calculateCgpaEligibleCredits(totalEarnedCredits, transferredCredits, otherUngradedCredits);
  const projected = courses.map((course) => ({ course, result: calculateGradeCourse(course) }))
    .filter(({ result }) => result.projectedGradePoint !== null);
  const currentCredits = projected.reduce((sum, { course }) => sum + course.creditHours, 0);
  const totalCredits = cgpaEligibleCredits + currentCredits;
  if (totalCredits <= 0) return 0;
  const currentPoints = projected.reduce(
    (sum, { course, result }) => sum + (result.projectedGradePoint ?? 0) * course.creditHours,
    0,
  );
  return roundGradeAverage((priorCgpa * cgpaEligibleCredits + currentPoints) / totalCredits);
}
