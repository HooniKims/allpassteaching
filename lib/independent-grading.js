import { approvedAssessmentSchema, assessmentOutputSchema } from './assessment-schema.js';
import { createAssessmentStudentSheetTemplate } from './assessment-student-sheet.js';
import { scoreLadderIsValid } from './rubric-score.js';
import { sourceHash } from './source-hash.js';

export const LEVEL_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];

export function createIndependentCriterion() {
    // Retain the hidden levels when the teacher changes the level count and changes it back.
    return { name: '', levels: LEVEL_LABELS.map((_, index) => ({ score: String(50 - index * 10), description: '' })) };
}

export function createIndependentGradingDraft() {
    return {
        subject: '', title: '', task: '', visualAnalysisRequired: false, levelCount: 3,
        criteria: [createIndependentCriterion(), createIndependentCriterion()],
    };
}

const standardCode = '교사 작성 기준';

export function prepareIndependentAssessment(draft, confirmed) {
    const title = draft.title.trim();
    const task = draft.task.trim();
    if (!title || !task) return { issue: '과제명과 학생에게 안내한 과제 내용을 입력해 주세요.' };
    if (!Number.isInteger(draft.levelCount) || draft.levelCount < 2 || draft.levelCount > 6) return { issue: '성취 수준은 2~6개로 정해 주세요.' };
    if (draft.criteria.length < 2 || draft.criteria.length > 15) return { issue: '평가영역은 2~15개로 정해 주세요.' };
    const levels = LEVEL_LABELS.slice(0, draft.levelCount).map(label => ({ id: `level-${label}`, label }));
    const criteria = [];
    for (const [index, row] of draft.criteria.entries()) {
        const name = row.name.trim();
        if (!name) return { issue: `${index + 1}번째 평가영역의 이름을 입력해 주세요.` };
        if (criteria.some(item => item.name === name)) return { issue: `‘${name}’ 영역이 두 번 나옵니다. 영역 이름을 구분해 주세요.` };
        const entries = levels.map(({ id }, i) => {
            const value = String(row.levels[i]?.score ?? '').trim();
            return { levelId: id, score: /^\d+$/.test(value) ? Number(value) : NaN, description: row.levels[i]?.description.trim() ?? '' };
        });
        const maxPoints = entries[0].score;
        if (!scoreLadderIsValid(entries, maxPoints) || maxPoints > 1000) {
            return { issue: `‘${name}’의 점수는 A부터 높은 순서로, 겹치지 않게 0 이상의 정수로 입력해 주세요.` };
        }
        const missing = entries.findIndex(item => !item.description);
        if (missing >= 0) return { issue: `‘${name}’의 ${levels[missing].label} 수준에서 확인할 내용을 적어 주세요.` };
        if (new Set(entries.map(item => item.description)).size !== entries.length) {
            return { issue: `‘${name}’의 수준별 기준이 서로 구분되도록 적어 주세요.` };
        }
        criteria.push({
            id: `criterion-${index + 1}`, name, description: name, standardCodes: [standardCode], kind: 'outcome',
            maxPoints, intervalPoints: maxPoints - entries[1].score, evidence: `답안에서 ‘${name}’에 해당하는 부분`, levels: entries,
        });
    }
    const totalPoints = criteria.reduce((sum, item) => sum + item.maxPoints, 0);
    if (totalPoints > 1000) return { issue: '평가영역별 최고점의 합계가 1,000점을 넘습니다. 배점을 조정해 주세요.' };
    if (confirmed !== true) return { issue: '과제와 수준별 기준, 점수를 확인한 뒤 확인란에 체크해 주세요.' };

    // The grading API requires the full assessment contract. Use the teacher's own
    // task as its reference, without claiming a curriculum match or creating a lesson.
    const successCriteria = criteria.map(item => item.name).join(', ');
    const standards = [{ code: standardCode, text: task }];
    const stages = { draft: false, checkpoint: false, revision: false, final: true };
    const answerTypes = draft.visualAnalysisRequired ? ['서술형', '그림·도표'] : ['서술형'];
    const parsed = assessmentOutputSchema.safeParse({
        assessmentName: title, subject: draft.subject.trim() || '교사 지정 과제',
        backwardDesign: {
            teacherIntent: { desiredResult: task, evidenceOfSuccess: successCriteria, growthProcess: '' },
            transferGoal: task, enduringUnderstanding: task, essentialQuestions: [task], knowledge: [title], skills: [successCriteria],
            evidenceMap: [{
                standardCode, taskEvidenceTypes: criteria.map(item => item.evidence), criterionIds: criteria.map(item => item.id),
                evidenceTypes: ['결과 증거'], scoreBasis: criteria.map(item => `${item.name} ${item.maxPoints}점`).join(', '),
            }],
            checkpoints: [
                { id: 'feedback', phase: 'feedback', order: 1, title: '답안 검토', evidence: successCriteria, feedbackPurpose: '원본과 평가 근거를 대조한다.' },
                { id: 'revision', phase: 'revision', order: 2, title: '근거 보완', evidence: successCriteria, feedbackPurpose: '불확실한 근거를 다시 확인한다.' },
            ],
            supportPlan: [{ id: 'review', order: 1, title: '교사 확인', purpose: task, teacherAction: '루브릭과 답안을 대조한다.', studentEvidence: successCriteria }],
            alignmentIssues: [],
        },
        task: {
            title, standards, goal: task, role: '학생', audience: '담당 교사', situation: '교사가 제시한 과제',
            product: '제출한 답안', successCriteria, procedure: [task], conditions: ['교사가 입력한 수준별 기준을 적용한다.'],
            materials: [], cautions: [],
        },
        rubric: { levels, criteria }, totalPoints,
        scoring: { includeProcessInScore: false, processWeightPercent: 0, processTargetPoints: 0 },
        visualAnalysisRequired: draft.visualAnalysisRequired, includeStudentCover: false,
        generationSettings: { outputTypes: ['제출한 답안'], answerTypes, stages, additionalRequirements: '' },
        studentSheet: createAssessmentStudentSheetTemplate({ title, standards, stages, answerTypes, goal: task, successCriteria }),
        cover: { title, sections: [{ id: 'task', type: 'task', label: '과제', content: task, visible: false, order: 1 }] },
    });
    if (!parsed.success) return { issue: '과제와 루브릭의 분량을 확인해 주세요. 전체 내용은 60,000자까지 처리할 수 있습니다.' };
    const assessment = approvedAssessmentSchema.parse({ ...parsed.data, approved: true, sourceHash: sourceHash(parsed.data) });
    return { assessment };
}
