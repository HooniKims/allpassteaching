'use client';
import { LessonSource } from './LessonSource.jsx';
import { useMemo, useRef, useState } from 'react';
import { assessmentDesignSchema, assessmentOutputSchema } from '@/lib/assessment-schema';
import { assessmentRequestForLesson } from '@/lib/assessment-request';
import { extractAssessmentDesign } from '@/lib/assessment-design';
import { sourceHash } from '@/lib/source-hash';
import { downloadFilename } from '@/lib/download-filename';
import { BackwardDesignForm } from './BackwardDesignForm.jsx';
import { RubricEditor } from './RubricEditor.jsx';
import { AssessmentSheetEditor } from './AssessmentSheetEditor.jsx';
import { AssessmentCoverEditor } from './AssessmentCoverEditor.jsx';
import downloadStyles from './DocumentDownloads.module.css';
import styles from './ResultShortcuts.module.css';
import { OperationBusyError, useOperation } from './OperationProvider.jsx';

async function postGeneration(body, signal) {
    const response = await fetch('/api/generate-assessment', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const responseBody = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(responseBody.message || '수행평가를 생성하지 못했습니다.');
    return responseBody;
}

async function downloadFile(url, value, filename, signal) {
    const response = await fetch(url, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
    if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message || '파일 저장에 실패했습니다.');
    }
    const objectUrl = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(objectUrl);
}

const rubricFormats = [{ id: 'pdf', label: 'PDF' }, { id: 'hwpx', label: 'HWPX' }, { id: 'docx', label: 'DOCX' }, { id: 'xlsx', label: 'Excel' }];
const sheetFormats = [{ id: 'pdf', label: 'PDF' }, { id: 'hwpx', label: 'HWPX' }];

function SaveMenu({ label, formats, onSave, disabled }) {
    const [format, setFormat] = useState(formats[0].id);
    return <div className={`save-menu ${downloadStyles.menu}`}>
        <span className="save-menu__label">{label}</span>
        <button type="button" aria-label={`${label} 한글 파일 만들기`} disabled={disabled} onClick={() => onSave('hwp')}>한글 파일 만들기</button>
        <div className={downloadStyles.formats}>
            <select aria-label={`${label} 저장 형식`} value={format} onChange={event => setFormat(event.target.value)} disabled={disabled}>{formats.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
            <button type="button" className="secondary-button" disabled={disabled} onClick={() => onSave(format)}>저장</button>
        </div>
    </div>;
}

export function AssessmentDesignStage({ lessonPlan, design, value, request, onDesignChange, onRequestChange, onChange }) {
    const { active: operationActive, runOperation } = useOperation();
    const designRef = useRef(null);
    const createRef = useRef(null);
    const resultRef = useRef(null);
    const showSection = ref => {
        ref.current.focus({ preventScroll: true });
        ref.current.scrollIntoView?.({ block: 'start' });
    };
    const [status, setStatus] = useState({ type: 'idle', message: '' });
    const currentSourceHash = sourceHash(lessonPlan);
    const cleanDesign = useMemo(() => design ? extractAssessmentDesign(design) : null, [design]);
    const designValidation = cleanDesign ? assessmentDesignSchema.safeParse(cleanDesign) : null;
    const assessmentValidation = value ? assessmentOutputSchema.safeParse(value) : null;
    const currentDesignHash = cleanDesign ? sourceHash(cleanDesign) : '';
    const completedDesignHash = value ? (value.designHash || sourceHash(extractAssessmentDesign(value))) : '';
    const designChanged = Boolean(value && currentDesignHash && completedDesignHash !== currentDesignHash);
    const stale = Boolean(design && design.sourceHash !== currentSourceHash);
    const sheetOutdated = Boolean(value && value.sourceHash !== currentSourceHash);

    const sheetBlocked = stale || sheetOutdated || designChanged || !assessmentValidation?.success;
    const approved = value?.approved && !sheetBlocked;

    const generateDesign = async () => {
        const nextRequest = assessmentRequestForLesson(lessonPlan, request);
        onRequestChange(nextRequest);
        setStatus({ type: 'loading', message: '수업 내용과 성취기준으로 수행과제와 루브릭 초안을 만들고 있습니다.' });
        try {
            const body = await runOperation({ kind: 'assessment-design-generation', label: '수행평가 설계 초안 생성', phase: 'upstageWaiting', cancelable: true, model: 'configured-generation-model' }, ({ signal }) => postGeneration({ phase: 'design', lessonPlan, assessmentRequest: nextRequest }, signal));
            if (!body) return setStatus({ type: 'idle', message: '' });
            onDesignChange({ ...body.assessmentDesign, sourceHash: currentSourceHash });
            setStatus({ type: 'done', message: 'AI 초안을 만들었습니다. 과제와 루브릭을 고친 뒤 학생용 수행평가지를 만드세요.' });
        } catch (error) {
            if (!(error instanceof OperationBusyError)) setStatus({ type: 'error', message: error.message || '다시 시도해주세요.' });
        }
    };

    const generateStudentSheet = async () => {
        if (!designValidation?.success) return setStatus({ type: 'error', message: '과제, 배점, 성취기준 연결과 수준별 수행 기술을 먼저 확인해주세요.' });
        setStatus({ type: 'loading', message: '교사가 확정한 설계로 학생용 문항과 채점 참고를 만들고 있습니다.' });
        try {
            const body = await runOperation({ kind: 'assessment-sheet-generation', label: '학생용 수행평가지 생성', phase: 'upstageWaiting', cancelable: true, model: 'configured-generation-model' }, ({ signal }) => postGeneration({ phase: 'student-sheet', lessonPlan, assessmentDesign: cleanDesign }, signal));
            if (!body) return setStatus({ type: 'idle', message: '' });
            onChange({ ...body.assessment, sourceHash: currentSourceHash, designHash: currentDesignHash, approved: false });
            setStatus({ type: 'done', message: '학생용 수행평가지를 만들었습니다. 문항과 채점 참고를 확인해주세요.' });
        } catch (error) {
            if (!(error instanceof OperationBusyError)) setStatus({ type: 'error', message: error.message || '다시 시도해주세요.' });
        }
    };

    const updateDesign = next => onDesignChange({ ...next, sourceHash: design.sourceHash });
    const updateAssessment = next => onChange({ ...next, approved: false });
    const exportRubric = async formatId => {
        const format = formatId === 'hwp' ? { id: 'hwp', label: 'HWP' } : rubricFormats.find(item => item.id === formatId);
        if (!format) return;
        const exportValue = { ...value, ...cleanDesign, studentSheet: value.studentSheet, cover: value.cover };
        try { await runOperation({ kind: `rubric-export-${format.id}`, label: `루브릭 ${format.label} 저장`, phase: 'serverWaiting', cancelable: true }, ({ signal }) => downloadFile(`/api/export-rubric/${format.id}`, exportValue, downloadFilename(cleanDesign.assessmentName, '루브릭', format.id), signal)); }
        catch (error) { if (!(error instanceof OperationBusyError)) setStatus({ type: 'error', message: error.message }); }
    };
    const exportAssessment = async (kind, format, label) => {
        try { await runOperation({ kind: 'assessment-export', label: `${label} 저장`, phase: 'serverWaiting', cancelable: true }, ({ signal }) => downloadFile(`/api/export-workflow/${kind}?format=${format}`, value, downloadFilename(value.task.title, label, format), signal)); }
        catch (error) { if (!(error instanceof OperationBusyError)) setStatus({ type: 'error', message: error.message }); }
    };
    const designAction = <div className={design ? styles.regenerate : 'assessment-primary-action'}>
        <div>{!design && <strong>별도 입력 없이 시작할 수 있어요</strong>}
            <p>{design ? '다시 만들면 지금까지 고친 과제와 채점 기준이 새 내용으로 바뀝니다.' : '학생이 할 과제와 제출할 결과물, 채점 기준과 배점을 함께 제안합니다.'}</p></div>
        <button type="button" className={design ? 'secondary-button' : undefined} disabled={operationActive || status.type === 'loading'} onClick={generateDesign}>{design ? 'AI 초안 다시 만들기' : 'AI로 수행평가 초안 만들기'}</button>
    </div>;

    return <section className="workflow-stage workflow-stage--wide assessment-design-flow">
        <header className="workflow-stage__header"><div>
            <p className="eyebrow">3단계 · 수행평가</p>
            <h1>{design ? '과제와 채점 기준을 확인해요' : 'AI 초안을 고쳐서 수행평가지를 만들어요'}</h1>
            <p>{design ? '루브릭은 학생이 해낸 일에 따라 몇 점을 줄지 정한 표예요. 과제와 배점이 맞는지 살펴보세요.' : '수업 주제와 성취기준에 맞춰 만든 과제와 채점 기준을 검토해 주세요.'}</p>
        </div></header>
        {design && <div className={styles.shortcuts} role="group" aria-label="수행평가 바로가기">
            <button type="button" onClick={() => showSection(designRef)}>과제·채점 기준 보기</button>
            {value && !stale && !designChanged && !sheetOutdated
                ? <button type="button" className="secondary-button" onClick={() => showSection(resultRef)}>평가지 저장·확인으로 이동</button>
                : !stale && <button type="button" className="secondary-button" onClick={() => showSection(createRef)}>평가지 만들기로 이동</button>}
        </div>}
        <LessonSource lessonPlan={lessonPlan}/>
        {!design && designAction}
        <details className="assessment-settings"><summary>세부 설정</summary><p>평가 방식이나 총점, 학생이 제출할 결과물의 종류를 바꿀 수 있어요.</p>
            <BackwardDesignForm lessonPlan={lessonPlan} value={request} onChange={onRequestChange}/>
            {design && designAction}
        </details>
        {status.message && <p className={`status-line status-line--${status.type}`} role={status.type === 'error' ? 'alert' : 'status'}>{status.message}</p>}
        {stale && <p className="stale-notice" role="status"><strong>수업 내용이 바뀌기 전에 만든 설계입니다.</strong><span>‘세부 설정’을 열고 아래쪽 ‘AI 초안 다시 만들기’를 눌러 주세요.</span></p>}
        {design && <>
            <div className="assessment-flow-step" ref={designRef} tabIndex={-1} role="group" aria-label="과제와 채점 기준"><span>1</span><div><strong>과제와 채점 기준 검토</strong><p>과제 내용과 항목별 점수를 직접 고칠 수 있어요. {value ? '수정했다면 아래에서 평가지를 다시 만들어 주세요.' : '검토를 마치면 아래에서 학생용 평가지를 만들어 주세요.'}</p></div></div>
            {!designValidation?.success && <p className="form-alert" role="alert">과제, 배점, 성취기준 연결과 수준별 수행 기술을 확인해주세요.</p>}
            <RubricEditor value={design} request={request} onRequestChange={onRequestChange} onChange={updateDesign}/>
            <div className="assessment-primary-action assessment-primary-action--sheet" ref={createRef} tabIndex={-1} role="group" aria-label="학생용 평가지 만들기">
                <div><strong>{value && !sheetBlocked ? '학생용 평가지가 준비됐어요' : '과제와 배점을 확인하셨나요?'}</strong>
                    <p>{value ? '다시 만들면 기존 문항과 교사용 채점 참고가 새 내용으로 바뀝니다.' : '확인한 내용으로 학생이 풀 문항과 교사가 채점할 때 참고할 답안을 만듭니다.'}</p>
                </div>
                <button type="button" className={value && !sheetBlocked ? 'secondary-button' : undefined} disabled={operationActive || stale || !designValidation?.success} onClick={generateStudentSheet}>이 설계로 수행평가지 만들기</button>
            </div>
        </>}
        {value && <section className="assessment-complete-panel" ref={resultRef} tabIndex={-1} aria-label="평가지 저장과 확인">
            <div className="assessment-flow-step"><span>2</span><div><strong>평가지 저장과 채점 준비</strong><p>{approved ? '채점 기준을 확인했습니다. 아래 ‘이 기준으로 답안 채점하기’를 눌러 주세요.' : '학생 문항을 살펴본 뒤 ‘수행평가·루브릭 확인 완료’를 누르면 이 기준으로 답안을 채점할 수 있어요.'}</p></div></div>
            {(designChanged || sheetOutdated) && <p className="form-alert" role="alert">설계가 바뀌었어요. 위의 &lsquo;이 설계로 수행평가지 만들기&rsquo;를 다시 눌러야 저장·확인 완료할 수 있습니다.</p>}
            {!designChanged && !assessmentValidation?.success && <p className="form-alert" role="alert">학생용 문항·채점 참고·표지 내용을 확인해주세요.</p>}
            <details className="assessment-review-editors"><summary>학생 문항·표지 자세히 보고 고치기</summary>
                <AssessmentSheetEditor value={value} onChange={updateAssessment}/>
                {value.includeStudentCover ? <AssessmentCoverEditor value={value} onChange={updateAssessment}/> : <p className="cover-disabled-notice" role="status">학생당 안내 표지를 사용하지 않습니다.</p>}
            </details>
            <div className="assessment-complete-bar">
                <div className={`assessment-complete-bar__saves ${downloadStyles.saves}`} role="group" aria-label="저장">
                    <SaveMenu label="루브릭" formats={rubricFormats} disabled={operationActive || stale || !designValidation?.success} onSave={exportRubric}/>
                    <SaveMenu label="수행평가지" formats={sheetFormats} disabled={operationActive || sheetBlocked} onSave={format => exportAssessment('assessment-sheet', format, '제출용 수행평가지')}/>
                    {value.includeStudentCover && <><SaveMenu label="학생 안내문" formats={sheetFormats} disabled={operationActive || sheetBlocked} onSave={format => exportAssessment('assessment-cover', format, '학생 안내문')}/><SaveMenu label="안내문+평가지 전체" formats={sheetFormats} disabled={operationActive || sheetBlocked} onSave={format => exportAssessment('assessment', format, '안내문과 수행평가지 전체')}/></>}
                </div>
                <div className="assessment-complete-bar__approve">
                    <button type="button" disabled={operationActive || sheetBlocked} onClick={() => onChange({ ...value, approved: !value.approved })}>{approved ? '확인 완료 취소' : '수행평가·루브릭 확인 완료'}</button>
                    {approved ? <p className="approve-hint approve-hint--done">확인 완료됨 · 학생 답안 PDF를 준비해 주세요.</p> : sheetBlocked ? <p className="approve-hint">위 안내를 해결하면 확인 완료를 누를 수 있어요.</p> : <p className="approve-hint">확인 후 학생 답안 PDF를 올려 채점할 수 있어요.</p>}
                </div>
            </div>
        </section>}
    </section>;
}
