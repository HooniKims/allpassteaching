import { gradingEvidenceRiskIds } from './grading-evidence.js';
import { MAX_OCR_TEXT_LENGTH, storedGradingSchema } from './grading-schema.js';
import { gradingContentIsValid, gradingSourceHash } from './workflow-lineage.js';

export function needsOcr(item) {
    return item.status === 'pending' || item.status === 'ocr_error';
}

export function hasGradingText(item) {
    const length = item.extractedText?.trim().length ?? 0;
    return length >= 20 && length <= MAX_OCR_TEXT_LENGTH;
}

export function hasOcrEvidence(item) {
    const elements = item.elements ?? [];
    return elements.length > 0 && new Set(elements.map(element => element.id)).size === elements.length;
}

export function draftReviewReason(item, visualAnalysisRequired) {
    if (!hasGradingText(item)) return '채점하려면 OCR 원문이 20자 이상, 10만 자 이하여야 합니다. 원본과 대조해 주세요.';
    if (!hasOcrEvidence(item)) {
        return '원본에서 서로 다른 근거 위치를 찾지 못했습니다. PDF를 확인한 뒤 OCR을 다시 시도해 주세요.';
    }
    if (visualAnalysisRequired && item.visualAnalysisStatus !== 'enhanced_used') {
        return '시각 분석 결과가 없어 원본의 수식·그림·도표를 직접 확인해야 합니다.';
    }
    if (item.reviewState === 'teacher_review' || gradingEvidenceRiskIds(item, item.elements).length) {
        return '시각 자료가 있거나 판독이 불확실해 자동 채점을 멈췄습니다. 원본과 OCR 원문을 대조한 뒤 직접 채점을 시작해 주세요.';
    }
    return '';
}

export function ocrResultPatch(body) {
    const { extractedText, elements = [], elementsTruncated = false, ocrModel, ocrMode, pageCount, reviewState,
        autoScoreAllowed, requiresVisualReview, visualAnalysisStatus = 'not_requested', reviewReasons } = body ?? {};
    if (typeof extractedText !== 'string' || !extractedText.trim() || extractedText.length > MAX_OCR_TEXT_LENGTH
        || !Array.isArray(elements) || elements.length > 2000 || elements.some(item => !item?.id || typeof item.text !== 'string'
            || !Number.isInteger(item.page) || item.page < 1 || (item.coordinates != null && !Array.isArray(item.coordinates)))) {
        throw new Error('OCR 원문과 근거를 읽지 못했습니다. PDF를 확인한 뒤 다시 시도해 주세요.');
    }
    return {
        extractedText: extractedText.trim(), elements, elementsTruncated, ocrModel, ocrMode, pageCount, reviewState,
        autoScoreAllowed: reviewState === 'teacher_review' ? false : autoScoreAllowed,
        requiresVisualReview, visualAnalysisStatus, reviewReasons,
        status: 'extracted', error: '', grading: null, sourceHash: '', originalReviewedAt: null,
        reviewedOriginalRevision: null, confirmedElementIds: [],
    };
}

// A draft may have evidence still to be linked by a teacher. Full evidence checks
// run in the review editor and again on the server when the teacher approves.
export function validateGeneratedDraft(assessment, item, body) {
    const parsed = storedGradingSchema.safeParse(body.grading);
    if (!parsed.success) return false;
    const { criteria, originRevision, approvalToken, totalScore, sourceHash } = parsed.data;
    return originRevision === body.gradingRevision && !approvalToken && totalScore === null
        && criteria.length === assessment.rubric.criteria.length
        && criteria.every((criterion, i) => criterion.criterionId === assessment.rubric.criteria[i].id && !criterion.teacherConfirmed)
        && sourceHash === gradingSourceHash(assessment, item.extractedText, item.elements, criteria, item)
        && (criteria.some(criterion => criterion.status === 'teacher_review')
            || gradingContentIsValid(assessment, parsed.data, item.extractedText, item.elements, item));
}
