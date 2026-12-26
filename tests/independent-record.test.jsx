import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IndependentRecords } from '@/components/workflow/IndependentRecords.jsx';
import { prepareIndependentRecord } from '@/lib/independent-record';
import { recordUtf8ByteLength } from '@/lib/record-length';

const notes = '1. 식물 세포의 구성 요소를 찾았다.\n2. 동물 세포와의 차이를 표로 정리했습니다.';
const source = { subject: '과학', notes, confirmed: true };
const expected = '과학 시간에 식물 세포의 구성 요소를 찾음. 동물 세포와의 차이를 표로 정리함.';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('formats only confirmed observations, removes duplicate lines and preserves quantities', () => {
    expect(prepareIndependentRecord({ ...source, notes: notes + '\n- 동물 세포와의 차이를 표로 정리했다.' })).toEqual({ text: expected });
    expect(prepareIndependentRecord({ ...source, notes: '과학 실험에서 늘어난 길이를 3.5cm로 적었다. 측정 결과를 그래프로 그렸다.' })).toEqual({
        text: '과학 실험에서 늘어난 길이를 3.5cm로 적음. 측정 결과를 그래프로 그림.',
    });
});

test.each([
    { subject: '' }, { notes: '잘함' }, { confirmed: false }, { confirmed: 'true' },
    { notes: '기말 수행평가에서 95점을 받았다.' },
    { notes: '3반 25번 학생이 측정 결과를 표로 작성함.' },
    { notes: '친구들을 배려하며 성실하게 활동했다.' },
    { notes: '학급 평균보다 우수한 결과를 보였다.' },
    { notes: '모둠 활동을 통해 점차 능력이 향상됨.' },
])('rejects a missing confirmation, insufficient evidence, personal information or unsupported claims %o', patch => {
    const result = prepareIndependentRecord({ ...source, ...patch });
    expect(result.issue).toBeTruthy();
    expect(result).not.toHaveProperty('text');
});

function fill(text = notes) {
    fireEvent.change(screen.getByLabelText('과목'), { target: { value: source.subject } });
    fireEvent.change(screen.getByLabelText('관찰 메모'), { target: { value: text } });
    fireEvent.click(screen.getByRole('checkbox', { name: /직접 확인/ }));
    fireEvent.click(screen.getByRole('button', { name: '세특 초안 만들기' }));
}

test('keeps independent work in memory only and requires a fresh check before copying edits', async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText');
    const store = vi.spyOn(Storage.prototype, 'setItem');
    const network = vi.fn();
    vi.stubGlobal('fetch', network);
    const view = render(<IndependentRecords/>);
    fill();
    const editor = screen.getByLabelText('세특 초안');
    expect(editor).toHaveValue(expected);
    expect(screen.getByText(new RegExp(recordUtf8ByteLength(expected) + ' / 1000바이트'))).toBeVisible();
    const copy = screen.getByRole('button', { name: '초안 복사' });
    await user.click(copy);
    expect(write).toHaveBeenCalledWith(expected);
    fireEvent.change(editor, { target: { value: expected + ' 총점은 90점임.' } });
    expect(copy).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('점수');
    const edited = expected.replace('차이', '차이점');
    fireEvent.change(editor, { target: { value: edited } });
    expect(copy).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /대조/ }));
    await user.click(copy);
    expect(write).toHaveBeenLastCalledWith(edited);
    fireEvent.change(screen.getByLabelText('과목'), { target: { value: '생명과학' } });
    expect(copy).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /직접 확인/ })).not.toBeChecked();
    expect(editor).toHaveValue(edited);
    view.unmount();
    render(<IndependentRecords/>);
    expect(screen.getByLabelText('관찰 메모')).toHaveValue('');
    expect(screen.queryByLabelText('세특 초안')).not.toBeInTheDocument();
    expect(store).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
});

test('maintains complete observations over the byte limit and lets the teacher adjust the limit', () => {
    render(<IndependentRecords/>);
    const longNotes = Array.from({ length: 12 }, (_, index) => `${index + 1}차 실험의 결과를 그래프로 그렸다.`).join('\n');
    fill(longNotes);
    const copy = screen.getByRole('button', { name: '초안 복사' });
    expect(copy).toBeEnabled();
    fireEvent.change(screen.getByLabelText('분량 한도'), { target: { value: '500' } });
    expect(copy).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('바이트를 줄이거나');
    expect(screen.getByLabelText('세특 초안').value).toContain('12차 실험');
    fireEvent.change(screen.getByLabelText('분량 한도'), { target: { value: '1000' } });
    expect(copy).toBeEnabled();
});

test('preserves reviewed edits when replacement or clearing is cancelled', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<IndependentRecords/>);
    fill();
    const editor = screen.getByLabelText('세특 초안');
    const edited = expected.replace('구성 요소', '구조');
    fireEvent.change(editor, { target: { value: edited } });
    fireEvent.click(screen.getByRole('checkbox', { name: /대조/ }));
    fireEvent.click(screen.getByRole('button', { name: '초안 다시 만들기' }));
    fireEvent.click(screen.getByRole('button', { name: '입력 지우기' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(editor).toHaveValue(edited);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: '입력 지우기' }));
    expect(screen.queryByLabelText('세특 초안')).not.toBeInTheDocument();
    expect(screen.getByLabelText('과목')).toHaveValue('');
    expect(screen.getByLabelText('관찰 메모')).toHaveValue('');
});
