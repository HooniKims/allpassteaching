'use client';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { approvedAssessmentSchema } from '@/lib/assessment-schema.js';
import { draftReviewReason, hasGradingText, hasOcrEvidence, needsOcr, ocrResultPatch, validateGeneratedDraft } from '@/lib/grading-draft.js';
import { gradingRevisionOf, reviseSubmission } from '@/lib/grading-generation.js';
import { canonicalJson } from '@/lib/source-hash.js';
import { gradingContentIsValid, gradingIsCurrent, gradingSourceHash, submissionIsApprovedFor } from '@/lib/workflow-lineage';
import { StudentPdfUpload } from './StudentPdfUpload.jsx';
import { StudentRosterEditor } from './StudentRosterEditor.jsx';
import { useSubmissionFiles } from './SubmissionFileProvider.jsx';
import { SubmissionReviewWorkspace } from './SubmissionReviewWorkspace.jsx';
import { useOperation } from './OperationProvider.jsx';
import { PdfEvidenceViewer } from './PdfEvidenceViewer.jsx';
import styles from './IndependentGrading.module.css';

const EMPTY_COLLECTION = Object.freeze([]);
const nextRequestEpoch = (epochs, id) => {
    const next = (epochs.current.get(id) ?? 0) + 1;
    epochs.current.set(id, next);
    return next;
};

const sameRevision = (item, source) => item?.id === source.id && item.originalRevision === source.originalRevision
    && item.studentId === source.studentId && gradingRevisionOf(item) === gradingRevisionOf(source);
// A fast failure can re-enable a button before the second click of a double-click.
const singleClick = action => event => { if (event.detail <= 1) action(); };

// 근거가 비어 있는 검토 초안과 수업·답안 자체가 바뀐 오래된 채점을 구별한다.
function awaitingTeacherEvidence(assessment, item) {
    const draft = item.grading;
    if (!draft?.reviewOrigins?.some(origin => origin.status === 'teacher_review' && !origin.sourceRefs?.length)
        || draft.totalScore != null || draft.sourceHash !== item.sourceHash) return false;
    return draft.sourceHash === gradingSourceHash(assessment, item.extractedText, item.elements, draft.criteria, item);
}

function ReviewOriginal({ fileUrl, studentName, submission }) {
    const [open, setOpen] = useState(false);
    return <details onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>{studentName} 원본 답안 보기</summary>
        {open && <PdfEvidenceViewer fileUrl={fileUrl} studentName={studentName} documentKey={`${submission.id}:${submission.originalRevision}:${fileUrl}`} answerPages={submission.answerPages} coverPages={submission.coverPages}/>}
    </details>;
}

export function OcrGradingStage({ assessment, students = EMPTY_COLLECTION, submissions, onStudentsChange = () => {}, onDeleteStudent = () => {}, records = EMPTY_COLLECTION, onChange, independent = false, temporary = false }) {
    const { active: operationActive, runBatchOperation, runOperation } = useOperation();
    const files = useSubmissionFiles();
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const [fileBusy, setFileBusy] = useState(false);
    const batchRunning = useRef(false);
    const requestedDraft = useRef(null);
    const latestSubmissions = useRef(submissions);
    const contextKey = useMemo(() => canonicalJson([assessment, students]), [assessment, students]);
    const approved = useMemo(() => !assessment?.requiresAssessmentRegeneration && approvedAssessmentSchema.safeParse(assessment).success, [assessment]);
    const disabled = busy || fileBusy || operationActive;
    const attached = item => item.originalAttached === true && Boolean(files.has(item.id) || item.file);
    const nameOf = item => students.find(student => student.id === item.studentId)?.name || item.studentName;
    const visualAnalysisRequired = assessment?.visualAnalysisRequired === true;
    const visualAnalysisRequiredRef = useRef(visualAnalysisRequired);
    const assessmentEpochRef = useRef(0);
    const gradingRequestEpochs = useRef(new Map());
    const ocrRequestEpochs = useRef(new Map());
    const mountedRef = useRef(true);
    useLayoutEffect(() => { latestSubmissions.current = submissions; }, [submissions]);
    useLayoutEffect(() => {
        visualAnalysisRequiredRef.current = visualAnalysisRequired;
        assessmentEpochRef.current += 1;
    }, [contextKey, visualAnalysisRequired]);
    useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);
    useEffect(() => {
        const detached = submissions.filter(item => item.originalAttached !== false && !files.has(item.id) && !item.file);
        if (!detached.length) return;
        const detachedIds = new Set(detached.map(item => item.id));
        onChange(current => current.map(item => detachedIds.has(item.id) ? reviseSubmission(item, { status: item.grading ? 'graded' : item.extractedText ? 'extracted' : 'pending', originalAttached: false, originalReviewedAt: null, reviewedOriginalRevision: null, approvalRevoked: Boolean(item.approved || item.grading) }) : item));
    }, [files.has, files.revision, onChange, submissions]);
    useEffect(() => {
        const invalidated = submissions.filter(item => item.grading && ((item.originalReviewedAt && !gradingIsCurrent(assessment, item)) || (item.approved && !submissionIsApprovedFor(assessment, item))));
        if (!invalidated.length) return;
        const ids = new Set(invalidated.map(item => item.id));
        onChange(current => current.map(item => ids.has(item.id) ? reviseSubmission(item, { status: item.grading ? 'graded' : item.status, grading: item.grading ? { ...item.grading, totalScore: null } : item.grading, originalReviewedAt: null, reviewedOriginalRevision: null, approvalRevoked: true }) : item));
    }, [assessment, onChange, submissions]);
    const updateOne = (id, patch) => onChange(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
    const reviseOne = (id, patch) => onChange(current => current.map(item => item.id === id ? reviseSubmission(item, patch) : item));
    const readAnswer = async (item, signal, epoch) => {
        const requestEpoch = nextRequestEpoch(ocrRequestEpochs, item.id);
        const requestIsCurrent = current => ocrRequestEpochs.current.get(item.id) === requestEpoch && sameRevision(current, item);
        const apply = change => onChange(current => current.map(row => {
            if (row.id !== item.id || ocrRequestEpochs.current.get(row.id) !== requestEpoch) return row;
            if (requestIsCurrent(row)) return change(row);
            return row.status === 'extracting' ? { ...row, status: 'pending' } : row;
        }));
        apply(row => ({ ...row, status: 'extracting', error: '' }));
        try {
            const answerFile = files.get(item.id)?.answerFile ?? item.file;
            if (!answerFile) throw new Error('원본 PDF를 다시 연결해 주세요.');
            const form = new FormData();
            form.set('document', answerFile, 'answer.pdf');
            form.set('visualAnalysis', String(visualAnalysisRequired));
            const response = await fetch('/api/ocr', { method: 'POST', body: form, signal });
            const body = await response.json().catch(() => null);
            if (!mountedRef.current) return;
            if (signal.aborted) throw new Error('OCR을 취소했습니다.');
            if (visualAnalysisRequiredRef.current !== visualAnalysisRequired) throw new Error('수행평가의 시각 분석 설정이 변경되었습니다. 현재 설정으로 OCR을 다시 시도해주세요.');
            if (epoch !== assessmentEpochRef.current) throw new Error('평가나 명단이 바뀌었습니다. 확인한 뒤 다시 시도해 주세요.');
            // 호스팅 서버가 앱에 전달하기 전에 큰 요청을 거절하면 JSON 본문이 없을 수 있다.
            if (response.status === 413) throw new Error('답안 PDF가 너무 커서 전송하지 못했습니다. 이 학생의 PDF를 4MB 이하로 줄인 뒤 ‘학생별 개별 PDF’에서 다시 연결해 주세요.');
            if (!body) throw new Error('답안 읽기 결과를 받지 못했습니다. 잠시 후 다시 시도해 주세요. 파일이 크면 학생별 PDF를 4MB 이하로 줄여 다시 연결해 주세요.');
            if (!response.ok) throw new Error(body.message || 'OCR 처리에 실패했습니다.');
            const latest = latestSubmissions.current.find(row => row.id === item.id);
            if (!latest) return;
            if (!requestIsCurrent(latest) || !attached(latest)) throw new Error('답안이 바뀌어 OCR 결과를 적용하지 않았습니다.');
            const patch = ocrResultPatch(body);
            apply(row => reviseSubmission(row, patch));
            // React may batch these updates. Pass the exact new revision directly to grading.
            return reviseSubmission(latest, patch);
        } catch (error) {
            if (!mountedRef.current) return;
            apply(row => ({ ...row, status: 'ocr_error', error: signal.aborted ? 'OCR을 취소했습니다. 다시 시도할 수 있습니다.' : error.message || 'OCR 처리에 실패했습니다.' }));
            throw error;
        }
    };
    const grade = async (submission, batchControls = null, automatic = false) => {
        const studentName = nameOf(submission);
        const requestRevision = gradingRevisionOf(submission);
        const requestEpoch = nextRequestEpoch(gradingRequestEpochs, submission.id);
        const assessmentEpoch = assessmentEpochRef.current;
        const requestIsCurrent = item => gradingRequestEpochs.current.get(submission.id) === requestEpoch
            && assessmentEpochRef.current === assessmentEpoch && sameRevision(item, submission);
        const apply = patch => onChange(current => current.map(item => {
            if (item.id !== submission.id || gradingRequestEpochs.current.get(item.id) !== requestEpoch) return item;
            if (requestIsCurrent(item)) return patch(item);
            return item.status === 'grading' ? { ...item, status: item.grading ? 'graded' : 'extracted', error: '채점 중 내용이 변경되어 새 결과를 적용하지 않았습니다. 현재 내용으로 다시 채점해주세요.' } : item;
        }));
        apply(item => ({ ...item, status: 'grading', error: '' }));
        try {
            const request = async signal => {
                const response = await fetch('/api/grade-submission', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
                    assessment, submissionId: submission.id, studentId: submission.studentId ?? null, originalRevision: submission.originalRevision, gradingRevision: requestRevision, studentName, extractedText: submission.extractedText.trim(), elements: submission.elements ?? [],
                    elementsTruncated: submission.elementsTruncated === true, visualAnalysisStatus: submission.visualAnalysisStatus ?? 'not_requested',
                    autoScoreAllowed: submission.autoScoreAllowed !== false,
                    requiresVisualReview: submission.requiresVisualReview === true,
                }) });
                const body = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(body.message || '채점 결과를 만들지 못했습니다.');
                return body;
            };
            const body = batchControls
                ? await request(batchControls.signal)
                : await runOperation({ kind: 'grading', label: `${studentName} 루브릭 채점`, phase: 'upstageWaiting', cancelable: true, model: 'configured-generation-model' }, ({ signal }) => request(signal));
            if (!mountedRef.current) return;
            if (body === undefined || batchControls?.signal.aborted) throw new Error('채점을 취소했습니다. OCR 원문은 유지됩니다.');
            if (body?.gradingRevision !== requestRevision + 1) throw new Error('현재 답안의 채점 결과가 아닙니다. 다시 채점해 주세요.');
            const source = { ...submission, studentName, extractedText: submission.extractedText.trim() };
            if (!Array.isArray(body.grading?.criteria) || (automatic && !validateGeneratedDraft(assessment, source, body))) {
                throw new Error('현재 답안과 루브릭에 맞는 채점 초안을 받지 못했습니다. 다시 채점해 주세요.');
            }
            apply(item => reviseSubmission(item, { studentName, extractedText: source.extractedText, status: 'graded', grading: body.grading, originalReviewedAt: null, reviewedOriginalRevision: null, confirmedElementIds: [], approvalRevoked: false, sourceHash: body.grading.sourceHash, error: '' }));
        } catch (error) {
            if (!mountedRef.current) return;
            apply(item => ({ ...item, status: 'grade_error', error: batchControls?.signal.aborted ? '채점을 취소했습니다. OCR 원문은 유지됩니다.' : error.message || '채점 결과를 만들지 못했습니다.' }));
            if (batchControls) throw error;
        }
    };
    const runBatch = async (targets, kind) => {
        if (disabled || batchRunning.current || !targets.length || (kind === 'draft' && !approved)) return;
        batchRunning.current = true;
        setBusy(true);
        setMessage('');
        const epoch = assessmentEpochRef.current;
        // The operation provider retries failed jobs with the same job objects. Advance
        // just the successful OCR revisions, so a failed grade never resends the PDF.
        const items = targets.map(item => ({
            id: item.id, studentId: item.studentId, label: nameOf(item),
            originalRevision: item.originalRevision, gradingRevision: gradingRevisionOf(item),
        }));
        const label = { ocr: '학생 답안 OCR 분석', grading: '학급 루브릭 일괄 채점', draft: '답안 OCR 및 채점 초안 만들기' }[kind];
        try {
            await runBatchOperation({
                kind, label, items, itemLabel: item => item.label, concurrency: 2, phase: 'upstageWaiting',
                profile: {
                    model: kind === 'grading' ? 'configured-generation-model' : visualAnalysisRequired ? 'document-parse-enhanced' : 'document-parse',
                    pages: targets.reduce((sum, item) => sum + (item.answerPages?.length ?? item.pageCount ?? 0), 0),
                },
            }, async (job, _index, controls) => {
                if (!mountedRef.current || controls.signal.aborted || epoch !== assessmentEpochRef.current) return;
                let item = latestSubmissions.current.find(row => row.id === job.id);
                if (!item || !sameRevision(item, job) || !attached(item) || item.approved) return;
                if (kind === 'ocr' || (kind === 'draft' && needsOcr(item))) {
                    item = await readAnswer(item, controls.signal, epoch);
                    if (!item) return;
                    job.gradingRevision = gradingRevisionOf(item);
                }
                if (kind === 'ocr' || controls.signal.aborted || !mountedRef.current || epoch !== assessmentEpochRef.current) return;
                if (kind === 'draft' && (item.grading || draftReviewReason(item, visualAnalysisRequired))) return;
                if (hasGradingText(item)) await grade(item, controls, kind === 'draft');
            });
        } catch (error) {
            if (mountedRef.current) setMessage(error instanceof Error ? error.message : '작업을 시작하지 못했습니다.');
        } finally {
            batchRunning.current = false;
            if (mountedRef.current) setBusy(false);
        }
    };
    const processOcr = targets => runBatch(targets, 'ocr');
    const ocrTargets = submissions.filter(item => attached(item) && needsOcr(item));
    const gradeTargets = submissions.filter(item => attached(item) && !needsOcr(item) && hasGradingText(item)
        && (!approved || !draftReviewReason(item, visualAnalysisRequired))
        && item.status !== 'grading' && item.status !== 'extracting' && (!item.grading || (!gradingIsCurrent(assessment, item) && !awaitingTeacherEvidence(assessment, item))));
    const draftTargets = approved ? submissions.filter(item => attached(item) && !item.approved && !item.needsStudentLink
        && (needsOcr(item) || (!item.grading && ['extracted', 'grade_error'].includes(item.status) && !draftReviewReason(item, visualAnalysisRequired)))) : [];
    useEffect(() => {
        const requested = requestedDraft.current;
        if (!requested || disabled) return;
        requestedDraft.current = null;
        if (requested.epoch !== assessmentEpochRef.current) {
            setMessage('평가나 명단이 바뀌었습니다. 연결한 PDF를 확인한 뒤 다시 시작해 주세요.');
            return;
        }
        runBatch(draftTargets.filter(item => requested.items.some(source => sameRevision(item, source))), 'draft');
    });
    const finalize = async submission => {
        return runOperation({ kind: 'grading-finalize', label: `${submission.studentName} 채점 승인`, phase: 'serverWaiting', cancelable: true }, async ({ signal }) => {
        const response = await fetch('/api/grade-submission', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
            mode: 'finalize', assessment, submissionId: submission.id, studentId: submission.studentId ?? null, studentName: submission.studentName, gradingRevision: gradingRevisionOf(submission), extractedText: submission.extractedText, elements: submission.elements ?? [],
            elementsTruncated: submission.elementsTruncated === true, grading: submission.grading, originalAttached: submission.originalAttached,
            visualAnalysisStatus: submission.visualAnalysisStatus ?? 'not_requested',
            autoScoreAllowed: submission.autoScoreAllowed !== false, requiresVisualReview: submission.requiresVisualReview === true,
            originalReviewedAt: submission.originalReviewedAt, originalRevision: submission.originalRevision,
            reviewedOriginalRevision: submission.reviewedOriginalRevision, confirmedElementIds: submission.confirmedElementIds ?? [],
        }) });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.message || '현재 원본과 근거를 모두 확인해야 승인할 수 있습니다.');
        return body;
        });
    };
    if (!assessment?.rubric?.criteria || assessment.approved === false || assessment.requiresAssessmentRegeneration) {
        return <section className="workflow-stage"><h1>채점 기준을 먼저 확인해 주세요</h1><p>수행평가에서 과제와 루브릭을 확인하면 채점을 시작할 수 있습니다.</p></section>;
    }
    return <section className="workflow-stage workflow-stage--wide">
        {!independent && <header className="workflow-stage__header"><div>
            <p className="eyebrow">OCR·채점</p><h1>학생 PDF를 읽고 루브릭으로 검토해요</h1>
            <p>{assessment.assessmentName} · {assessment.rubric.criteria.length}개 영역 · 총 {assessment.totalPoints}점</p>
        </div></header>}
        <aside className="ocr-privacy-note">
            <strong>처리 전 확인</strong>
            <span>OCR을 시작하면 답안 PDF를, 채점할 때는 루브릭과 답안 내용을 Upstage에 보냅니다. 이름과 학번 등 개인정보를 먼저 지워 주세요.</span>
            <span>{independent ? '단독 채점에서는 답안 번호를 사용합니다. 원본과 채점 결과는 브라우저 저장소에 남기지 않습니다.'
                : temporary ? '원본 PDF와 학생 명단, OCR·채점·세특은 새로고침하거나 브라우저 탭을 닫으면 사라집니다.'
                    : '원본 PDF는 저장하지 않습니다. 학생 명단과 OCR·채점·세특은 이 브라우저에 저장됩니다. 공용 기기에서는 새 작업 시작으로 지워 주세요.'}</span>
        </aside>
        {!independent && <StudentRosterEditor students={students} submissions={submissions} records={records} onChange={onStudentsChange} onDeleteStudent={onDeleteStudent}/>}
        <StudentPdfUpload students={students} submissions={submissions} onChange={onChange} onBusyChange={setFileBusy} independent={independent} disabled={busy}
            onDraftRequested={approved ? items => { requestedDraft.current = { items, epoch: assessmentEpochRef.current }; } : undefined}/>
        {approved && <p className={styles.hint}>두 명씩 답안을 읽고 채점 초안을 만듭니다. 판독이 불확실하면 교사 확인을 기다립니다. 점수는 교사가 원본과 근거를 확인하고 승인해야 확정됩니다.</p>}
        {(ocrTargets.length > 0 || gradeTargets.length > 1) && <div className={`${styles.buttons} ${styles.batch}`}>
            {ocrTargets.length > 0 && <button type="button" className={approved ? 'secondary-button' : ''} disabled={disabled} onClick={singleClick(() => processOcr(ocrTargets))}>연결한 답안 PDF OCR 시작</button>}
            {gradeTargets.length > 1 && <button type="button" className={ocrTargets.length ? 'secondary-button' : ''} disabled={disabled} onClick={singleClick(() => runBatch(gradeTargets, 'grading'))}>채점 가능한 답안 일괄 채점</button>}
            {draftTargets.length > 0 && ocrTargets.length > 0 && <button type="button" disabled={disabled} onClick={singleClick(() => runBatch(draftTargets, 'draft'))}>OCR·채점 초안 한 번에 만들기 ({draftTargets.length}명)</button>}
        </div>}
        {message && <p className="form-alert" role="alert">{message}</p>}
        <div className="submission-list">{submissions.map((submission, index) => {
            const linkedStudent = students.find(student => student.id === submission.studentId);
            const studentName = linkedStudent?.name || submission.studentName;
            const lineageSubmission = { ...submission, studentName };
            const finalized = submissionIsApprovedFor(assessment, lineageSubmission);
            const reviewSubmission = { ...lineageSubmission, approved: finalized };
            const manual = awaitingTeacherEvidence(assessment, lineageSubmission);
            const stale = Boolean(submission.grading && !manual && !gradingIsCurrent(assessment, lineageSubmission));
            const validGrading = gradingContentIsValid(assessment, submission.grading, submission.extractedText, submission.elements, lineageSubmission);
            const visualStatus = finalized ? 'approved' : submission.status === 'approved' ? 'graded' : submission.status;
            const reading = needsOcr(submission) || submission.status === 'extracting';
            const reviewReason = !reading && !submission.grading && submission.status !== 'grading' && attached(submission)
                ? draftReviewReason(submission, visualAnalysisRequired) : '';
            const fileUrl = files.get(submission.id)?.packetUrl ?? '';
            const status = submission.originalAttached !== true ? '원본 PDF 다시 연결 필요'
                : submission.status === 'pending' ? 'OCR 대기'
                : submission.status === 'extracting' ? 'OCR 처리 중…'
                : submission.status === 'ocr_error' ? 'OCR 다시 시도 필요'
                : submission.status === 'grading' ? '루브릭 채점 중…'
                : submission.status === 'grade_error' ? '채점 다시 시도 필요'
                : submission.status === 'extracted' ? `${submission.pageCount ?? 1}쪽 OCR 완료`
                : stale ? '다시 채점 필요' : manual && !validGrading ? '직접 채점 필요' : finalized ? '교사 승인 완료' : submission.grading ? '채점 검토 필요' : '처리 확인 필요';
            return <article className={`submission-item submission-item--${visualStatus}`} key={submission.id}>
            {!independent && <div className="submission-link-field"><label>{studentName} 명단 연결<select aria-label={`${studentName} 명단 연결`} value={submission.studentId ?? ''} onChange={event => {
                const student = students.find(item => item.id === event.target.value);
                reviseOne(submission.id, { studentId: student?.id ?? null, studentName: student?.name ?? submission.studentName,
                    needsStudentLink: !student, status: submission.grading ? 'graded' : submission.extractedText ? 'extracted' : 'pending',
                    originalReviewedAt: null, reviewedOriginalRevision: null, confirmedElementIds: [] });
            }}><option value="">교사가 직접 연결</option>{students.map(student => <option value={student.id} key={student.id} disabled={submissions.some(item => item.id !== submission.id && item.studentId === student.id)}>{student.grade}학년 {student.className}반 {student.number}번 {student.name}</option>)}</select></label>
                {submission.needsStudentLink !== false && <p>파일명과 학생 이름이 같아도 자동 연결하지 않습니다.</p>}
            </div>}
            <div className="submission-item__head">
                {independent ? <strong>{studentName}</strong> : <label>학생 이름 {index + 1}<input value={studentName} disabled={Boolean(linkedStudent)} onChange={event => reviseOne(submission.id, { studentName: event.target.value })}/></label>}
                <div><strong>{submission.fileName}</strong><span>{status}</span></div>
                <button type="button" className="text-button" onClick={() => { files.remove(submission.id); onChange(current => current.filter(item => item.id !== submission.id)); }}>{studentName} 삭제</button>
            </div>
            {submission.originalAttached !== true && <p className="stale-notice" role="status"><strong>원본 PDF 다시 연결</strong><span>새로고침으로 원본 파일이 사라졌습니다. <span className="nowrap">OCR·채점 초안은</span> 남아 있지만 <span className="nowrap">원본을 다시 연결하기 전에는</span> 승인할 수 없습니다.</span></p>}
            {submission.error && <p className="item-error" role="alert">{submission.error}</p>}
            {submission.status === 'ocr_error' && <a href="#student-pdf-upload-title">학생별 PDF 다시 연결하기</a>}
            {submission.approvalRevoked && !submission.grading && <p className="approval-revoked" role="status">수정되어 교사 승인이 해제되었습니다.</p>}
            {attached(submission) && (submission.status === 'ocr_error' || (reviewReason && (!hasOcrEvidence(submission) || !hasGradingText(submission)))) && <button type="button" className="secondary-button" disabled={disabled} onClick={singleClick(() => processOcr([submission]))}>{studentName} OCR 다시 시도</button>}
            {reviewReason && <div className={styles.review}>
                <div role="status"><strong>교사 확인 필요</strong> {reviewReason}</div>
                {fileUrl && <ReviewOriginal fileUrl={fileUrl} studentName={studentName} submission={submission}/>}
            </div>}
            {!reading && !submission.grading && (submission.extractedText || submission.status === 'extracted') && <label className="ocr-text-field">OCR 추출 원문<textarea rows="9" value={submission.extractedText} onChange={event => reviseOne(submission.id, { extractedText: event.target.value, status: 'extracted', error: '', grading: null, originalReviewedAt: null, reviewedOriginalRevision: null, confirmedElementIds: [], approvalRevoked: Boolean(submission.approvalRevoked) })}/></label>}
            {!reading && attached(submission) && hasGradingText(submission) && (!approved || hasOcrEvidence(submission)) && (!submission.grading || stale) && <button type="button" disabled={submission.status === 'grading' || disabled} onClick={singleClick(() => grade(submission))}>{stale || submission.status === 'grade_error' ? `${studentName} 다시 채점하기` : `${studentName} 채점하기`}</button>}
            {stale && !reading && <p className="stale-notice" role="status"><strong>채점 기준이나 근거 확인 필요</strong><span>원본과 연결한 근거를 확인하고, 과제나 루브릭을 바꿨다면 다시 채점해 주세요.</span></p>}
            {submission.grading && !reading && <SubmissionReviewWorkspace
                assessment={assessment} submission={reviewSubmission} studentName={studentName}
                fileUrl={fileUrl} stale={stale} validGrading={validGrading}
                onFinalize={finalize} onPatch={patch => reviseOne(submission.id, patch)} onApplyApproval={patch => updateOne(submission.id, patch)}/>
            }
        </article>;})}</div>
        {!submissions.length && !independent && <p className="empty-state">학생별 PDF를 명단에 연결하거나 명단 순서대로 합친 PDF를 선택해 주세요.</p>}
    </section>;
}
