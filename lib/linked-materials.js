import { assessmentRequestForLesson } from './assessment-request.js';
import { extractAssessmentDesign } from './assessment-design.js';
import { recommendWorksheetFormat } from './worksheet-formats.js';
import { sourceHash } from './source-hash.js';

export async function requestDocument(path, payload, field, signal) {
    const response = await fetch('/api/' + path, {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => null);
    signal.throwIfAborted();
    if (!response.ok || !body?.[field]) throw new Error(body?.message || '응답을 확인할 수 없습니다. 다시 시도해 주세요.');
    return body[field];
}

// Retain teacher edits when the lesson changes, but let defaults follow the new source.
export function refreshAssessmentRequest(previous, next, request) {
    if (!previous || !next || previous === next || sourceHash(previous) === sourceHash(next)) return request;
    const defaults = linkedAssessmentRequest(previous);
    const simple = assessmentRequestForLesson(previous);
    const teacherIntent = { ...request.teacherIntent };
    for (const field of Object.keys(teacherIntent)) {
        if (teacherIntent[field] === defaults.teacherIntent[field] || teacherIntent[field] === simple.teacherIntent[field]) teacherIntent[field] = '';
    }
    return {
        ...request, teacherIntent,
        assessmentName: request.assessmentName === defaults.assessmentName ? '' : request.assessmentName,
    };
}

export function linkedAssessmentRequest(plan, worksheet, settings) {
    const request = assessmentRequestForLesson(plan, settings);
    const evidence = plan.assessment?.map(item => item.evidence).filter(Boolean).join(' / ');
    if (!settings?.teacherIntent?.evidenceOfSuccess?.trim() && evidence) {
        request.teacherIntent.evidenceOfSuccess = evidence.slice(0, 5000);
    }
    request.assessmentName = request.assessmentName.slice(0, 300);
    request.teacherIntent.desiredResult = request.teacherIntent.desiredResult.slice(0, 5000);
    // Only the student-facing prompts are relevant, never the answer key.
    if (worksheet && worksheet.sourceHash === sourceHash(plan)) {
        const prompts = worksheet.document.sections.flatMap(section => section.questions.map(item => item.prompt)).filter(Boolean);
        if (prompts.length) request.additionalRequirements = [request.additionalRequirements,
            '학습지에서 연습한 다음 활동을 새 상황에서 적용하도록 과제를 구성한다.',
            ...prompts.slice(0, 8)].filter(Boolean).join('\n').slice(0, 5000);
    }
    return request;
}

export function staleMaterialNotice(hash, { worksheet, design, assessment }) {
    const outdated = item => item && item.sourceHash !== hash;
    const worksheetChanged = outdated(worksheet);
    const assessmentChanged = outdated(design) || outdated(assessment);
    if (!worksheetChanged && !assessmentChanged) return '';
    const documents = worksheetChanged && assessmentChanged ? '학습지와 수행평가를'
        : worksheetChanged ? '학습지를' : '수행평가를';
    return `기존 자료는 그대로 두었습니다. ${documents} 열어 현재 수업에 맞게 다시 만들어 주세요.`;
}

// Commit each validated document separately so a later failure never discards an earlier result.
export async function prepareMaterials({ plan, worksheet, design, assessment, settings, apply }, { signal, update }) {
    const hash = sourceHash(plan);
    signal.throwIfAborted();
    const notice = staleMaterialNotice(hash, { worksheet, design, assessment });
    if (notice) throw new Error(notice);
    const progress = label => {
        signal.throwIfAborted();
        update({ currentItem: { label } });
    };
    if (!worksheet) {
        progress('학습지와 교사용 답안');
        const generated = await requestDocument('generate-worksheet', {
            lessonPlan: plan, selectedFormatId: recommendWorksheetFormat(plan.instructionModel).id,
            generationRequest: { additionalRequirements: '', questionTypes: ['descriptive'] },
        }, 'worksheet', signal);
        worksheet = { ...generated, sourceHash: hash };
        apply({ worksheet });
    }
    if (assessment) return;
    if (!design) {
        progress('수행과제와 채점 기준');
        const assessmentRequest = linkedAssessmentRequest(plan, worksheet, settings);
        const generated = await requestDocument('generate-assessment', {
            phase: 'design', lessonPlan: plan, assessmentRequest,
        }, 'assessmentDesign', signal);
        design = { ...generated, sourceHash: hash };
        apply({ assessmentRequest: { ...assessmentRequest, additionalRequirements: settings?.additionalRequirements ?? '' }, assessmentDesign: design });
    }
    progress('학생용 수행평가지와 채점 참고 자료');
    const assessmentDesign = extractAssessmentDesign(design);
    const sheet = await requestDocument('generate-assessment', {
        phase: 'student-sheet', lessonPlan: plan, assessmentDesign,
    }, 'assessment', signal);
    apply({ assessment: { ...sheet, sourceHash: hash, designHash: sourceHash(assessmentDesign), approved: false } });
}
