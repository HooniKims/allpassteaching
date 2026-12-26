'use client';
import { useMemo, useRef, useState } from 'react';
import { recommendWorksheetFormat, worksheetFormatById, worksheetFormats } from '@/lib/worksheet-formats';
import { worksheetQuestionTypes } from '@/lib/worksheet-schema';
import { sourceHash } from '@/lib/source-hash';
import { downloadFilename } from '@/lib/download-filename';
import { LessonSource } from './LessonSource.jsx';
import { WorksheetEditor } from './WorksheetEditor.jsx';
import { DocumentDownloads } from './DocumentDownloads.jsx';
import downloadStyles from './DocumentDownloads.module.css';
import styles from './ResultShortcuts.module.css';
import { OperationBusyError, useOperation } from './OperationProvider.jsx';
import { instructionModelTypeLabel, isInstructionDesignFramework } from '@/data/instruction-models';

async function downloadWorkflowFile(kind, format, value, filename, signal) {
    const response = await fetch(`/api/export-workflow/${kind}?format=${format}`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
    const body = response.ok ? await response.blob() : await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || '파일 저장에 실패했습니다. 편집 내용을 확인해주세요.');
    const url = URL.createObjectURL(body);
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
}

function upgradeWorksheet(value, lessonPlan) {
    if (!value) return null;
    const defaultCodes = lessonPlan.standards.map(standard => standard.code);
    return {
        ...value,
        standards: value.standards ?? lessonPlan.standards,
        generationRequest: value.generationRequest ?? { additionalRequirements: '', questionTypes: ['descriptive'] },
        document: {
            ...value.document,
            sections: value.document.sections.map(section => ({
                ...section,
                questions: section.questions.map(question => ({
                    type: 'descriptive',
                    standardCodes: defaultCodes,
                    ...question,
                })),
            })),
        },
    };
}

export function WorksheetStage({ lessonPlan, value, onChange }) {
    const { active: operationActive, runOperation } = useOperation();
    const resultRef = useRef(null);
    const recommended = recommendWorksheetFormat(lessonPlan.instructionModel);
    const designFramework = isInstructionDesignFramework(lessonPlan.instructionModel);
    const instructionModelLabel = instructionModelTypeLabel(lessonPlan.instructionModel);
    const upgradedValue = useMemo(() => upgradeWorksheet(value, lessonPlan), [value, lessonPlan]);
    const [selectedFormatId, setSelectedFormatId] = useState(value?.formatId ?? recommended.id);
    const selectedFormat = worksheetFormatById(selectedFormatId) ?? recommended;
    const [generationRequest, setGenerationRequest] = useState(upgradedValue?.generationRequest ?? { additionalRequirements: '', questionTypes: ['descriptive'] });
    const [status, setStatus] = useState({ type: 'idle', message: '' });
    const currentSourceHash = sourceHash(lessonPlan);
    const stale = Boolean(value && value.sourceHash !== currentSourceHash);
    const toggleType = type => setGenerationRequest(current => ({
        ...current,
        questionTypes: current.questionTypes.includes(type)
            ? current.questionTypes.length === 1 ? current.questionTypes : current.questionTypes.filter(item => item !== type)
            : [...current.questionTypes, type],
    }));
    const generate = async () => {
        setStatus({ type: 'loading', message: `${instructionModelLabel}, 성취기준, 요청한 문항 유형을 분석해 학습지를 만들고 있습니다.` });
        try {
            const body = await runOperation({ kind: 'worksheet-generation', label: '학습지 생성', phase: 'upstageWaiting', cancelable: true, model: 'configured-generation-model' }, async ({ signal }) => {
                const response = await fetch('/api/generate-worksheet', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lessonPlan, selectedFormatId, generationRequest }) });
                const responseBody = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(responseBody.message || '학습지를 생성하지 못했습니다.');
                return responseBody;
            });
            if (!body) { setStatus({ type: 'idle', message: '' }); return; }
            onChange({ ...body.worksheet, sourceHash: currentSourceHash });
            setStatus({ type: 'done', message: '학습지 초안을 만들었습니다. 교사가 내용을 확인하고 수정해주세요.' });
        } catch (error) { if (!(error instanceof OperationBusyError)) setStatus({ type: 'error', message: error.message || '다시 시도해주세요.' }); }
    };
    const download = async (kind, suffix, format) => {
        try {
            const label = kind === 'worksheet-teacher' ? '교사용 학습지와 답안' : '학생용 학습지';
            await runOperation({ kind: 'worksheet-export', label: `${label} ${format.toUpperCase()} 저장`, phase: 'serverWaiting', cancelable: true }, ({ signal }) => downloadWorkflowFile(kind, format, upgradedValue, downloadFilename(upgradedValue.document.title, suffix, format), signal));
        } catch (error) { if (!(error instanceof OperationBusyError)) setStatus({ type: 'error', message: error.message }); }
    };
    const settings = <section className="worksheet-request" aria-label="학습지 생성 설정">
            <div className="worksheet-request__grid">
                <div className="worksheet-format-field"><label><span>학습지 형식</span><select aria-label="학습지 형식" value={selectedFormatId} onChange={event => setSelectedFormatId(event.target.value)}>{worksheetFormats.map(format => <option key={format.id} value={format.id}>{format.name}</option>)}</select></label><section className="worksheet-format-guidance" aria-label="선택한 학습지 형식 안내" aria-live="polite"><p><strong>선택한 형식은 이렇게 써요</strong><span>{selectedFormat.easyDescription}</span></p><p><strong>현재 추천</strong><span>{recommended.name}</span></p><p><strong>추천 기준</strong><span>선택한 {instructionModelLabel}과 연결해 둔 기본 형식입니다. 성취기준과 추가 요구사항은 생성 내용에 반영하지만, 현재 추천을 바꾸지는 않습니다.</span></p></section></div>
                <label>학습지 추가 요구사항<textarea aria-label="학습지 추가 요구사항" rows="4" value={generationRequest.additionalRequirements} onChange={event => setGenerationRequest(current => ({ ...current, additionalRequirements: event.target.value }))} placeholder="예: 그래프 해석 근거 문항을 넣어 주세요."/></label>
            </div>
            <fieldset className="question-type-picker"><legend>포함할 문항 유형</legend><p>필요한 유형을 하나 이상 선택하세요. AI 생성 후에도 유형과 내용을 바꿀 수 있습니다.</p><div>{worksheetQuestionTypes.map(type => <label key={type.id}><input type="checkbox" checked={generationRequest.questionTypes.includes(type.id)} onChange={() => toggleType(type.id)}/><span>{type.label}</span></label>)}</div></fieldset>
            {value && <p className={styles.hint}>다시 만들면 지금까지 고친 문항과 예시 답안이 새 내용으로 바뀝니다.</p>}
            <button type="button" className={value ? 'secondary-button' : undefined} disabled={status.type === 'loading' || operationActive} onClick={generate}>{value ? '요청 내용으로 다시 생성' : '학습지 생성하기'}</button>
        </section>;

    return <section className="workflow-stage workflow-stage--wide">
        <header className="workflow-stage__header"><div>
            <p className="eyebrow">2단계 · 학습지</p>
            <h1>{designFramework ? '설계 틀과 학습 활동에 맞는 학습지를 만들어요' : '수업 흐름에 맞는 학습지를 만들어요'}</h1>
            <p>{upgradedValue ? '학생용에는 문제만, 교사용에는 예시 답안도 담겨요. 미리보기 아래에서 문항과 답안을 고칠 수 있어요.'
                : designFramework ? '설계 점검의 의도와 실제 학생 활동, 성취기준을 학생이 직접 기록할 문항으로 구성합니다.' : '수업 모형에 맞는 형식을 골라 두었어요. 필요한 문항 유형을 선택하고 학습지를 만들어 보세요.'}</p>
        </div></header>
        {upgradedValue && <div className={styles.shortcuts}>
            <button type="button" onClick={() => {
                resultRef.current.focus({ preventScroll: true });
                resultRef.current.scrollIntoView?.({ block: 'start' });
            }}>학생용·교사용 학습지 보기</button>
        </div>}
        {lessonPlan.sourceKind === 'direct' && <LessonSource lessonPlan={lessonPlan}/>}
        {upgradedValue ? <details className={styles.settings}>
            <summary>형식과 문항 유형을 바꿔 다시 만들기</summary>
            {settings}
        </details> : settings}
        {stale && <p className="stale-notice" role="status"><strong>{lessonPlan.sourceKind === 'direct' ? '이전 주제와 성취기준으로 만든 학습지입니다.' : '이전 지도안으로 생성됨'}</strong><span>지금까지 편집한 내용은 그대로 남아 있습니다. 바뀐 수업 내용으로 다시 만들 수 있습니다.</span></p>}
        {status.message && <p className={`status-line status-line--${status.type}`} role={status.type === 'error' ? 'alert' : 'status'}>{status.message}</p>}
        {upgradedValue && <>
            <div className="stage-document-head" ref={resultRef} tabIndex={-1} role="group" aria-label="학생용·교사용 학습지 저장">
                <div><span className="status-pill">AI 초안</span><strong>{upgradedValue.formatName}</strong><p>{upgradedValue.selectionReason}</p></div>
                <div className={`stage-document-actions ${downloadStyles.worksheetActions}`}>
                    <DocumentDownloads label="학생용" disabled={operationActive} onSave={format => download('worksheet-student', '학생용', format)}/>
                    <DocumentDownloads label="교사용" disabled={operationActive} onSave={format => download('worksheet-teacher', '교사용-답안', format)}/>
                </div>
            </div>
            <WorksheetEditor value={upgradedValue} onChange={onChange}/>
        </>}
    </section>;
}
