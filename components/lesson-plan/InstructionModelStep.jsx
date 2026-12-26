import { useId, useState } from 'react';
import { instructionModelCategories, instructionModels, isInstructionDesignFramework } from '@/data/instruction-models';
import { activityGroups, modelGuides, recommendForTeacher } from '@/lib/teacher-model-guides';
import { FlowSequence } from '@/components/FlowSequence.jsx';
import { IntegrationStandardsPicker } from './IntegrationStandardsPicker.jsx';
import styles from './InstructionModelStep.module.css';

const groupDescriptions = {
    '수업 흐름 중심': '수업을 어떻게 시작하고, 학생이 무엇을 해 본 뒤 마칠지 정해요.',
    '융합 수업 설계': '두 교과에서 배운 내용을 한 가지 과제에 함께 써요.',
    '에듀테크 설계': '디지털 도구를 고르거나 활동을 바꿀 때 살펴볼 기준이에요. 순서대로 진행할 필요는 없어요.',
};

function ModelFlow({ model }) {
    const framework = isInstructionDesignFramework(model);
    return <FlowSequence label={framework ? '설계 점검 기준' : '수업 흐름'} items={model.stages} ordered={!framework}/>;
}

function ModelChoice({ model, checked, recommendation, onSelect }) {
    const descriptionId = useId();
    const guide = modelGuides[model.id];
    const framework = isInstructionDesignFramework(model);
    return <div className={styles.card} data-selected={checked}>
        <label className={styles.choice}>
            <input type="radio" name="instruction-model" aria-label={`${model.name} 선택`} aria-describedby={descriptionId}
                checked={checked} onChange={() => onSelect(model)}/>
            <strong>{model.name}</strong>
            {recommendation && <span className={styles.badge}>추천</span>}
            <span className={styles.description} id={descriptionId}>
                {recommendation && <span className={styles.reason}>수업 내용에서 찾은 말 · {recommendation.matches.slice(0, 2).map(word => `‘${word}’`).join(', ')}</span>}
                <span>{guide.when}</span>
                <span className={styles.example}><b>예시</b> {guide.example}</span>
            </span>
        </label>
        {checked && <aside className={`selection-explainer ${styles.selected}`} role="status">
            <strong>{model.name} · 쉬운 설명</strong>
            <p>쉽게 말하면, {model.plainGuideParts ? model.plainGuideParts.map(part => <span className="keep-together" key={part}>{part}{' '}</span>) : model.plainGuide}</p>
            <ModelFlow model={model}/>
        </aside>}
        <details className={styles.details}>
            <summary><span className="sr-only">{model.name} </span>{checked ? '수업 준비할 때 참고할 점' : framework ? '점검 기준과 유의점 보기' : '단계와 유의점 보기'}</summary>
            {!checked && <ModelFlow model={model}/>}
            {model.summaryParts && <p>{model.summaryParts.map(part => <span className="keep-together" key={part}>{part}{' '}</span>)}</p>}
            <p>{guide.tip}</p>
        </details>
    </div>;
}

function ModelCatalog({ models, lessonIntent, selected, onSelect }) {
    const [filter, setFilter] = useState('all');
    const suggestions = recommendForTeacher(models, lessonIntent);
    const recommended = new Map(suggestions.map(item => [item.id, item]));
    const filters = [
        ['all', '전체'],
        ...(suggestions.length ? [['recommended', `추천 ${suggestions.length}개만 보기`]] : []),
        ...Object.entries(activityGroups),
    ];
    const active = filters.some(([id]) => id === filter) ? filter : 'all';
    const visible = models.filter(model => active === 'all' || (active === 'recommended'
        ? recommended.has(model.id) : modelGuides[model.id].group === active));
    const score = model => recommended.get(model.id)?.score ?? 0;
    const catalogId = useId();
    const groups = instructionModelCategories.map((category, index) => ({
        ...category,
        headingId: `${catalogId}-category-${index}`,
        items: visible.filter(model => model.category === category.name).sort((a, b) => score(b) - score(a)),
    })).filter(group => group.items.length).sort((a, b) => score(b.items[0]) - score(a.items[0]));

    return <>
        <p className={styles.prompt}>{suggestions.length > 1
            ? '교실 예시를 비교하고 학생들이 할 활동에 가까운 모형을 하나 고르세요.'
            : suggestions.length ? '수업 내용과 잘 맞는 활동에 추천 표시를 했어요. 다른 모형도 자유롭게 고를 수 있어요.'
                : '학생이 무엇을 하면 좋을까요? 아래에서 활동을 고르면 관련 모형만 볼 수 있어요.'}</p>
        <div className={styles.filters} role="group" aria-label="학생 활동으로 좁혀 보기">
            {filters.map(([id, label]) => <button key={id} type="button" aria-pressed={active === id} onClick={() => setFilter(id)}>{label}</button>)}
        </div>
        <p aria-live="polite" className={styles.count}>
            {visible.length}개 표시 중
            {selected?.id && !visible.some(item => item.id === selected.id) && ` · ${selected.name} 선택 유지 중`}
        </p>
        {groups.map(group => <section className="model-group" aria-labelledby={group.headingId} key={group.name}>
            <h2 id={group.headingId}>{group.name}</h2>
            <p>{groupDescriptions[group.name] ?? group.description}</p>
            <div className={styles.grid}>{group.items.map(model => <ModelChoice key={model.id} model={model} checked={selected?.id === model.id}
                recommendation={recommended.get(model.id)} onSelect={onSelect}/>)}</div>
        </section>)}
    </>;
}

export function InstructionModelStep({ basics, primaryStandards = [], lessonIntent, selected, onChange, onBack, onNext }) {
    const isIntegratedLesson = basics?.lessonType === 'integrated';
    const selectableModels = basics?.lessonType === 'single'
        ? instructionModels.filter(item => item.id !== 'integrated')
        : instructionModels;
    const integratedStandardsCount = primaryStandards.length + (selected?.integrationStandards?.length ?? 0);
    const integratedSelectionReady = selected?.id === 'integrated'
        && Boolean(selected.integrationSubject)
        && Boolean(selected.integrationStandards?.length)
        && integratedStandardsCount <= 10;
    const select = model => onChange(model.id === 'integrated'
        ? { ...model, integrationSubject: selected?.integrationSubject ?? basics?.integrationSubject ?? '', integrationStandards: selected?.integrationStandards ?? [] }
        : model);
    const integrated = instructionModels.find(model => model.id === 'integrated');
    let selectionMessage = selected ? `${selected.name} 선택됨` : '수업 방법을 하나 고르세요';
    if (selected?.id === 'integrated') {
        selectionMessage = integratedSelectionReady
            ? `${selected.name} · 두 교과 기준 ${integratedStandardsCount}개 선택 완료`
            : integratedStandardsCount > 10 ? '두 교과 성취기준은 합계 10개까지 선택할 수 있습니다' : '연계 교과 성취기준을 선택해주세요';
    }
    return <div className={`model-step ${styles.step}`}>
        <header>
            <p className="eyebrow">3단계 · 수업 설계</p>
            <h1>{isIntegratedLesson ? '두 교과 성취기준을 연결해주세요' : '어떻게 수업할까요?'}</h1>
            {isIntegratedLesson && <p>{modelGuides.integrated.when} 융합수업이 잘 맞아요.</p>}
        </header>
        {isIntegratedLesson ? <div className={styles.fusion}>
            <strong>융합수업 예시</strong>
            <p>{modelGuides.integrated.example}</p>
            <details className={styles.details}>
                <summary>두 교과를 잇는 수업 흐름 보기</summary>
                <ModelFlow model={integrated}/>
                <p>{modelGuides.integrated.tip}</p>
            </details>
        </div> : <ModelCatalog models={selectableModels} lessonIntent={lessonIntent ?? basics?.intent} selected={selected} onSelect={select}/>}
        {selected?.id === 'integrated' && basics && <IntegrationStandardsPicker basics={basics} primaryStandards={primaryStandards} value={selected} integrationSubject={isIntegratedLesson ? basics.integrationSubject : undefined} onChange={onChange}/>}
        <footer className={`step-actions ${styles.actions}`}>
            <button className="secondary-button" type="button" onClick={onBack}>이전</button>
            <span>{selectionMessage}</span>
            <button type="button" disabled={!selected || (selected.id === 'integrated' && !integratedSelectionReady)} onClick={onNext}>지도안 생성 →</button>
        </footer>
    </div>;
}
