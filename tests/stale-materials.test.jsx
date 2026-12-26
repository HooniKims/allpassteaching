import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MaterialActions } from '@/components/workflow/MaterialActions.jsx';
import { prepareMaterials } from '@/lib/linked-materials';
import { sourceHash } from '@/lib/source-hash';

const plan = { title: '수정한 수업' };
const previous = { sourceHash: sourceHash({ title: '이전 수업' }) };
const current = { sourceHash: sourceHash(plan) };
afterEach(() => vi.unstubAllGlobals());

test.each([
    ['학습지', { worksheet: previous }, '학습지를'],
    ['평가 설계', { design: previous }, '수행평가를'],
    ['완성된 평가', { worksheet: current, design: current, assessment: previous }, '수행평가를'],
    ['출처가 없는 옛 학습지와 평가', { worksheet: {}, assessment: previous }, '학습지와 수행평가를'],
])('%s 출처가 다르면 생성 요청과 덮어쓰기를 모두 멈춘다', async (_, materials, expected) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const apply = vi.fn();
    await expect(prepareMaterials({ plan, ...materials, apply }, {
        signal: new AbortController().signal, update: vi.fn(),
    })).rejects.toThrow(expected);
    expect(fetch).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
});

test('이전 학습지로 수행평가를 이어 만들지 않고 원래 학습지를 열 수 있다', () => {
    const go = vi.fn();
    render(<MaterialActions project={{ lessonSnapshot: { plan }, worksheet: previous }} go={go}/>);
    expect(screen.getByRole('status')).toHaveTextContent('학습지를 열어');
    expect(screen.queryByRole('button', { name: '수행평가까지 만들기' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '학습지 보기' }));
    expect(go).toHaveBeenCalledWith('worksheet');
});

test('이전 평가와 새 학습지가 있으면 완료 안내 대신 평가를 확인하도록 안내한다', () => {
    const go = vi.fn();
    render(<MaterialActions project={{ lessonSnapshot: { plan }, worksheet: current, assessment: previous }} go={go}/>);
    expect(screen.getByRole('status')).toHaveTextContent('수행평가를 열어');
    expect(screen.queryByText('학습지와 수행평가 확인하기')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '수행평가 검토하기' }));
    expect(go).toHaveBeenCalledWith('assessment');
});

test('별도로 만든 학습지의 출처가 맞으면 평가를 이어 만들 수 있다', () => {
    const prepare = vi.fn();
    render(<MaterialActions project={{ worksheetSource: plan, worksheet: current }} worksheetOpen prepare={prepare}/>);
    fireEvent.click(screen.getByRole('button', { name: '수행평가까지 만들기' }));
    expect(prepare).toHaveBeenCalledWith(plan);
});
