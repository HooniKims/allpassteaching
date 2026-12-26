'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    attachIndividualFiles,
    buildPacketMap,
    inspectCombinedPdf,
    MAX_SUBMISSION_FILES,
    splitCombinedPdf,
} from '@/lib/pdf/student-packets.js';
import { useOperation } from './OperationProvider.jsx';
import { reviseSubmission } from '@/lib/grading-generation.js';
import { useSubmissionFiles } from './SubmissionFileProvider.jsx';
import styles from './IndependentGrading.module.css';

const MODES = Object.freeze({ individual: 'individual', combined: 'combined' });
const MINIMUM_STATUS_MS = 200;

async function keepStatusVisible(startedAt) {
    const remaining = MINIMUM_STATUS_MS - (Date.now() - startedAt);
    if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
}

function yieldToStatusPaint() {
    return new Promise(resolve => setTimeout(resolve, 0));
}

function showProcessing(setBusy, setBusyMessage, message) {
    setBusy(true);
    setBusyMessage(message);
}

function nextSubmissionId() {
    return `submission-${crypto.randomUUID()}`;
}

function submissionForPacket(packet, student, existing, fileName) {
    // A replacement may contain entirely different answers, even with the same file name.
    return reviseSubmission({ gradingRevision: existing?.gradingRevision }, {
        id: existing?.id ?? nextSubmissionId(),
        studentId: student.id,
        studentName: student.name,
        needsStudentLink: false,
        fileName,
        packetPages: packet.packetPages,
        coverPages: packet.coverPages,
        answerPages: packet.answerPages,
        status: 'pending',
        extractedText: '',
        ocrModel: '',
        pageCount: packet.answerPages.length,
        grading: null,
        originalAttached: true,
        originalReviewedAt: null,
        reviewedOriginalRevision: null,
        confirmedElementIds: [],
        originalRevision: (existing?.originalRevision ?? 0) + 1,
        approved: false,
        approvalRevoked: Boolean(existing?.approved || existing?.grading),
        error: '',
    });
}

function mergePackets(current, packets, students, fileName) {
    const next = [...current];
    const runtime = [];
    const studentById = new Map(students.map(student => [student.id, student]));
    const submissionByStudentId = new Map();
    for (const item of current) if (item.studentId) submissionByStudentId.set(item.studentId, item);
    const indexBySubmissionId = new Map(current.map((item, index) => [item.id, index]));
    for (const packet of packets) {
        const student = studentById.get(packet.studentId);
        const submission = submissionForPacket(packet, student, submissionByStudentId.get(packet.studentId), fileName(packet));
        const existingIndex = indexBySubmissionId.get(submission.id) ?? -1;
        if (existingIndex === -1) next.push(submission);
        else next[existingIndex] = submission;
        runtime.push({ id: submission.id, studentId: packet.studentId, packetFile: packet.packetFile, answerFile: packet.answerFile });
    }
    return { next, runtime };
}

function AlertMessage({ message }) {
    const phrase = '올바른 PDF 파일이 아닙니다.';
    if (!message.includes(phrase)) return message;
    const [prefix, suffix] = message.split(phrase);
    return <>{prefix}<span className="nowrap">{phrase}</span>{suffix}</>;
}

function AttachActions({ disabled, onAttach, label, withDraft }) {
    return <div className={styles.buttons}>
        <button type="button" className={withDraft ? 'secondary-button' : ''} disabled={disabled} onClick={() => onAttach(false)}>{label}</button>
        {withDraft && <button type="button" disabled={disabled} onClick={() => onAttach(true)}>PDF 연결하고 OCR·채점 초안 만들기</button>}
    </div>;
}

export function StudentPdfUpload({ students, submissions, onChange, onBusyChange = () => {}, onDraftRequested, disabled = false, independent = false }) {
    const { runOperation, active } = useOperation();
    const files = useSubmissionFiles();
    const [mode, setMode] = useState(MODES.individual);
    const [hasCoverPerStudent, setHasCoverPerStudent] = useState(false);
    const [answerPagesPerStudent, setAnswerPagesPerStudent] = useState(1);
    const [individualDrafts, setIndividualDrafts] = useState([]);
    const [combinedFile, setCombinedFile] = useState(null);
    const [actualPages, setActualPages] = useState(null);
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const [busyMessage, setBusyMessage] = useState('');
    const pickerDisabled = !students.length || busy || active || disabled;
    const combinedLabel = independent ? '답안 번호 순서 합본 PDF' : '명단 순서 합본 PDF';
    const attaching = useRef(false);
    const latest = useRef(null);
    useLayoutEffect(() => {
        latest.current = { students, submissions };
        return () => { latest.current = null; };
    }, [students, submissions]);

    const combinedPreview = useMemo(() => {
        if (!combinedFile || !actualPages || !students.length) return { map: [], error: '' };
        try {
            return { map: buildPacketMap({ students, answerPagesPerStudent, hasCoverPerStudent, actualPages }), error: '' };
        } catch (error) {
            return { map: [], error: error.message };
        }
    }, [actualPages, answerPagesPerStudent, combinedFile, hasCoverPerStudent, students]);

    const switchMode = nextMode => {
        setMode(nextMode);
        setMessage('');
    };
    const chooseIndividual = event => {
        const selected = Array.from(event.target.files ?? []);
        setMessage('');
        if (selected.length > MAX_SUBMISSION_FILES) {
            setMessage(`학생 PDF는 최대 ${MAX_SUBMISSION_FILES}개까지 처리할 수 있습니다.`);
            event.target.value = '';
            return;
        }
        setIndividualDrafts(selected.map((file, index) => ({ key: `${file.name}-${file.size}-${index}`, file, studentId: '' })));
        event.target.value = '';
    };
    const chooseCombined = async event => {
        const selected = event.target.files?.[0] ?? null;
        setMessage('');
        setCombinedFile(null);
        setActualPages(null);
        if (!selected) return;
        const startedAt = Date.now();
        showProcessing(setBusy, setBusyMessage, 'PDF 페이지 확인 중…');
        onBusyChange(true);
        await yieldToStatusPaint();
        try {
            const pages = await runOperation({ kind: 'pdf-inspection', label: '합본 PDF 페이지 확인', phase: 'parsing', cancelable: true, pages: 1 }, async ({ signal }) => {
                const count = await inspectCombinedPdf(selected);
                if (signal.aborted) throw new DOMException('작업 취소', 'AbortError');
                return count;
            });
            if (pages === undefined) return;
            setCombinedFile(selected);
            setActualPages(pages);
        } catch (error) {
            setMessage(error.message);
        } finally {
            await keepStatusVisible(startedAt);
            setBusy(false);
            setBusyMessage('');
            onBusyChange(false);
            event.target.value = '';
        }
    };
    const beginAttachment = studentIds => {
        if (pickerDisabled || attaching.current) return false;
        const replacing = submissions.filter(item => studentIds.includes(item.studentId) && (item.extractedText || item.grading));
        if (replacing.length && !window.confirm(`새 PDF를 연결하면 ${replacing.length}명의 이전 OCR 원문과 채점 결과, 승인이 지워집니다. 교체할까요?`)) return false;
        attaching.current = true;
        return true;
    };
    const applyPackets = (packets, fileName, generationToken, withDraft) => {
        if (!latest.current) return false;
        if (latest.current.students !== students || latest.current.submissions !== submissions) {
            setMessage('PDF를 준비하는 동안 명단이나 제출물이 바뀌었습니다. 연결할 답안을 다시 확인해 주세요.');
            return false;
        }
        const { next, runtime } = mergePackets(submissions, packets, students, fileName);
        if (!files.setMany(runtime, generationToken)) return false;
        onChange(next);
        if (withDraft) onDraftRequested(next.filter(item => runtime.some(entry => entry.id === item.id)));
        return true;
    };
    const attachIndividuals = async withDraft => {
        if (!beginAttachment(individualDrafts.map(item => item.studentId))) return;
        const generationToken = files.beginGeneration();
        const startedAt = Date.now();
        showProcessing(setBusy, setBusyMessage, '학생별 PDF 연결 준비 중…');
        onBusyChange(true);
        setMessage('');
        await yieldToStatusPaint();
        try {
            let successItems = 0; let failureItems = 0;
            const packets = await runOperation({ kind: 'pdf-attach', label: '학생별 PDF 연결', totalItems: individualDrafts.length, phase: 'parsing', cancelable: true, profile: { kind: 'pdf-attach', model: 'pdf-lib', items: individualDrafts.length } }, ({ signal, update }) => attachIndividualFiles(individualDrafts, { students, hasCoverPerStudent }, { signal, onProgress: progress => {
                if (progress.status === 'running') update({ currentItem: { id: individualDrafts[progress.index].studentId, label: `${progress.index + 1}번째 학생 PDF` } });
                else { if (progress.status === 'fulfilled') successItems += 1; else failureItems += 1; update({ successItems, failureItems }); }
            } }));
            if (!packets) return;
            const accepted = applyPackets(packets, packet => individualDrafts.find(item => item.studentId === packet.studentId).file.name, generationToken, withDraft);
            if (accepted) setIndividualDrafts([]);
        } catch (error) {
            setMessage(error.message);
        } finally {
            await keepStatusVisible(startedAt);
            attaching.current = false;
            setBusy(false);
            setBusyMessage('');
            onBusyChange(false);
        }
    };
    const splitCombined = async withDraft => {
        if (!beginAttachment(students.map(item => item.id))) return;
        const generationToken = files.beginGeneration();
        const startedAt = Date.now();
        showProcessing(setBusy, setBusyMessage, '학생별 PDF 묶음 생성 중…');
        onBusyChange(true);
        setMessage('');
        await yieldToStatusPaint();
        try {
            let successItems = 0; let failureItems = 0;
            const packets = await runOperation({ kind: 'pdf-split', label: '합본 PDF 학생별 분리', totalItems: students.length, phase: 'parsing', cancelable: true, profile: { kind: 'pdf-split', model: 'pdf-lib', pages: actualPages, items: students.length } }, ({ signal, update }) => splitCombinedPdf(combinedFile, { students, answerPagesPerStudent, hasCoverPerStudent }, { signal, onProgress: progress => {
                if (progress.status === 'running') update({ currentItem: { id: students[progress.index].id, label: students[progress.index].name } });
                else { if (progress.status === 'fulfilled') successItems += 1; else failureItems += 1; update({ successItems, failureItems }); }
            } }));
            if (!packets) return;
            const accepted = applyPackets(packets, () => combinedFile.name, generationToken, withDraft);
            if (accepted) {
                setCombinedFile(null);
                setActualPages(null);
            }
        } catch (error) {
            setMessage(error.message);
        } finally {
            await keepStatusVisible(startedAt);
            attaching.current = false;
            setBusy(false);
            setBusyMessage('');
            onBusyChange(false);
        }
    };

    return <section className="student-pdf-upload" aria-labelledby="student-pdf-upload-title" aria-busy={busy}>
        <div className="student-pdf-upload__heading">
            <div><h2 id="student-pdf-upload-title">학생 제출 PDF 연결</h2><p>OCR에는 <span className="nowrap">표지를 뺀 답안 PDF만</span> 전송합니다.</p></div>
            <strong>{students.length} / {MAX_SUBMISSION_FILES}명</strong>
        </div>
        {!students.length && <p className="form-alert" role="alert">먼저 공용 학생 명단을 등록해주세요.</p>}
        <fieldset className="pdf-upload-modes" disabled={pickerDisabled}>
            <legend>PDF 입력 방식</legend>
            <label><input type="radio" name="pdf-upload-mode" checked={mode === MODES.individual} onChange={() => switchMode(MODES.individual)}/>학생별 개별 PDF</label>
            <label><input type="radio" name="pdf-upload-mode" checked={mode === MODES.combined} onChange={() => switchMode(MODES.combined)}/>{combinedLabel}</label>
        </fieldset>

        {mode === MODES.individual && <div className="pdf-upload-panel">
            <label className="inline-check pdf-cover-check"><input type="checkbox" disabled={pickerDisabled} checked={hasCoverPerStudent} onChange={event => setHasCoverPerStudent(event.target.checked)}/><span className="pdf-cover-check__copy">각 개별 PDF의 첫 페이지가 <span className="nowrap">이 학생의 수행평가 안내 표지</span></span></label>
            <p className="field-help">개별 PDF의 표지도 원본 확인에는 포함하지만 OCR에서는 제외합니다.</p>
            <label className={`file-picker${pickerDisabled ? ' file-picker--disabled' : ''}`}><span>학생별 PDF <span className="optional">최대 50개 · 각 10MB</span></span><span className="file-picker__button">개별 PDF 선택</span><span className="file-picker__summary">{individualDrafts.length ? `${individualDrafts.length}개 선택됨` : '선택된 파일 없음'}</span><input aria-label="학생별 개별 PDF 파일" type="file" accept="application/pdf,.pdf" multiple disabled={pickerDisabled} onChange={chooseIndividual}/></label>
            {independent && individualDrafts.length > students.length && <p className="form-alert" role="alert">선택한 PDF 수에 맞게 위의 학생 수를 늘려 주세요.</p>}
            {individualDrafts.length > 0 && <div className="individual-pdf-links">{individualDrafts.map((draft, index) => <label key={draft.key}><span>{index + 1}. {draft.file.name}</span>
                <select disabled={pickerDisabled} aria-label={`${draft.file.name} ${independent ? '답안 번호' : '학생 연결'}`} value={draft.studentId} onChange={event => {
                    const studentId = event.target.value;
                    setIndividualDrafts(current => current.map(item => item.key === draft.key ? { ...item, studentId } : item));
                }}><option value="">{independent ? '답안 번호 선택' : '학생 선택'}</option>
                    {students.map(student => <option key={student.id} value={student.id} disabled={individualDrafts.some(item => item !== draft && item.studentId === student.id)}>
                        {independent ? student.name : `${student.grade}학년 ${student.className}반 ${student.number}번 ${student.name}`}
                    </option>)}
                </select>
            </label>)}</div>}
            {individualDrafts.length > 0 && <AttachActions disabled={pickerDisabled || individualDrafts.some(item => !students.some(student => student.id === item.studentId))} onAttach={attachIndividuals} label="학생별 PDF 연결하기" withDraft={Boolean(onDraftRequested)}/>}
        </div>}

        {mode === MODES.combined && <div className="pdf-upload-panel">
            <div className="combined-pdf-settings"><label>학생 1명당 답안 페이지 수<input aria-label="학생 1명당 답안 페이지 수" disabled={pickerDisabled} type="number" min="1" max="300" value={answerPagesPerStudent} onChange={event => setAnswerPagesPerStudent(event.target.value)}/><span className="field-help">안내 표지를 제외한 실제 답안 쪽수입니다.</span></label><label className="inline-check"><input type="checkbox" disabled={pickerDisabled} checked={hasCoverPerStudent} onChange={event => setHasCoverPerStudent(event.target.checked)}/>각 학생 묶음 첫 페이지가 수행평가 안내 표지</label></div>
            <p className="field-help">표지는 웹 원본 확인에 포함하고 OCR·자동 채점에서는 제외합니다.</p>
            <label className={`file-picker${pickerDisabled ? ' file-picker--disabled' : ''}`}><span>{combinedLabel} <span className="optional">최대 100MB · 300쪽</span></span><span className="file-picker__button">합본 PDF 선택</span><span className="file-picker__summary">{combinedFile?.name ?? '선택된 파일 없음'}</span><input aria-label={`${combinedLabel} 파일`} type="file" accept="application/pdf,.pdf" disabled={pickerDisabled} onChange={chooseCombined}/></label>
            {actualPages != null && <p className={combinedPreview.error ? 'form-alert' : 'packet-page-count'} role={combinedPreview.error ? 'alert' : 'status'}>예상 {students.length * (Number(answerPagesPerStudent) + (hasCoverPerStudent ? 1 : 0))}쪽 · 실제 {actualPages}쪽{combinedPreview.error ? ` — ${combinedPreview.error}` : ''}</p>}
            {combinedPreview.map.length > 0 && <ol className="packet-preview">{combinedPreview.map.map((packet, index) => <li key={packet.studentId}>{students[index].name} · 묶음 {packet.packetPages[0]}–{packet.packetPages.at(-1)}쪽 · {packet.coverPages.length ? `표지 ${packet.coverPages[0]}쪽 · ` : '표지 없음 · '}답안 {packet.answerPages[0]}–{packet.answerPages.at(-1)}쪽</li>)}</ol>}
            {combinedPreview.map.length > 0 && <AttachActions disabled={pickerDisabled} onAttach={splitCombined} label="학생별 PDF 묶음 만들기" withDraft={Boolean(onDraftRequested)}/>}
        </div>}
        {busyMessage && <p className="status-line" role="status" aria-live="polite">{busyMessage}</p>}
        {message && <p className="form-alert" role="alert"><AlertMessage message={message}/></p>}
    </section>;
}
