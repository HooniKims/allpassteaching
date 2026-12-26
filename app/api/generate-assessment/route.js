import { z } from 'zod';
import { teachingSourceSchema } from '@/lib/direct-source';
import { assessmentDesignSchema, assessmentOutputSchema } from '@/lib/assessment-schema';
import { assessmentRequestSchema, integratedAssessmentScoreIssue } from '@/lib/assessment-request';
import { generateMaterial } from '@/lib/generate-material';
import { sameStandards } from '@/lib/material-grounding';
import { assessmentMessages, repairAssessmentMessages } from '@/lib/workflow-prompts';
import { assessmentDesignMessages, assessmentStudentSheetMessages, repairAssessmentDesignMessages, repairAssessmentStudentSheetMessages } from '@/lib/assessment-prompts';
import { createAssessmentFallback } from '@/lib/assessment-fallback';
import { upgradeAssessmentStudentSheet } from '@/lib/assessment-student-sheet';
import { integrationEvidenceIssues } from '@/lib/integration-evidence';
import { assessmentRequestFromDesign, assessmentSupplementFrom, extractAssessmentDesign } from '@/lib/assessment-design';

const designRequestSchema = z.object({ phase: z.literal('design').optional(), lessonPlan: teachingSourceSchema, assessmentRequest: assessmentRequestSchema }).superRefine(({ lessonPlan, assessmentRequest }, context) => {
    if (lessonPlan.instructionModel.id !== 'integrated') return;
    const issue = integratedAssessmentScoreIssue(assessmentRequest);
    if (issue) context.addIssue({ code: 'custom', path: ['assessmentRequest', ...issue.path], message: issue.message });
});
const studentSheetRequestSchema = z.object({ phase: z.literal('student-sheet'), lessonPlan: teachingSourceSchema, assessmentDesign: assessmentDesignSchema });

function reconcileTeacherOwnedFields(value, lessonPlan, assessmentRequest) {
    return {
        ...value,
        assessmentName: assessmentRequest.assessmentName,
        subject: lessonPlan.subject,
        totalPoints: assessmentRequest.totalPoints,
        scoring: {
            includeProcessInScore: assessmentRequest.includeProcessInScore,
            processWeightPercent: assessmentRequest.processWeightPercent,
            processTargetPoints: assessmentRequest.includeProcessInScore ? Math.round(assessmentRequest.totalPoints * assessmentRequest.processWeightPercent / 100) : 0,
        },
        visualAnalysisRequired: assessmentRequest.visualAnalysisRequired,
        includeStudentCover: assessmentRequest.includeStudentCover,
        generationSettings: {
            outputTypes: assessmentRequest.outputTypes,
            answerTypes: assessmentRequest.answerTypes,
            stages: assessmentRequest.stages,
            additionalRequirements: assessmentRequest.additionalRequirements,
            assessmentApproachId: assessmentRequest.assessmentApproachId,
        },
        task: { ...value?.task, standards: lessonPlan.standards, product: assessmentRequest.outputTypes.join(', ') },
        ...(value?.cover ? { cover: { ...value.cover, title: `${assessmentRequest.assessmentName} 안내` } } : {}),
    };
}

function integrationIssuesFor(lessonPlan, assessment, includeQuestions) {
    const outcomeCriteria = assessment.rubric.criteria.filter(criterion => criterion.kind === 'outcome');
    const criterionIssues = integrationEvidenceIssues(lessonPlan, outcomeCriteria).map(issue => ({ ...issue, path: ['rubric', 'criteria'] }));
    if (!includeQuestions) return criterionIssues;
    const questions = assessment.studentSheet.document.sections.flatMap(section => section.questions);
    return [...criterionIssues, ...integrationEvidenceIssues(lessonPlan, questions).map(issue => ({ ...issue, path: ['studentSheet', 'document', 'sections'] }))];
}

function issueMessage(issue) {
    return issue.kind === 'disciplinary' ? `${issue.subject} 교과의 고유한 수행 증거가 필요합니다.` : '두 교과의 근거를 연결한 통합 수행 증거가 필요합니다.';
}

function changedStandardsIssue() {
    return { success: false, value: {}, outOfScope: true, issues: [
        { path: ['task', 'standards'], message: '선택한 성취기준의 코드와 원문을 그대로 사용하세요.' },
    ] };
}

function parseAssessmentDesign(content, lessonPlan, assessmentRequest) {
    try {
        const rawValue = JSON.parse(content);
        if (rawValue?.task?.standards && !sameStandards(lessonPlan, rawValue.task.standards)) return changedStandardsIssue();
        const value = reconcileEvidenceMap(reconcileTeacherOwnedFields(extractAssessmentDesign(rawValue), lessonPlan, assessmentRequest));
        const parsed = assessmentDesignSchema.safeParse(value);
        if (!parsed.success) return { success: false, value, issues: parsed.error.issues };
        if (JSON.stringify(parsed.data.backwardDesign.teacherIntent) !== JSON.stringify(assessmentRequest.teacherIntent)) return { success: false, value, issues: [{ path: ['backwardDesign', 'teacherIntent'], message: '교사가 입력한 도착점과 증거 질문을 정확히 보존해야 합니다.' }] };
        const outcomeCount = parsed.data.rubric.criteria.filter(criterion => criterion.kind === 'outcome').length;
        const subdivisionIssues = outcomeCount < 2 ? [{ path: ['rubric', 'criteria'], message: '결과 평가영역을 하나로 합치지 말고 개념 이해·탐구 수행·자료 분석/결론처럼 서로 다른 능력별로 최소 2개 이상 세분화해야 합니다. 각 영역의 이름·설명·수준을 이 수업 내용으로 구체적으로 쓰세요.' }] : [];
        const issues = [...teacherContractIssues(parsed.data, assessmentRequest), ...integrationIssuesFor(lessonPlan, parsed.data, false).map(issue => ({ path: issue.path, message: issueMessage(issue) })), ...subdivisionIssues];
        return issues.length ? { success: false, value, issues } : { success: true, data: parsed.data };
    } catch (error) {
        return { success: false, value: content, issues: [{ path: [], message: `JSON 파싱 오류: ${error instanceof Error ? error.message : '올바른 JSON이 아닙니다.'}` }] };
    }
}

function parseStudentSheet(content, lessonPlan, design) {
    try {
        const supplement = JSON.parse(content);
        const value = upgradeAssessmentStudentSheet({ ...design, studentSheet: supplement.studentSheet, cover: supplement.cover });
        const parsed = assessmentOutputSchema.safeParse(value);
        if (!parsed.success) return { success: false, value: supplement, issues: parsed.error.issues };
        const issues = integrationIssuesFor(lessonPlan, parsed.data, true).filter(issue => issue.path[0] === 'studentSheet').map(issue => ({ path: issue.path, message: issueMessage(issue) }));
        return issues.length ? { success: false, value: supplement, issues } : { success: true, data: parsed.data };
    } catch (error) {
        return { success: false, value: content, issues: [{ path: [], message: `JSON 파싱 오류: ${error instanceof Error ? error.message : '올바른 JSON이 아닙니다.'}` }] };
    }
}

function reconcileEvidenceMap(value) {
    const standards = value?.task?.standards;
    const criteria = value?.rubric?.criteria;
    if (!Array.isArray(standards) || !Array.isArray(criteria)) return value;
    return {
        ...value,
        backwardDesign: {
            ...value?.backwardDesign,
            evidenceMap: standards.map(standard => {
                const linkedCriteria = criteria.filter(criterion => Array.isArray(criterion?.standardCodes) && criterion.standardCodes.includes(standard.code));
                return {
                    standardCode: standard.code,
                    criterionIds: linkedCriteria.map(criterion => criterion.id),
                    taskEvidenceTypes: [...new Set(linkedCriteria.map(criterion => criterion.evidence))],
                    evidenceTypes: ['결과 증거', '과정 증거'].filter(type => linkedCriteria.some(criterion => (criterion.kind === 'process' ? '과정 증거' : '결과 증거') === type)),
                    scoreBasis: `${linkedCriteria.map(criterion => `${criterion.name} ${criterion.maxPoints}점`).join(', ')} · 수준별 정의 점수`,
                };
            }),
        },
    };
}

function teacherContractIssues(assessment, assessmentRequest) {
    const issues = [];
    const expectedProcessPoints = assessmentRequest.includeProcessInScore ? Math.round(assessmentRequest.totalPoints * assessmentRequest.processWeightPercent / 100) : 0;
    const checks = [
        [assessment.totalPoints === assessmentRequest.totalPoints, ['totalPoints'], '교사가 정한 전체 총점을 바꿀 수 없습니다.'],
        [assessment.rubric.levels.length === assessmentRequest.levelCount, ['rubric', 'levels'], '교사가 정한 성취수준 수를 바꿀 수 없습니다.'],
        [assessment.scoring.includeProcessInScore === assessmentRequest.includeProcessInScore, ['scoring', 'includeProcessInScore'], '교사가 정한 과정 점수 포함 여부를 바꿀 수 없습니다.'],
        [assessment.scoring.processWeightPercent === assessmentRequest.processWeightPercent, ['scoring', 'processWeightPercent'], '교사가 정한 과정 점수 비중을 바꿀 수 없습니다.'],
        [assessment.scoring.processTargetPoints === expectedProcessPoints, ['scoring', 'processTargetPoints'], '과정 목표 점수는 교사 설정에서 계산한 값이어야 합니다.'],
    ];
    checks.forEach(([matches, path, message]) => { if (!matches) issues.push({ path, message }); });
    return issues;
}

function parseAssessment(content, lessonPlan, assessmentRequest) {
    try {
        const rawValue = JSON.parse(content);
        if (rawValue?.task?.standards && !sameStandards(lessonPlan, rawValue.task.standards)) return changedStandardsIssue();
        const teacherOwnedValue = reconcileTeacherOwnedFields(rawValue, lessonPlan, assessmentRequest);
        const value = reconcileEvidenceMap(upgradeAssessmentStudentSheet(teacherOwnedValue));
        const parsed = assessmentOutputSchema.safeParse(value);
        if (!parsed.success) return { success: false, value, issues: parsed.error.issues };
        if (JSON.stringify(parsed.data.backwardDesign.teacherIntent) !== JSON.stringify(assessmentRequest.teacherIntent)) return { success: false, value, issues: [{ path: ['backwardDesign', 'teacherIntent'], message: '교사가 입력한 도착점과 증거 질문을 정확히 보존해야 합니다.' }] };
        const contractIssues = teacherContractIssues(parsed.data, assessmentRequest);
        if (contractIssues.length) return { success: false, value, issues: contractIssues };
        const integrationIssues = integrationIssuesFor(lessonPlan, parsed.data, true);
        if (integrationIssues.length) return { success: false, value, issues: integrationIssues.map(issue => ({
            path: issue.path,
            message: issueMessage(issue),
        })) };
        return { success: true, data: parsed.data };
    } catch (error) {
        return { success: false, value: content, issues: [{ path: [], message: `JSON 파싱 오류: ${error instanceof Error ? error.message : '올바른 JSON이 아닙니다.'}` }] };
    }
}

export async function POST(request) {
    let body;
    try { body = await request.json(); } catch { return Response.json({ code: 'invalid_request', message: '요청 본문이 올바른 JSON이 아닙니다.' }, { status: 400 }); }
    if (body?.phase === 'student-sheet') {
        const parsed = studentSheetRequestSchema.safeParse(body);
        if (!parsed.success) return Response.json({ code: 'invalid_request', issues: parsed.error.issues }, { status: 400 });
        const { lessonPlan, assessmentDesign } = parsed.data;
        if (lessonPlan.subject !== assessmentDesign.subject || !sameStandards(lessonPlan, assessmentDesign.task.standards)) {
            return Response.json({ code: 'invalid_request', message: '수업과 평가 설계의 과목이나 성취기준이 다릅니다. 이번 수업의 평가 설계를 확인해 주세요.' }, { status: 400 });
        }
        return generateMaterial({
            lessonPlan, input: assessmentDesign, label: '학생용 수행평가지', field: 'assessment',
            messages: () => assessmentStudentSheetMessages(lessonPlan, assessmentDesign),
            repair: (invalid, issues) => repairAssessmentStudentSheetMessages(lessonPlan, assessmentDesign, invalid, issues),
            parse: content => parseStudentSheet(content, lessonPlan, assessmentDesign),
            fallback: () => assessmentSupplementFrom(createAssessmentFallback(lessonPlan, assessmentRequestFromDesign(assessmentDesign))),
        });
    }
    const parsed = designRequestSchema.safeParse(body);
    if (!parsed.success) return Response.json({ code: 'invalid_request', issues: parsed.error.issues }, { status: 400 });
    const { lessonPlan, assessmentRequest } = parsed.data;
    const designOnly = body.phase === 'design';
    const messages = designOnly ? assessmentDesignMessages : assessmentMessages;
    const repair = designOnly ? repairAssessmentDesignMessages : repairAssessmentMessages;
    const parse = designOnly ? parseAssessmentDesign : parseAssessment;
    return generateMaterial({
        lessonPlan, input: assessmentRequest,
        label: designOnly ? '수행평가 설계' : '수행평가', field: designOnly ? 'assessmentDesign' : 'assessment',
        messages: () => messages(lessonPlan, assessmentRequest),
        repair: (invalid, issues) => repair(lessonPlan, assessmentRequest, invalid, issues),
        parse: content => parse(content, lessonPlan, assessmentRequest),
        fallback: () => {
            const fallback = createAssessmentFallback(lessonPlan, assessmentRequest);
            return designOnly ? extractAssessmentDesign(fallback) : fallback;
        },
    });
}
