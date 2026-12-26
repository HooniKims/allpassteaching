import { z } from 'zod';
import { lessonPlanSchema } from '@/lib/lesson-plan-schema';
import { chatContent, UpstageError } from '@/lib/upstage/client';
import { lessonPlanMessages, repairLessonPlanMessages } from '@/lib/upstage/prompts';
import { labelInstructionModelActivities, validateInstructionModelAlignment, validateIntegrationAlignment } from '@/lib/instruction-model-alignment';
import { TOOL_SEARCH_LIMITS, resolveLessonToolEvidence } from '@/lib/tool-search';
import { instructionModels } from '@/data/instruction-models';
import { lessonContentIssues } from '@/lib/lesson-generation-checks';

const lessonPhases = ['도입', '전개', '정리'];
const generationRequiredFieldsSchema = z.object({
    metadata: z.object({ date: z.string(), period: z.string().default(''), place: z.string(), className: z.string(), teacherName: z.string() }),
    sessions: z.array(z.object({ stages: z.array(z.object({
        teacherActivities: z.array(z.string().trim().min(1)).min(2),
        studentActivities: z.array(z.string().trim().min(1)).min(2),
        materialsAndNotes: z.array(z.string()),
    }).passthrough()) }).passthrough()),
    detailedPlan: z.object({
        teacherIntent: z.string().trim().min(30),
        unitOverview: z.string().trim().min(40),
        unitGoals: z.array(z.string().trim().min(2)).min(2),
        learnerAnalysis: z.string().trim().min(30),
        teachingStrategy: z.string().trim().min(30),
        unitSequence: z.array(z.object({ session: z.string(), topic: z.string(), learningGoal: z.string(), focus: z.string() })).min(3),
        boardPlan: z.array(z.string().trim().min(2)).min(2),
        references: z.array(z.string()),
    }),
}).passthrough();
const selectedStandardSchema = z.object({ code: z.string(), text: z.string(), subject: z.string().default('') });
const emptyToolEvidence = { query: '', source: 'unverified', verified: false, summary: '' };
// 교사가 적은 도구를 검색해 확보한 근거입니다. 검색이 막혀도 지도안 생성은 막지 않으므로 모든 값에 기본값을 둡니다.
const toolEvidenceSchema = z.object({
    query: z.string().default(''),
    source: z.string().default('unverified'),
    verified: z.boolean().default(false),
    summary: z.string().max(TOOL_SEARCH_LIMITS.summary).default(''),
}).default(emptyToolEvidence);
const draftSchema = z.object({
    basics: z.object({ schoolLevel: z.enum(['elementary','middle','high']), grade: z.string(), subject: z.string(), subjectMode: z.enum(['official','custom']).default('official'), displaySubject: z.string().default(''), mappedSubjects: z.array(z.string()).max(3).default([]), lessonType: z.enum(['single','integrated']).default('single'), integrationSubject: z.string().default(''), mode: z.enum(['single','multi']), sessions: z.number().int().min(1).max(10), sessionMinutes: z.number().int().positive().default(40), intent: z.string().min(2), studentNeeds: z.string().default(''), teachingTools: z.string().max(2000).default(''), toolEvidence: toolEvidenceSchema, metadata: z.object({ date: z.string().default(''), period: z.string().default(''), place: z.string().default(''), className: z.string().default(''), teacherName: z.string().default('') }).default({ date: '', period: '', place: '', className: '', teacherName: '' }) }),
    standards: z.array(selectedStandardSchema).min(1).max(10),
    instructionModel: z.object({ id: z.string(), name: z.string(), stages: z.array(z.string()) }).passthrough(),
    integration: z.object({
        primarySubject: z.string().min(1),
        secondarySubject: z.string().min(1),
        primaryStandards: z.array(selectedStandardSchema).min(1),
        secondaryStandards: z.array(selectedStandardSchema).min(1),
    }).optional(),
}).superRefine((value, context) => {
    if (value.instructionModel.id !== 'integrated') return;
    if (!value.integration) {
        context.addIssue({ code: 'custom', path: ['integration'], message: '융합수업은 두 교과와 각 교과 성취기준이 필요합니다.' });
        return;
    }
    const { primarySubject, secondarySubject, primaryStandards, secondaryStandards } = value.integration;
    if (primarySubject === secondarySubject) {
        context.addIssue({ code: 'custom', path: ['integration', 'secondarySubject'], message: '서로 다른 두 교과를 선택해주세요.' });
    }

    const standardSignature = (item, fallbackSubject = '') => `${item.subject || fallbackSubject}:${item.code}:${item.text}`;
    const primarySignatures = primaryStandards.map(item => standardSignature(item, primarySubject));
    const secondarySignatures = secondaryStandards.map(item => standardSignature(item, secondarySubject));
    const combinedSignatures = [...primarySignatures, ...secondarySignatures].sort();
    const requestedSignatures = value.standards.map(item => standardSignature(item)).sort();
    const allPrimaryStandardsMatch = primaryStandards.every(item => !item.subject || item.subject === primarySubject);
    const allSecondaryStandardsMatch = secondaryStandards.every(item => !item.subject || item.subject === secondarySubject);
    if (!allPrimaryStandardsMatch || !allSecondaryStandardsMatch) {
        context.addIssue({ code: 'custom', path: ['integration'], message: '각 성취기준은 선택한 교과에 맞아야 합니다.' });
    }
    if (combinedSignatures.length !== requestedSignatures.length || combinedSignatures.some((signature, index) => signature !== requestedSignatures[index])) {
        context.addIssue({ code: 'custom', path: ['standards'], message: '융합 교과별 성취기준과 전체 성취기준 목록이 일치해야 합니다.' });
    }
});

const standardKey = item => `${item.subject ?? ''}:${item.code}`;

function draftIssues(plan, draft) {
    const issues = [];
    for (const key of ['schoolLevel', 'grade', 'subject']) {
        if (plan[key] !== draft.basics[key]) issues.push({
            path: [key], message: `basics.${key} 문자열을 그대로 복사하세요. 숫자에 학년이나 학교급을 덧붙이지 마세요.`,
        });
    }
    for (const key of ['id', 'name']) {
        if (plan.instructionModel[key] !== draft.instructionModel[key]) issues.push({
            path: ['instructionModel', key], message: `처음 요청한 instructionModel.${key} 값을 띄어쓰기까지 같게 복사하세요.`,
        });
    }
    const selectedStandards = new Map(draft.standards.map(item => [standardKey(item), item.text]));
    const generatedStandards = new Map(plan.standards.map(item => [standardKey(item), item.text]));
    const standardsMatch = plan.standards.length === draft.standards.length && generatedStandards.size === selectedStandards.size && draft.standards.every(item => generatedStandards.get(standardKey(item)) === item.text);
    if (!standardsMatch) issues.push({ path: ['standards'], message: '첫 요청의 standards 배열을 그대로 복사하세요. code에 괄호를 붙이거나 text의 문장 부호, 띄어쓰기, subject를 바꾸지 마세요.' });
    const sessionIds = new Set(plan.sessions.map(session => session.id));
    if (plan.sessions.length !== draft.basics.sessions || sessionIds.size !== plan.sessions.length) {
        issues.push({ path: ['sessions'], message: 'basics.sessions에 지정한 차시 수만큼 서로 다른 id로 작성하세요.' });
    }
    plan.sessions.forEach(({ order, sessionMinutes, stages }, index) => {
        if (order !== index + 1) issues.push({ path: ['sessions', index, 'order'], message: '차시 순서는 1부터 시작해 1씩 늘리세요.' });
        if (sessionMinutes !== draft.basics.sessionMinutes) issues.push({ path: ['sessions', index, 'sessionMinutes'], message: '차시 시간과 단계별 시간의 합을 각각 basics.sessionMinutes에 맞추세요.' });
        if (stages.length !== lessonPhases.length || stages.some((stage, i) => stage.phase !== lessonPhases[i])) {
            issues.push({ path: ['sessions', index, 'stages'], message: '차시마다 도입, 전개, 정리 세 단계만 이 순서로 작성하세요.' });
        }
    });
    return issues;
}

function parsePlan(value, draft) {
    const teacherOwnedValue = { ...value, metadata: draft.basics.metadata };
    const requiredFields = generationRequiredFieldsSchema.safeParse(teacherOwnedValue);
    const parsed = lessonPlanSchema.safeParse(teacherOwnedValue);
    const issues = requiredFields.success ? [] : [...requiredFields.error.issues];
    if (!parsed.success) return { success: false, issues: [...issues, ...parsed.error.issues] };
    const labeledPlan = labelInstructionModelActivities(parsed.data, draft.instructionModel);
    issues.push(...draftIssues(labeledPlan, draft));
    if (labeledPlan.sessions.every(session => session.stages.some(stage => stage.phase === '전개'))) {
        issues.push(...lessonContentIssues(labeledPlan, draft));
    }
    const alignment = validateInstructionModelAlignment(labeledPlan, draft.instructionModel);
    if (!alignment.success) issues.push({ path: ['instructionModel'], message: `선택한 수업 모형 또는 설계 틀의 핵심 요소가 활동과 점검 항목에 드러나지 않습니다: ${alignment.missingStages.join(', ')}`, missingStages: alignment.missingStages });
    if (draft.instructionModel.id === 'integrated') {
        const integrationAlignment = validateIntegrationAlignment(labeledPlan, draft.integration);
        if (!integrationAlignment.success) issues.push({ path: ['integration'], message: `두 교과의 관점, 연결 과정, 공동 산출물이 실제 활동에 충분히 드러나지 않습니다: ${integrationAlignment.missingEvidence.join(', ')}`, missingEvidence: integrationAlignment.missingEvidence });
    }
    if (issues.length) return { success: false, issues };
    return { success: true, data: labeledPlan };
}

function parseGeneratedContent(content, draft) {
    let value;
    try {
        value = JSON.parse(content);
    } catch {
        return { success: false, issues: [{ path: [], message: '올바른 JSON 객체 하나를 반환해 주세요.' }] };
    }
    return parsePlan(value, draft);
}

function generationFailureMessage(issues) {
    // 교사에게는 검사를 통과하지 못한 항목만 알리고 생성 원문은 노출하지 않는다.
    const fields = {
        schoolLevel: '학교급', grade: '학년', subject: '과목', standards: '성취기준',
        instructionModel: '수업 모형', integration: '융합수업 구성', sessions: '차시별 수업 활동',
        detailedPlan: '세안 내용', assessment: '평가 계획', learningGoals: '수업 목표',
    };
    const field = issues.map(issue => fields[issue.path?.[0]]).find(Boolean);
    return field
        ? `다시 작성한 지도안에서도 ‘${field}’ 항목에 문제가 있어 적용하지 않았습니다. 입력한 내용은 그대로 두고 다시 만들 수 있습니다.`
        : '한 번 더 작성했지만 수업 내용과 지도안 형식을 확인하지 못했습니다. 수업 주제와 성취기준을 확인한 뒤 다시 시도해 주세요.';
}

export async function POST(request) {
    let body;
    try {
        body = await request.json();
    } catch {
        return Response.json({ code: 'invalid_request', message: '요청 본문이 올바른 JSON이 아닙니다.' }, { status: 400 });
    }
    const parsed = draftSchema.safeParse(body);
    if (!parsed.success) return Response.json({ code: 'invalid_request', issues: parsed.error.issues }, { status: 400 });
    const model = instructionModels.find(item => item.id === parsed.data.instructionModel.id);
    if (!model) return Response.json({ code: 'invalid_request', message: '수업 모형을 목록에서 다시 선택해 주세요.' }, { status: 400 });
    const primarySubject = parsed.data.basics.displaySubject || parsed.data.basics.subject;
    const draft = {
        ...parsed.data,
        instructionModel: { id: model.id, name: model.name, stages: model.stages },
        standards: parsed.data.standards.map(item => ({ ...item, subject: item.subject || primarySubject })),
    };
    const timeoutMs = draft.basics.sessions > 1 ? 120000 : 60000;
    const deadline = Date.now() + 275_000;
    const promptOptions = { separateStandards: true };
    try {
        draft.basics.toolEvidence = await resolveLessonToolEvidence(draft.basics.teachingTools, draft.basics.toolEvidence);
        const first = await chatContent({ messages: lessonPlanMessages(draft, promptOptions), timeoutMs, deadline });
        let checked = parseGeneratedContent(first, draft);
        if (!checked.success) {
            const repaired = await chatContent({ messages: repairLessonPlanMessages(draft, first, checked.issues, promptOptions), timeoutMs, deadline });
            checked = parseGeneratedContent(repaired, draft);
        }
        if (!checked.success) return Response.json({ code: 'invalid_generation', message: generationFailureMessage(checked.issues) }, { status: 422 });
        return Response.json({ plan: checked.data });
    } catch (error) {
        if (error instanceof UpstageError) return Response.json({ code: error.code, message: error.message }, { status: error.status });
        throw error;
    }
}
