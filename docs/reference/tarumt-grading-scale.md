# TARUMT grading and GPA reference

Tendo models the June 2025 TARUMT Examination Regulations for local projections.
Check the current rules for your programme and confirm official results with
the university. This summary covers the assumptions in Tendo's calculator.

Source clauses: 5.3 (thresholds), 5.6 (grading), 5.7 (GPA/CGPA), 5.8 (attempts, repeats and resits), and 5.9 (degree award).

| Grade | Marks | Grade points |
| --- | ---: | ---: |
| A+ | 90–100 | 4.0000 |
| A | 80–89 | 4.0000 |
| A− | 75–79 | 3.6700 |
| B+ | 70–74 | 3.3300 |
| B | 65–69 | 3.0000 |
| B− | 60–64 | 2.6700 |
| C+ | 55–59 | 2.3300 |
| C | 50–54 | 2.0000 |
| F | 0–49 | 0.0000 |

## Applied behavior

- A local course projection uses the band containing its projected overall mark only after the applicable assessment thresholds are met.
- Academic coursework/continuous assessment must reach 50%. A final assessment, when present, must reach 40%.
- Missing either threshold produces an F projection even if the weighted overall mark is 50% or above.
- The final-mark requirement never recommends less than the 40% final-assessment threshold. It remains pending while coursework is unknown and becomes unavailable when completed coursework misses its threshold.
- Grade points are weighted by graded course credit hours for projected GPA and CGPA, with averages retained to four decimal places.
- The default subject target remains 80%, which is the lower boundary for an A.
- A per-course manual grade-point override takes precedence when explicitly entered; otherwise the table above is automatic.
- Exempted courses; Satisfactory (S), Unsatisfactory (U), and valid-absence (I) courses; and Senate-approved exceptional non-bearing courses are excluded from GPA and CGPA.
- Transferred credits and other ungraded/pass-fail credits are therefore kept outside the local CGPA-bearing baseline.
- Official TARUMT grades, GPA, and CGPA are displayed exactly as returned by the API and are never recalculated through this local table.

## Confirmed regulations not yet represented by a local plan

- A course permits at most four attempts.
- For a repeated failed course, the latest repeat grade is used for GPA/CGPA and its credits count only once in cumulative attempted credits.
- A first resit that is passed is capped at C. A failed resit is followed by a repeat.
- Standard resit eligibility requires CGPA of at least 1.5000, a final mark of at least 30, and fulfilled coursework/practical thresholds, subject to Board of Examiners discretion.
- A first-attempt coursework/practical mark from 40 to 49 may receive a make-good attempt; the resulting coursework mark is capped at 50.

Tendo's current local grade route represents an ordinary current course attempt. It does not yet collect attempt history or label a route as repeat/resit, so it must not pretend to replace historical quality points or apply a resit cap. Official result history remains the authority until an explicit attempt-history model is added.

## Award reference

- Bachelor degree: minimum CGPA 2.0000 plus the remaining university requirements.
- Honours Degree with Distinction: CGPA 3.6700-4.0000.
- Honours Degree with Merit: CGPA 2.6700-3.6699.
- Honours Degree: CGPA 2.0000-2.6699.
