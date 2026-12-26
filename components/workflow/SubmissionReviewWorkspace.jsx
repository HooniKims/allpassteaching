'use client';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { evidenceCoordinatesUsable } from '@/lib/evidence-coordinates.js';
import { GLOBAL_GRADING_RISKS, gradingDecisionMatchesOrigin, gradingEvidenceRiskIds, ocrElementNeedsTeacherReview } from '@/lib/grading-evidence.js';
import { gradingRevisionOf } from '@/lib/grading-generation.js';
import { gradingCanBeFinalized, gradingSourceHash } from '@/lib/workflow-lineage.js';
import { GradingEditor } from './GradingEditor.jsx';
import { PdfEvidenceViewer } from './PdfEvidenceViewer.jsx';

const TABS = [
    { id: 'original', label: '원본 답안' },
    { id: 'ocr', label: 'OCR 결과' },
    { id: 'grading', label: '채점 결과' },
];
const CATEGORY_LABELS = { equation: '수식', chart: '도표', figure: '그림' };
const GLOBAL_RISK_LABELS = {
    [GLOBAL_GRADING_RISKS.elementsTruncated]: 'OCR 요소 일부 생략',
    [GLOBAL_GRADING_RISKS.autoScoreDisabled]: '자동 채점 제한',
    [GLOBAL_GRADING_RISKS.visualAnalysisUnavailable]: '시각 분석 확인 필요',
    [GLOBAL_GRADING_RISKS.visualReviewRequired]: '시각 자료 원본 확인',
};

function elementNeedsReview(element) {
    return ocrElementNeedsTeacherReview(element);
}

function EvidenceChecks({ submission, studentName, confirmedIds, onToggle, onSourceSelect }) {
    const elements = submission.elements ?? [];
    const risky = elements.filter(elementNeedsReview);
    const globalRisks = gradingEvidenceRiskIds(submission).filter(id => GLOBAL_RISK_LABELS[id]);
    return <section className="evidence-checks" aria-label={`${studentName} OCR 근거 확인`}>
        <div className="evidence-checks__heading"><h4>OCR 근거 확인</h4><p>수식·도표·그림과 낮은 신뢰도는 원본을 보고 확인하세요.</p></div>
        {globalRisks.map(id => <label className="evidence-check" key={id}><span><strong>{GLOBAL_RISK_LABELS[id]}</strong><small><span className="review-badge review-badge--warning">교사 확인 필요</span></small></span><input type="checkbox" aria-label={`${studentName} ${GLOBAL_RISK_LABELS[id]} 확인 완료`} checked={confirmedIds.includes(id)} onChange={() => onToggle(id)}/></label>)}
        {risky.map(element => <article className="evidence-check" key={element.id}>
            <button type="button" className="evidence-check__source" onClick={() => onSourceSelect({ elementId: element.id, page: element.page, text: element.text, coordinates: element.coordinates })}>
                <strong>{element.text || `${element.page}쪽 OCR 요소`}</strong>
                <span>{CATEGORY_LABELS[element.category] && <span className="review-badge">{CATEGORY_LABELS[element.category]}</span>}{Number.isFinite(element.confidence) && element.confidence < 0.85 && <span className="review-badge">낮은 신뢰도</span>}{!evidenceCoordinatesUsable(element.coordinates) && <span className="review-badge">원본 위치 연결 안 됨</span>}<span className="review-badge review-badge--warning">교사 확인 필요</span></span>
            </button>
            <label><span className="sr-only">{studentName} {element.id} 근거 확인 완료</span><input type="checkbox" aria-label={`${studentName} ${element.id} 근거 확인 완료`} checked={confirmedIds.includes(element.id)} onChange={() => onToggle(element.id)}/></label>
        </article>)}
        {!risky.length && !globalRisks.length && <p className="evidence-checks__empty">별도 확인이 필요한 시각·저신뢰 근거가 없습니다.</p>}
    </section>;
}

export function requiredEvidenceCheckIds(submission) {
    return gradingEvidenceRiskIds(submission, submission.elements ?? []);
}

export function SubmissionReviewWorkspace({ assessment, submission, studentName, fileUrl, stale, validGrading, onFinalize, onPatch, onApplyApproval = onPatch }) {
    const [activeTab, setActiveTab] = useState('original');
    const [activeSourceRef, setActiveSourceRef] = useState(null);
    const [approvalError, setApprovalError] = useState('');
    const [finalizing, setFinalizing] = useState(false);
    const tabRefs = useRef({});
    const reviewRef = useRef(null);
    const submissionRef = useRef(submission);
    const mountedRef = useRef(true);
    const approvalEpochRef = useRef(0);
    const assessmentEpochRef = useRef(0);
    submissionRef.current = submission;
    useLayoutEffect(() => { assessmentEpochRef.current += 1; }, [assessment]);
    useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; approvalEpochRef.current += 1; };
    }, []);
    const documentKey = `${submission.id}:${submission.studentId}:${submission.originalRevision}:${fileUrl}`;
    const requiredIds = useMemo(() => requiredEvidenceCheckIds(submission), [submission]);
    const confirmedIds = submission.confirmedElementIds ?? [];
    const sourceChecksComplete = requiredIds.every(id => confirmedIds.includes(id));
    const originalAvailable = submission.originalAttached === true && Boolean(fileUrl || submission.file);
    const originalReviewed = originalAvailable && Boolean(submission.originalReviewedAt)
        && submission.reviewedOriginalRevision === submission.originalRevision && !stale;
    const gradingReady = gradingCanBeFinalized(assessment, submission.grading, submission.extractedText, submission.elements, submission);
    const approvalAllowed = !stale && validGrading && gradingReady && originalAvailable && originalReviewed && sourceChecksComplete;
    const selectSource = sourceRef => {
        setActiveSourceRef({ ...sourceRef, ownerKey: documentKey });
        setActiveTab('original');
        requestAnimationFrame(() => {
            const viewport = reviewRef.current?.querySelector('.pdf-page-viewport');
            if (viewport) viewport.focus();
            else tabRefs.current.original?.focus();
        });
    };
    const toggleEvidence = id => {
        const next = confirmedIds.includes(id) ? confirmedIds.filter(value => value !== id) : [...confirmedIds, id];
        onPatch({ confirmedElementIds: next, originalReviewedAt: null, reviewedOriginalRevision: null, approved: false, approvalRevoked: Boolean(submission.approved || submission.approvalRevoked) });
    };
    const editOcr = value => onPatch({ extractedText: value, status: 'extracted', grading: null, originalReviewedAt: null, reviewedOriginalRevision: null, confirmedElementIds: [], approved: false, approvalRevoked: Boolean(submission.approved || submission.grading) });
    const editGrading = patch => {
        // Keep the server-issued original decisions intact. A changed level or
        // evidence is a teacher decision, even when the original OCR was reliable.
        const criteria = patch.grading.criteria.map((criterion, index) => {
            const origin = submission.grading.reviewOrigins?.[index];
            if (!origin || criterion.status !== 'scored' || gradingDecisionMatchesOrigin(criterion, origin)) return criterion;
            return { ...criterion, decisionSource: 'teacher', reviewRequired: true };
        });
        const sourceHash = gradingSourceHash(assessment, patch.extractedText, patch.elements, criteria, patch);
        onPatch({ ...patch, sourceHash, grading: { ...patch.grading, criteria, sourceHash } });
    };
    const toggleApproval = async () => {
        setApprovalError('');
        if (submission.approved) {
            onPatch({ approved: false, status: 'graded', grading: { ...submission.grading, totalScore: null }, approvalRevoked: false });
            return;
        }
        setFinalizing(true);
        const requestRevision = gradingRevisionOf(submission);
        const requestEpoch = approvalEpochRef.current + 1;
        approvalEpochRef.current = requestEpoch;
        const assessmentEpoch = assessmentEpochRef.current;
        try {
            const result = await onFinalize(submission);
            if (!result) return;
            if (!mountedRef.current) return;
            if (approvalEpochRef.current !== requestEpoch || assessmentEpochRef.current !== assessmentEpoch
                || gradingRevisionOf(submissionRef.current) !== requestRevision || result.gradingRevision !== requestRevision) {
                setApprovalError('채점 내용이 변경되어 승인 결과를 적용하지 않았습니다. 현재 내용을 다시 확인해주세요.');
                return;
            }
            onApplyApproval({ grading: result.grading, approved: true, status: 'approved', approvalRevoked: false });
        } catch (error) {
            if (mountedRef.current) setApprovalError(error instanceof Error ? error.message : '채점 승인에 실패했습니다.');
        } finally {
            if (mountedRef.current) setFinalizing(false);
        }
    };
    const moveTab = (event, currentIndex) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1
            : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
        const next = TABS[nextIndex];
        setActiveTab(next.id);
        tabRefs.current[next.id]?.focus();
    };

    return <div className="submission-review" ref={reviewRef}>
        <div className="submission-review-tabs" role="tablist" aria-label={`${studentName} 제출물 검토 보기`}>
            {TABS.map((tab, index) => <button key={tab.id} ref={node => { tabRefs.current[tab.id] = node; }} id={`${submission.id}-${tab.id}-tab`} type="button" role="tab" aria-selected={activeTab === tab.id} aria-controls={`${submission.id}-${tab.id}-panel`} tabIndex={activeTab === tab.id ? 0 : -1} onKeyDown={event => moveTab(event, index)} onClick={() => setActiveTab(tab.id)}>{tab.label}</button>)}
        </div>
        <section id={`${submission.id}-original-panel`} role="tabpanel" aria-labelledby={`${submission.id}-original-tab`} className={`submission-review__panel submission-review__panel--original${activeTab === 'original' ? ' is-active' : ''}`}>
            {fileUrl
                ? <PdfEvidenceViewer fileUrl={fileUrl} studentName={studentName} documentKey={documentKey} answerPages={submission.answerPages} coverPages={submission.coverPages} activeSourceRef={activeSourceRef}/>
                : <div className="pdf-reattach"><p>새로고침으로 원본 파일이 사라졌습니다. <span className="nowrap">OCR·채점 초안은</span> 유지됩니다.</p><a href="#student-pdf-upload-title">원본 PDF 다시 연결하기</a></div>}
        </section>
        <section id={`${submission.id}-ocr-panel`} role="tabpanel" aria-labelledby={`${submission.id}-ocr-tab`} className={`submission-review__panel submission-review__panel--ocr${activeTab === 'ocr' ? ' is-active' : ''}`}>
            <label className="ocr-text-field">OCR 추출 원문<textarea rows="12" value={submission.extractedText} onChange={event => editOcr(event.target.value)}/></label>
            <EvidenceChecks submission={submission} studentName={studentName} confirmedIds={confirmedIds} onToggle={toggleEvidence} onSourceSelect={selectSource}/>
        </section>
        <section id={`${submission.id}-grading-panel`} role="tabpanel" aria-labelledby={`${submission.id}-grading-tab`} className={`submission-review__panel submission-review__panel--grading${activeTab === 'grading' ? ' is-active' : ''}`}>
            <GradingEditor assessment={assessment} submission={submission} onChange={editGrading} onSourceSelect={selectSource}/>
            {!validGrading && <p className="form-alert" role="alert">모든 평가영역은 현재 루브릭 수준과 정확한 점수, 직접 근거, 평가 이유, 피드백을 사용해야 합니다.</p>}
            <div className="original-review-gate">
                {!sourceChecksComplete && <p>교사 확인 필요 근거 {requiredIds.filter(id => !confirmedIds.includes(id)).length}개를 먼저 확인해주세요.</p>}
                {!gradingReady && <p>각 평가영역의 수준을 선택하고 근거·이유·피드백을 확인해주세요.</p>}
                <label><input type="checkbox" aria-label={`${studentName} 원본 답안 확인 완료`} checked={originalReviewed} disabled={!originalAvailable || !validGrading || !sourceChecksComplete} onChange={event => onPatch({ originalReviewedAt: event.target.checked ? new Date().toISOString() : null, reviewedOriginalRevision: event.target.checked ? submission.originalRevision : null, approved: false })}/>{studentName} 원본 답안 확인 완료</label>
            </div>
            {approvalError && <p className="form-alert" role="alert">{approvalError}</p>}
            <div className="approval-actions"><p>AI 채점은 초안입니다. 현재 원본과 <span className="nowrap">모든 근거를 확인한 뒤</span> 승인해주세요.</p><button type="button" disabled={finalizing || (!submission.approved && !approvalAllowed)} className={submission.approved ? 'secondary-button' : ''} onClick={toggleApproval}>{submission.approved ? '승인 취소' : finalizing ? '확정 점수 계산 중…' : `${studentName} 채점 승인`}</button></div>
        </section>
    </div>;
}
