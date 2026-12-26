import { CourseFieldLabel } from '@/components/CourseFieldLabel.jsx';
import { useState } from 'react';
import { normalizeLessonMetadata } from '@/lib/lesson-input';
import { CUSTOM_SUBJECT_VALUE, catalogSubjectsFor, subjectGroupsFor } from '@/lib/subject-options';
import { useOperation } from '@/components/workflow/OperationProvider.jsx';
import { TeachingToolsField } from './TeachingToolsField.jsx';

const gradeOptions = { elementary: ['1','2','3','4','5','6'], middle: ['1','2','3'], high: ['1','2','3'] };

export function LessonBasicsStep({ value, onChange, onNext, onQuick, canBundle, preview, generationError, quickPending }) {
    const [bundle, setBundle] = useState(false);
    const { runOperation } = useOperation();
    const subjectGroups = subjectGroupsFor(value.schoolLevel, value.grade);
    const isIntegrated = value.lessonType === 'integrated';
    const officialValues = subjectGroups.flatMap(group => group.options.map(item => item.value));
    const storedSubject = value.displaySubject || value.subject || '';
    const subjectMode = value.subjectMode === 'custom' || (storedSubject && !officialValues.includes(storedSubject)) ? 'custom' : 'official';
    const selectedSubject = subjectMode === 'custom' ? CUSTOM_SUBJECT_VALUE : storedSubject;
    const [mappingOptions, setMappingOptions] = useState(() => (value.mappedSubjects ?? []).map(subject => ({ subject, reason: '' })));
    const [mappingStatus, setMappingStatus] = useState('idle');
    const [mappingMessage, setMappingMessage] = useState('');
    const [invalidField, setInvalidField] = useState('');
    const field = name => value.error && invalidField === name
        ? { name, 'aria-invalid': true, 'aria-describedby': 'lesson-basics-error' }
        : { name };
    const update = (key, next) => onChange({ ...value, error: '', [key]: next });
    const metadata = normalizeLessonMetadata(value.metadata);
    const updateMetadata = (key, next) => onChange({ ...value, metadata: { ...metadata, [key]: next } });
    const submit = event => {
        event.preventDefault();
        const ask = (name, message) => {
            setInvalidField(name);
            update('error', message);
            event.currentTarget.elements.namedItem(name)?.focus();
        };
        if (!value.schoolLevel) return ask('schoolLevel', '학교급을 선택해 주세요.');
        if (!value.grade) return ask('grade', '학년을 선택하면 과목을 고를 수 있어요.');
        if (subjectMode === 'official' && !value.subject) return ask('subject', isIntegrated ? '주교과를 선택해 주세요.' : '과목을 선택해 주세요.');
        if (isIntegrated && (!value.integrationSubject || value.integrationSubject === value.subject)) {
            return ask('integrationSubject', '주교과와 함께 가르칠 연계 교과를 선택해 주세요.');
        }
        if (value.intent.trim().length < 2) return ask('intent', '수업할 개념이나 학생 활동을 두 글자 이상 적어 주세요.');
        if (subjectMode === 'custom') {
            if (!value.displaySubject?.trim()) return ask('displaySubject', '직접 입력할 과목 이름을 적어 주세요.');
            if (!value.mappedSubjects?.length) return mappingOptions.length
                ? ask('firstMapping', '수업에 연결할 공식 과목을 한 개 이상 선택해 주세요.')
                : ask('mapSubject', '‘관련 공식 과목 찾기’를 눌러 성취기준을 가져올 과목을 확인해 주세요.');
        }
        if (event.nativeEvent.submitter?.value === 'quick' && !isIntegrated) onQuick(canBundle && bundle);
        else onNext();
    };
    const selectSubject = selected => {
        setMappingOptions([]);
        setMappingStatus('idle');
        setMappingMessage('');
        if (selected === CUSTOM_SUBJECT_VALUE) {
            onChange(current => ({ ...current, subjectMode: 'custom', subject: '', displaySubject: '', mappedSubjects: [], integrationSubject: '', error: '' }));
            return;
        }
        onChange(current => ({
            ...current,
            subjectMode: 'official',
            subject: selected,
            displaySubject: selected,
            mappedSubjects: catalogSubjectsFor(current.schoolLevel, current.grade, selected),
            integrationSubject: current.integrationSubject === selected ? '' : current.integrationSubject,
            error: '',
        }));
    };
    const updateCustomSubject = displaySubject => {
        setMappingOptions([]);
        setMappingStatus('idle');
        setMappingMessage('');
        onChange({ ...value, subjectMode: 'custom', subject: displaySubject, displaySubject, mappedSubjects: [], error: '' });
    };
    const mapSubject = async () => {
        setMappingStatus('loading');
        setMappingMessage('');
        try {
            const result = await runOperation({ kind: 'subject-mapping', label: '관련 공식 과목 찾기', phase: 'upstageWaiting', cancelable: true, model: 'configured-generation-model' }, async ({ signal }) => {
            const response = await fetch('/api/map-subject', {
                method: 'POST',
                signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    schoolLevel: value.schoolLevel,
                    gradeBand: value.schoolLevel === 'elementary' ? Number(value.grade) <= 2 ? '1-2' : Number(value.grade) <= 4 ? '3-4' : '5-6' : value.schoolLevel === 'middle' ? '7-9' : '10-12',
                    displaySubject: value.displaySubject,
                    lessonIntent: value.intent,
                }),
            });
            const body = await response.json();
            return { body, ok: response.ok };
            });
            if (!result) { setMappingStatus('idle'); return; }
            const { body, ok } = result;
            if (!ok) {
                const fallback = (body.directCandidates ?? []).map(subject => ({ subject, reason: '공식 과목에서 직접 선택할 수 있습니다.' }));
                setMappingOptions(fallback);
                setMappingStatus('error');
                setMappingMessage(body.message || '관련 과목을 찾지 못했습니다. 공식 과목을 직접 선택해주세요.');
                return;
            }
            setMappingOptions(body.mappings);
            setMappingStatus('done');
            onChange({ ...value, subject: value.displaySubject, displaySubject: value.displaySubject, mappedSubjects: body.mappings.map(item => item.subject), error: '' });
        } catch {
            setMappingStatus('error');
            setMappingMessage('관련 과목을 찾지 못했습니다. 다시 시도해주세요.');
        }
    };
    const toggleMappedSubject = subject => {
        const mappedSubjects = value.mappedSubjects?.includes(subject)
            ? value.mappedSubjects.filter(item => item !== subject)
            : [...(value.mappedSubjects ?? []), subject];
        onChange({ ...value, mappedSubjects, error: '' });
    };
    const selectLessonType = lessonType => onChange(current => ({
        ...current,
        lessonType,
        ...(lessonType === 'integrated' && current.subjectMode === 'custom'
            ? { subjectMode: 'official', subject: '', displaySubject: '', mappedSubjects: [] }
            : {}),
        ...(lessonType === 'single' ? { integrationSubject: '' } : {}),
        error: '',
    }));
    return <form className="basics" inert={quickPending || undefined} onSubmit={submit}>
        <header><h1>어떤 수업을 준비하시나요?</h1><p>{isIntegrated
            ? '두 과목과 수업 내용을 입력하고, 각 과목에서 성취기준을 골라 주세요.'
            : onQuick ? '바로 만들면 성취기준과 수업 모형을 자동으로 골라요. 직접 고르려면 ‘성취기준 찾기’를 누르세요.'
                : '수업 내용을 적고 성취기준과 수업 모형을 직접 골라 주세요.'}</p>
            {preview && <a className="sample-shortcut" href="#lesson-examples">초·중·고 예시 먼저 보기 ↓</a>}
        </header>
        <div className="lesson-desk">
        <div className="lesson-intake">
        <div className="field-grid course-fields">
            <label><CourseFieldLabel icon="school">학교급</CourseFieldLabel><select {...field('schoolLevel')} aria-label="학교급" value={value.schoolLevel} onChange={event => {
                const schoolLevel = event.target.value;
                onChange(current => ({ ...current, schoolLevel, sessionMinutes: undefined, grade: '', subject: '', displaySubject: '', mappedSubjects: [], integrationSubject: '', error: '' }));
            }}><option value="">선택</option><option value="elementary">초등학교</option><option value="middle">중학교</option><option value="high">일반고등학교</option></select></label>
            <label><CourseFieldLabel icon="grade">학년</CourseFieldLabel><select {...field('grade')} aria-label="학년" value={value.grade} disabled={!value.schoolLevel} onChange={event => {
                const grade = event.target.value;
                onChange(current => ({ ...current, grade, subjectMode: 'official', subject: '', displaySubject: '', mappedSubjects: [], integrationSubject: '', error: '' }));
            }}><option value="">선택</option>{(gradeOptions[value.schoolLevel] || []).map(grade => <option key={grade} value={grade}>{grade}학년</option>)}</select></label>
            <label><CourseFieldLabel icon="subject">{isIntegrated ? '주교과' : '과목'}</CourseFieldLabel><select {...field('subject')} aria-label={isIntegrated ? '주교과' : '과목'} value={selectedSubject} disabled={!value.schoolLevel || !value.grade} onChange={event => selectSubject(event.target.value)}><option value="">선택</option>{subjectGroups.map(group => <optgroup key={group.label} label={group.label}>{group.options.filter(item => !isIntegrated || item.value !== CUSTOM_SUBJECT_VALUE).map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</optgroup>)}</select></label>
            {isIntegrated && <label><CourseFieldLabel icon="subject">연계 교과</CourseFieldLabel><select {...field('integrationSubject')} aria-label="연계 교과" value={value.integrationSubject ?? ''} disabled={!value.schoolLevel || !value.grade || subjectMode !== 'official' || !value.subject} onChange={event => update('integrationSubject', event.target.value)}><option value="">선택</option>{subjectGroups.map(group => <optgroup key={group.label} label={group.label}>{group.options.filter(item => item.value !== CUSTOM_SUBJECT_VALUE && item.value !== value.subject).map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</optgroup>)}</select></label>}
        </div>
        {value.error && <p className="form-alert" id="lesson-basics-error" role="alert">{value.error}</p>}
        <label>수업할 개념 및 내용<textarea {...field('intent')} aria-label="수업할 개념 및 내용" rows="3" value={value.intent} onChange={event => update('intent', event.target.value)} placeholder="예: 식물이 자라는 데 필요한 조건을 예상하고 실험으로 확인한다."/></label>
        {subjectMode === 'custom' && <section className="subject-mapping" aria-label="관련 공식 과목 확인">
            <label>직접 입력 과목<input {...field('displaySubject')} aria-label="직접 입력 과목" maxLength={100} value={value.displaySubject ?? ''} disabled={!value.schoolLevel} onChange={event => updateCustomSubject(event.target.value)} placeholder="예: 환경, 미디어 리터러시"/></label>
            <div className="subject-mapping__action"><p>수업 내용과 과목 이름을 적으면 성취기준을 가져올 공식 과목을 찾을 수 있어요.</p><button {...field('mapSubject')} className="secondary-button" type="button" onClick={mapSubject} disabled={!value.schoolLevel || !value.grade || !value.displaySubject?.trim() || value.intent.trim().length < 2 || mappingStatus === 'loading'}>{mappingStatus === 'loading' ? '찾는 중…' : '관련 공식 과목 찾기'}</button></div>
            {mappingMessage && <p className="form-alert" role="alert">{mappingMessage}</p>}
            {!!mappingOptions.length && <div className="subject-mapping-list">{mappingOptions.map((item, index) => <label key={item.subject}>
                <input {...(index === 0 ? field('firstMapping') : {})} type="checkbox" checked={value.mappedSubjects?.includes(item.subject) ?? false} onChange={() => toggleMappedSubject(item.subject)}/>
                <span><strong>{item.subject}</strong>{item.reason && <small>{item.reason}</small>}</span>
            </label>)}</div>}
        </section>}
        <div className="lesson-choices">
        <fieldset><legend>수업 형태</legend><div className="choice-row">
            <label className={!isIntegrated ? 'choice-tile is-selected' : 'choice-tile'}><input aria-label="일반 수업" type="radio" name="lesson-type" checked={!isIntegrated} onChange={() => selectLessonType('single')}/><strong>일반 수업</strong><span>한 교과의 성취기준을 중심으로 설계합니다.</span></label>
            <label className={isIntegrated ? 'choice-tile is-selected' : 'choice-tile'}><input aria-label="융합 수업" type="radio" name="lesson-type" checked={isIntegrated} onChange={() => selectLessonType('integrated')}/><strong>융합 수업</strong><span>두 교과의 개념과 방법을 하나의 문제에 연결합니다.</span></label>
        </div></fieldset>
        <fieldset><legend>수업 범위</legend><div className="choice-row">
            <label className={value.mode === 'single' ? 'choice-tile is-selected' : 'choice-tile'}><input aria-label="한 차시 수업" type="radio" name="mode" checked={value.mode === 'single'} onChange={() => onChange({ ...value, mode: 'single', sessions: 1 })}/><strong>한 차시 수업</strong><span>한 번의 수업에서 완결되는 지도안</span></label>
            <label className={value.mode === 'multi' ? 'choice-tile is-selected' : 'choice-tile'}><input aria-label="연속 차시 수업" type="radio" name="mode" checked={value.mode === 'multi'} onChange={() => onChange({ ...value, mode: 'multi', sessions: 2 })}/><strong>연속 차시 수업</strong><span>전체 흐름과 차시별 지도안을 함께 생성</span></label>
        </div></fieldset>
        {value.mode === 'multi' && <label>차시 수<input aria-label="차시 수" type="number" min="2" max="10" value={value.sessions} onChange={event => update('sessions', Number(event.target.value))}/></label>}
        </div>
        {generationError && <p className="form-alert" role="alert">{generationError}</p>}
        {onQuick && !isIntegrated && canBundle && <label className="lesson-bundle"><input type="checkbox" checked={bundle} onChange={event => setBundle(event.target.checked)}/>학습지와 수행평가도 함께 만들기</label>}
        {isIntegrated && <p>두 교과의 성취기준을 직접 골라 주세요.</p>}
        <div className="lesson-primary-actions">
            <button type="submit" className={onQuick && !isIntegrated ? 'secondary-button' : ''}>성취기준 찾기</button>
            {onQuick && !isIntegrated && <button type="submit" value="quick">{canBundle && bundle ? '한 번에 만들기' : '지도안 바로 만들기'}</button>}
        </div>
        </div>
        {preview}
        </div>
        <section className="lesson-options" aria-label="선택 입력">
        <h2>수업에 맞게 더하기 <span className="optional">선택</span></h2>
        <div className="field-grid field-grid--metadata">
            <label>수업 날짜 <span className="optional">선택</span><input aria-label="수업 날짜" type="date" value={metadata.date} onChange={event => updateMetadata('date', event.target.value)}/></label>
            <label>교시 <span className="optional">선택</span><input aria-label="교시" type="number" min="1" max="12" value={metadata.period} onChange={event => updateMetadata('period', event.target.value)}/></label>
            <label>수업 장소 <span className="optional">선택</span><input aria-label="수업 장소" value={metadata.place} onChange={event => updateMetadata('place', event.target.value)}/></label>
            <label>대상 학급 <span className="optional">선택</span><input aria-label="대상 학급" value={metadata.className} onChange={event => updateMetadata('className', event.target.value)}/></label>
            <label>수업자 <span className="optional">선택</span><input aria-label="수업자" value={metadata.teacherName} onChange={event => updateMetadata('teacherName', event.target.value)}/></label>
        </div>
        <label>학생 특성 또는 지원 필요 사항 <span className="optional">선택</span>
            <textarea rows="3" value={value.studentNeeds} onChange={event => update('studentNeeds', event.target.value)} placeholder="예: 분수 개념이 약한 학생이 4명 있고, 관찰한 내용을 문장으로 쓰는 걸 어려워해요"/>
            <small>선수학습 수준, 어려워하는 기능, 통합학급·언어 지원처럼 우리 반 학생이 어떤 상태인지 적어주세요. 적으면 지도안의 &apos;개별화·지원 전략&apos;과 세안의 &apos;학습자 분석&apos;에 반영됩니다. 사용할 도구와 준비물은 아래 칸에 적어주세요.</small>
        </label>
        <TeachingToolsField value={value} onChange={onChange}/>
        </section>
        <footer><span>입력 내용은 이 브라우저에 저장됩니다.</span><button type="submit">직접 수업 설계하기</button></footer>
    </form>;
}
