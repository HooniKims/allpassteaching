'use client';
import { useRef, useState } from 'react';
import { prepareIndependentRecord, recordContentIssue } from '@/lib/independent-record';
import { DEFAULT_RECORD_TARGET_BYTES, RECORD_TARGET_BYTE_PRESETS, recordUtf8ByteLength } from '@/lib/record-length';
import styles from './IndependentRecords.module.css';

const example = {
    subject: '국어',
    notes: '같은 사건을 다룬 두 기사의 제목과 사진을 비교했다.\n기사마다 강조한 내용이 어떻게 다른지 근거를 들어 설명했다.',
};
const exampleText = prepareIndependentRecord({ ...example, confirmed: true }).text;

export function IndependentRecords() {
    const [subject, setSubject] = useState('');
    const [notes, setNotes] = useState('');
    const [confirmed, setConfirmed] = useState(false);
    const [limit, setLimit] = useState(DEFAULT_RECORD_TARGET_BYTES);
    const [draft, setDraft] = useState(null);
    const [verifiedEdit, setVerifiedEdit] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const editor = useRef(null);
    const stale = draft && (draft.subject !== subject || draft.notes !== notes);
    const edited = draft && draft.original !== draft.text;
    const bytes = recordUtf8ByteLength(draft?.text);
    const issue = draft && recordContentIssue(draft.text);
    const canCopy = draft?.text.trim() && confirmed && !stale && !issue && bytes <= limit && (!edited || verifiedEdit);

    function changeSource(setValue, value) {
        setValue(value);
        setConfirmed(false);
        setVerifiedEdit(false);
        setError('');
        setNotice('');
    }

    function generate(event) {
        event.preventDefault();
        const result = prepareIndependentRecord({ subject, notes, confirmed });
        if (result.issue) { setError(result.issue); return; }
        if (edited && !window.confirm('직접 수정한 문장을 새 초안으로 바꿀까요?')) return;
        setDraft({ subject, notes, original: result.text, text: result.text });
        setVerifiedEdit(false);
        setError('');
        setNotice('초안을 만들었습니다. 관찰 내용과 맞는지 확인해 주세요.');
        requestAnimationFrame(() => editor.current?.focus());
    }

    function clear() {
        if ((notes.trim() || draft) && !window.confirm('입력한 과목과 관찰 메모, 세특 초안을 모두 지울까요?')) return;
        changeSource(setSubject, '');
        setNotes('');
        setDraft(null);
    }

    async function copy() {
        if (!canCopy) return;
        try {
            await navigator.clipboard.writeText(draft.text);
            setNotice('세특 초안을 복사했습니다.');
        } catch {
            editor.current?.select();
            setNotice('자동 복사가 되지 않아 문장을 선택했습니다. 직접 복사해 주세요.');
        }
    }

    return <section className="workflow-stage workflow-stage--wide">
        <header className="workflow-stage__header"><div>
            <h1>관찰 메모로 세특 쓰기</h1>
            <p>이름과 학번은 빼 주세요. 메모와 초안은 서버로 보내지 않으며, 다른 단계로 이동하면 사라집니다.</p>
        </div></header>
        <div className={styles.sheet}>
            <form className={styles.pane} onSubmit={generate} autoComplete="off">
                <div className={styles.settings}>
                    <label>과목<input placeholder="예) 국어" maxLength={60} value={subject} onChange={event => changeSource(setSubject, event.target.value)}/></label>
                    <label>분량 한도<select value={limit} onChange={event => { setLimit(Number(event.target.value)); setNotice(''); }}>
                        {RECORD_TARGET_BYTE_PRESETS.map(value => <option key={value} value={value}>{value}바이트</option>)}
                    </select></label>
                </div>
                <label>관찰 메모<textarea rows={5} maxLength={3000} spellCheck={false}
                    placeholder="학생이 어떤 자료를 살피고 무엇을 말하거나 썼는지 적어 주세요."
                    value={notes} onChange={event => changeSource(setNotes, event.target.value)}/></label>
                <label className={styles.check}><input type="checkbox" checked={confirmed} onChange={event => { setConfirmed(event.target.checked); setError(''); setNotice(''); }}/>직접 확인한 내용만 적었습니다.</label>
                {error && <p className={styles.error} role="alert">{error}</p>}
                <div className={styles.actions}>
                    <button type="button" className="secondary-button" onClick={clear} disabled={!subject && !notes && !draft}>입력 지우기</button>
                    <button type="submit">{draft ? '초안 다시 만들기' : '세특 초안 만들기'}</button>
                </div>
            </form>
            {!draft ? <aside className={styles.pane} aria-label="세특 작성 예시">
                <h2>국어 수업 예시</h2>
                <div className={styles.example}><strong>관찰 메모</strong><p>{example.notes}</p></div>
                <div className={styles.example}><strong>세특 초안</strong><p>{exampleText}</p></div>
                <p className={styles.help}>문장 끝을 ‘~함’ 등으로 다듬고, 같은 문장은 한 번만 넣습니다.</p>
            </aside> : <div className={styles.pane}>
                <label>세특 초안<textarea ref={editor} autoComplete="off" rows={8} maxLength={5000} spellCheck={false} value={draft.text} onChange={event => {
                    setDraft({ ...draft, text: event.target.value });
                    setVerifiedEdit(false);
                    setNotice('');
                }}/></label>
                {stale && <p className={styles.error} role="alert">확인한 과목이나 메모가 바뀌었습니다. 확인란에 체크하고 초안을 다시 만들어 주세요.</p>}
                {!stale && !confirmed && <p className={styles.error} role="alert">직접 확인한 내용인지 체크한 뒤 복사해 주세요.</p>}
                {issue && <p className={styles.error} role="alert">{issue}</p>}
                {bytes > limit && <p className={styles.error} role="alert">{bytes - limit}바이트를 줄이거나 분량 한도를 높여 주세요.</p>}
                {!stale && edited && !issue && <label className={styles.check}><input type="checkbox" checked={verifiedEdit} onChange={event => { setVerifiedEdit(event.target.checked); setNotice(''); }}/>수정한 문장을 관찰 메모와 대조했습니다.</label>}
                {notice && <p className={styles.help} role="status">{notice}</p>}
                <div className={styles.actions}>
                    <span className={styles.count}>{draft.text.length}자 · {bytes} / {limit}바이트</span>
                    <button type="button" onClick={copy} disabled={!canCopy}>초안 복사</button>
                </div>
            </div>}
        </div>
    </section>;
}
