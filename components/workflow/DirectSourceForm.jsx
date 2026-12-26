'use client';

import { CourseFieldLabel } from '@/components/CourseFieldLabel.jsx';
import { useMemo, useState } from 'react';
import { instructionModels, recommendModels } from '@/data/instruction-models';
import { directStandardsFor } from '@/lib/direct-standards';
import { subjectGroupsFor } from '@/lib/subject-options';
import styles from './DirectSourceForm.module.css';

const levels = { elementary: '초등학교', middle: '중학교', high: '일반고등학교' };
const MAX_STANDARDS = 10;

function chooseModel(title) {
    const matched = recommendModels(title).find(item => item.matchScore && item.id !== 'integrated');
    const { id, name, plainGuide } = matched ?? instructionModels.find(item => item.id === 'subject-specific');
    return { id, name, reason: plainGuide };
}

function customGoal(source) {
    if (!source || source.learningGoals.every((goal, i) => goal === source.standards[i]?.text)) return '';
    return source.learningGoals.join('\n');
}

export function createSourceDraft(source) {
    return {
        scope: { schoolLevel: source?.schoolLevel ?? 'middle', grade: source?.grade ?? '1', subject: source?.subject ?? '국어' },
        title: source?.title ?? '', goal: customGoal(source), query: '', selected: source?.standards ?? [],
    };
}

export function DirectSourceForm({ process, onReady, initialSource, draft, onDraftChange }) {
    const label = process === 'assessment' ? '수행평가' : '학습지';
    const [localDraft, setLocalDraft] = useState(() => createSourceDraft(initialSource));
    const { scope, title, goal, query, selected } = draft ?? localDraft;
    const { schoolLevel, grade, subject } = scope;
    const [error, setError] = useState('');
    const update = patch => {
        setError('');
        (onDraftChange ?? setLocalDraft)({ ...(draft ?? localDraft), ...patch });
    };
    const groups = subjectGroupsFor(schoolLevel, grade)
        .map(group => ({ ...group, options: group.options.filter(item => item.catalogSubjects.length) }))
        .filter(group => group.options.length);
    const choices = useMemo(() => directStandardsFor(scope, title), [scope, title]);
    const keywords = query.trim().replace(/[\[\]]/g, '').toLowerCase().split(/\s+/);
    const matches = choices.filter(item => keywords.every(word => (item.code + ' ' + item.text).toLowerCase().includes(word)));
    const changeScope = next => {
        const available = subjectGroupsFor(next.schoolLevel, next.grade).flatMap(group => group.options);
        const nextSubject = available.some(item => item.value === next.subject) ? next.subject : available[0].value;
        update({ scope: { ...next, subject: nextSubject }, selected: [], query: '' });
    };
    const toggle = item => {
        update({ selected: selected.some(s => s.code === item.code)
            ? selected.filter(s => s.code !== item.code)
            : [...selected, { code: item.code, text: item.text, subject }] });
    };
    const submit = event => {
        event.preventDefault();
        const topic = title.trim();
        if (topic.length < 2) return setError('수업 주제를 두 글자 이상 적어 주세요.');
        if (!selected.length) return setError('성취기준을 한 개 이상 골라 주세요.');
        onReady({
            sourceKind: 'direct',
            schoolLevel, grade, subject, title: topic,
            standards: selected,
            learningGoals: goal.trim() ? [goal.trim()] : selected.map(item => item.text),
            essentialQuestion: /[?？]$/.test(topic) ? topic : '‘' + topic + '’에서 배운 내용을 어떤 예로 설명할 수 있을까?',
            instructionModel: chooseModel(topic),
        });
    };
    return <section className={`workflow-stage ${styles.source}`}>
        <header className="workflow-stage__header"><div>
            <h1>{label} 바로 만들기</h1>
            <p>수업 주제를 적으면 관련 성취기준이 먼저 나옵니다. {process === 'worksheet' ? '문항과 답안을' : '과제와 채점 기준을'} 만들 때 쓸 기준을 고르세요.</p>
        </div></header>
        <form onSubmit={submit}>
            <div className={`${styles.scope} course-fields`}>
                <label><CourseFieldLabel icon="school">학교급</CourseFieldLabel><select value={schoolLevel} onChange={e => changeScope({ schoolLevel: e.target.value, grade: '1', subject })}>
                    {Object.entries(levels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </select></label>
                <label><CourseFieldLabel icon="grade">학년</CourseFieldLabel><select value={grade} onChange={e => changeScope({ ...scope, grade: e.target.value })}>
                    {Array.from({ length: schoolLevel === 'elementary' ? 6 : 3 }, (_, i) => <option key={i} value={i + 1}>{i + 1}학년</option>)}
                </select></label>
                <label><CourseFieldLabel icon="subject">과목</CourseFieldLabel><select value={subject} onChange={e => changeScope({ ...scope, subject: e.target.value })}>
                    {groups.map(group => <optgroup key={group.label} label={group.label}>
                        {group.options.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                    </optgroup>)}
                </select></label>
            </div>
            <label>수업 주제<input value={title} maxLength={200} onChange={e => update({ title: e.target.value })}
                placeholder="예) 타당한 근거를 들어 주장하는 글 쓰기"/></label>
            <label>학습 목표 <span className={styles.hint}>선택</span>
                <textarea rows={2} maxLength={1000} value={goal} onChange={e => update({ goal: e.target.value })} placeholder="비워 두면 선택한 성취기준을 학습 목표로 사용해요."/>
            </label>
            <fieldset>
                <legend>성취기준 <span className={styles.hint}>최대 {MAX_STANDARDS}개</span></legend>
                <input type="search" aria-label="성취기준 검색" placeholder="낱말이나 성취기준 코드로 검색" value={query} onChange={e => update({ query: e.target.value })}/>
                <div className={styles.choices} key={JSON.stringify([scope, title, query])}>
                    {matches.map(item => {
                        const checked = selected.some(s => s.code === item.code);
                        return <label key={item.code}>
                            <input type="checkbox" checked={checked} disabled={!checked && selected.length === MAX_STANDARDS} onChange={() => toggle(item)}/>
                            <span><strong>{item.code}</strong> {item.text}</span>
                        </label>;
                    })}
                    {!matches.length && <p>검색 결과가 없습니다. 다른 낱말로 찾아보세요.</p>}
                </div>
                {selected.length > 0 && <div role="group" className={styles.selected} aria-label="선택한 성취기준">
                    {selected.map(item => <button key={item.code} type="button" onClick={() => toggle(item)} aria-label={item.code + ' 선택 해제'} title={item.text}>
                        {item.code} <span aria-hidden="true">×</span>
                    </button>)}
                </div>}
            </fieldset>
            {error && <p className="form-alert" role="alert">{error}</p>}
            <div className={styles.actions}>
                <span role="status">성취기준 {selected.length}개 선택</span>
                <button type="submit">{label} 설정하기</button>
            </div>
        </form>
    </section>;
}
