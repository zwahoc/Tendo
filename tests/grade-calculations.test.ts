// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { GradeCoursePlan } from '../src/shared/contracts';
import { calculateCgpa, calculateCgpaEligibleCredits, calculateGpa, calculateGradeCourse, gradeBand } from '../src/shared/grade-calculations';

function course(patch: Partial<GradeCoursePlan> = {}): GradeCoursePlan {
  return {
    id: 'grade-1', accountId: '00000000-0000-4000-8000-000000000001', courseCode: 'BACS2063',
    courseName: 'Software Engineering', creditHours: 3, targetPercent: 80, finalExamWeight: 50,
    projectedFinalPercent: 70, manualGradePoint: null,
    components: [
      { id: 'one', name: 'Assignment', weight: 25, score: 20, maximum: 25, confirmed: true },
      { id: 'two', name: 'Midterm', weight: 25, score: 18, maximum: 25, confirmed: true },
    ], createdAt: '', updatedAt: '', ...patch,
  };
}

describe('grade planning calculations', () => {
  it.each([
    [100, 'A+', 4.0000], [90, 'A+', 4.0000],
    [89, 'A', 4.0000], [80, 'A', 4.0000],
    [79, 'A−', 3.6700], [75, 'A−', 3.6700],
    [74, 'B+', 3.3300], [70, 'B+', 3.3300],
    [69, 'B', 3.0000], [65, 'B', 3.0000],
    [64, 'B−', 2.6700], [60, 'B−', 2.6700],
    [59, 'C+', 2.3300], [55, 'C+', 2.3300],
    [54, 'C', 2.0000], [50, 'C', 2.0000],
    [49, 'F', 0.0000], [0, 'F', 0.0000],
  ])('maps mark %s to TARUMT grade %s', (percent, letter, points) => {
    expect(gradeBand(percent)).toEqual({ letter, points });
  });

  it('calculates final required, best possible, and projected grade', () => {
    const result = calculateGradeCourse(course());
    expect(result.courseworkContribution).toBe(38);
    expect(result.requiredFinalPercent).toBe(84);
    expect(result.bestPossiblePercent).toBe(88);
    expect(result.projectedOverallPercent).toBe(73);
    expect(result.targetReachable).toBe(true);
  });

  it('marks unreachable targets and supports full-coursework subjects', () => {
    expect(calculateGradeCourse(course({ targetPercent: 95 })).targetReachable).toBe(false);
    const result = calculateGradeCourse(course({
      componentWeightMode: 'coursework',
      finalExamWeight: 0,
      targetPercent: 35,
      components: [{ id: 'coursework', name: 'Coursework', weight: 100, score: 75, maximum: 100, confirmed: true }],
    }));
    expect(result.requiredFinalPercent).toBeNull();
    expect(result.targetReachable).toBe(true);
  });

  it('includes ungraded coursework in the best possible result', () => {
    const result = calculateGradeCourse(course({ components: [{ id: 'pending', name: 'Assignment', weight: 50, score: null, maximum: 100, confirmed: false }] }));
    expect(result.bestPossiblePercent).toBe(100);
    expect(result.targetReachable).toBe(true);
  });

  it('treats component weights as a breakdown of the coursework portion', () => {
    const result = calculateGradeCourse(course({
      componentWeightMode: 'coursework',
      finalExamWeight: 50,
      projectedFinalPercent: 80,
      components: [
        { id: 'midterm', name: 'Midterm', weight: 20, score: 80, maximum: 100, confirmed: true },
        { id: 'assignment', name: 'Assignment', weight: 64, score: 75, maximum: 100, confirmed: true },
        { id: 'presentation', name: 'Presentation', weight: 16, score: 90, maximum: 100, confirmed: true },
      ],
    }));
    expect(result.courseworkContribution).toBe(39.2);
    expect(result.requiredFinalPercent).toBe(81.6);
    expect(result.projectedOverallPercent).toBe(79.2);
  });

  it('supports plans with every mark pending without treating them as failures', () => {
    const pending = course({
      componentWeightMode: 'coursework',
      projectedFinalPercent: null,
      components: [{ id: 'assignment', name: 'Assignment', weight: 100, score: null, maximum: null, confirmed: false }],
    });
    const result = calculateGradeCourse(pending);
    expect(result.projectedOverallPercent).toBeNull();
    expect(result.projectedGradePoint).toBeNull();
    expect(result.requiredFinalPercent).toBeNull();
    expect(result.bestPossiblePercent).toBe(100);
    expect(calculateGpa([pending])).toBe(0);
  });

  it('automatically uses 100% coursework when the final exam weight is zero', () => {
    const result = calculateGradeCourse(course({
      componentWeightMode: 'coursework',
      finalExamWeight: 0,
      projectedFinalPercent: null,
      components: [{ id: 'coursework', name: 'Coursework', weight: 100, score: 82, maximum: 100, confirmed: true }],
    }));
    expect(result.courseworkContribution).toBe(82);
    expect(result.requiredFinalPercent).toBeNull();
    expect(result.projectedOverallPercent).toBe(82);
  });

  it('automatically gives coursework the remainder of a 60/40 subject split', () => {
    const result = calculateGradeCourse(course({
      componentWeightMode: 'coursework',
      finalExamWeight: 40,
      projectedFinalPercent: 80,
      components: [{ id: 'coursework', name: 'Coursework', weight: 100, score: 50, maximum: 100, confirmed: true }],
    }));
    expect(result.courseworkContribution).toBe(30);
    expect(result.projectedOverallPercent).toBe(62);
  });

  it('enforces the 50% coursework threshold even when the overall mark passes', () => {
    const result = calculateGradeCourse(course({
      componentWeightMode: 'coursework',
      finalExamWeight: 50,
      projectedFinalPercent: 80,
      components: [{ id: 'coursework', name: 'Coursework', weight: 100, score: 45, maximum: 100, confirmed: true }],
    }));
    expect(result.projectedOverallPercent).toBe(62.5);
    expect(result.projectedCourseworkPercent).toBe(45);
    expect(result.courseworkThresholdStatus).toBe('failed');
    expect(result.thresholdFailed).toBe(true);
    expect(result.projectedLetter).toBe('F');
    expect(result.projectedGradePoint).toBe(0);
    expect(result.requiredFinalPercent).toBeNull();
    expect(result.targetReachable).toBe(false);
  });

  it('enforces the 40% final threshold even when the overall mark passes', () => {
    const result = calculateGradeCourse(course({
      componentWeightMode: 'coursework',
      finalExamWeight: 20,
      targetPercent: 50,
      projectedFinalPercent: 35,
      components: [{ id: 'coursework', name: 'Coursework', weight: 100, score: 80, maximum: 100, confirmed: true }],
    }));
    expect(result.projectedOverallPercent).toBe(71);
    expect(result.finalThresholdStatus).toBe('failed');
    expect(result.thresholdFailed).toBe(true);
    expect(result.projectedLetter).toBe('F');
    expect(result.projectedGradePoint).toBe(0);
  });

  it('never recommends a final mark below the 40% pass threshold', () => {
    const result = calculateGradeCourse(course({
      componentWeightMode: 'coursework',
      finalExamWeight: 50,
      targetPercent: 50,
      components: [{ id: 'coursework', name: 'Coursework', weight: 100, score: 100, maximum: 100, confirmed: true }],
    }));
    expect(result.requiredFinalPercent).toBe(40);
  });

  it('does not apply a final threshold to a 100% coursework subject', () => {
    const result = calculateGradeCourse(course({
      componentWeightMode: 'coursework',
      finalExamWeight: 0,
      projectedFinalPercent: null,
      components: [{ id: 'coursework', name: 'Coursework', weight: 100, score: 70, maximum: 100, confirmed: true }],
    }));
    expect(result.courseworkThresholdStatus).toBe('met');
    expect(result.finalThresholdStatus).toBe('not_applicable');
    expect(result.thresholdFailed).toBe(false);
    expect(result.projectedLetter).toBe('B+');
  });

  it('uses expected component scores for projections until actual marks arrive', () => {
    const result = calculateGradeCourse(course({
      componentWeightMode: 'coursework',
      finalExamWeight: 50,
      projectedFinalPercent: 80,
      components: [
        { id: 'assignment', name: 'Assignment', weight: 60, score: null, expectedScore: 75, maximum: 100, confirmed: false },
        { id: 'midterm', name: 'Midterm', weight: 40, score: 90, expectedScore: 70, maximum: 100, confirmed: true },
      ],
    }));
    expect(result.courseworkContribution).toBe(18);
    expect(result.projectedCourseworkContribution).toBe(40.5);
    expect(result.requiredFinalPercent).toBe(79);
    expect(result.projectedOverallPercent).toBe(80.5);
  });

  it('does not calculate a final requirement while any coursework component is still unknown', () => {
    const result = calculateGradeCourse(course({
      componentWeightMode: 'coursework',
      components: [
        { id: 'known', name: 'Known', weight: 50, score: 80, expectedScore: null, maximum: 100, confirmed: true },
        { id: 'unknown', name: 'Unknown', weight: 50, score: null, expectedScore: null, maximum: null, confirmed: false },
      ],
    }));
    expect(result.courseworkContribution).toBe(20);
    expect(result.requiredFinalPercent).toBeNull();
  });

  it('weights GPA and combines prior credits into CGPA', () => {
    const courses = [course({ manualGradePoint: 4 }), course({ id: 'grade-2', creditHours: 2, manualGradePoint: 3 })];
    expect(calculateGpa(courses)).toBe(3.6);
    expect(calculateCgpa(courses, 3.2, 20)).toBe(3.28);
  });

  it('excludes transferred and other ungraded credits from the CGPA divisor', () => {
    expect(calculateCgpaEligibleCredits(85, 39, 2)).toBe(44);
    expect(calculateCgpa([course({ manualGradePoint: 4 })], 3.7947, 85, 39, 2)).toBe(3.8078);
  });
});
