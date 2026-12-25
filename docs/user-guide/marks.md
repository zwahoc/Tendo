# Marks

Official overall result history belongs to the selected TARUMT Profile and
remains visible after starting another semester. The current-result section
shows results for the active academic identifier; a latest published result
from an older semester appears in history instead. Grade plans and course
rosters remain semester-specific. This display separation does not modify
reported grades, GPA or CGPA.

Marks combines a local grade planner with read-only official TARUMT result history.
Local projections never replace or modify official records.

![Marks demo workspace](../assets/tendo-marks.png)

## Add a grade plan

Select **Add grade plan** and complete the guided sections:

1. **Course:** choose or enter the course code and confirm its name and credit hours.
2. **Subject weighting:** enter the final-exam weight; coursework is calculated as the remainder.
3. **Target:** choose the subject target and optionally enter an expected final mark.
4. **Coursework breakdown:** add components and their share of the coursework portion.

If the final-exam weight is `0`, coursework contributes 100% of the subject. Otherwise,
coursework components divide the coursework portion—not the entire subject mark.

Example: when coursework is worth 60% of the subject, a component worth 50% of coursework
contributes at most 30 percentage points to the subject total.

## Coursework components

Each component supports:

- a name;
- its percentage of coursework;
- optional actual score;
- optional expected score; and
- optional maximum score.

Pending components can be created before marks are released. Actual scores take precedence
over expected scores. Required-final calculations remain pending until every coursework
component has an actual or expected value instead of treating missing work as zero.

## Grade and threshold calculations

Tendo applies the current documented TARUMT grade bands. It separately checks the
minimum assessment thresholds represented by the local planner:

- at least 50% for the coursework assessment; and
- at least 40% for the final examination when a final exists.

A projected weighted total can therefore fall into a passing numerical band while the
projected subject result remains F because an assessment threshold was missed. Tendo labels
this consequence explicitly rather than presenting an unrealistic final requirement.

Threshold outcomes and repeat/resit language are planning guidance. TARUMT regulations
and published official results remain authoritative.

## What-if final mark

For subjects with a final examination, the slider tests a possible final mark without
overwriting the saved expectation. The card updates projected total, grade, threshold
outcome, GPA contribution, and attainable target information.

## GPA and CGPA

The projected GPA and CGPA remain compact 3D cards, with their labels at the
top left and values at the bottom right. The CGPA baseline form sits beside
them and reflows when the available Marks area narrows, including when Tendo
AI is open. Its inputs and Save baseline stay within the form. Narrow course
cards also reflow their pass-threshold breakdown rather than clipping values.

The grade planner uses course credit hours and grade points to estimate GPA. CGPA carry-forward
settings accept:

- prior CGPA;
- total previously earned credits;
- transferred credits; and
- other ungraded credits, such as pass/fail co-curricular credits.

Transferred and other ungraded credits count toward progress where applicable but are excluded
from the graded-credit divisor. A manual grade-point override is available for exceptional
planning cases and must remain clearly distinguishable from the standard TARUMT scale.

## Official records

The bottom Official record section synchronizes current and overall TARUMT result history.
It preserves reported grades, GPA, CGPA, semester credits, and total earned credits separately
from local projections. Each session can be assigned a persistent local label such as
“Year 2 Semester 1.”

Use **Sync official results** to request a fresh snapshot. If synchronization fails, Tendo
retains the last successful local snapshot when available.

See the [TARUMT grading reference](../reference/tarumt-grading-scale.md) for the applied scale
and documented regulatory boundaries.
