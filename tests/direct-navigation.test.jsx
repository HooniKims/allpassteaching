import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TeachingWorkflow } from '@/components/workflow/TeachingWorkflow.jsx';
import { createEmptyWorkflow, saveWorkflow, WORKFLOW_KEY } from '@/lib/workflow-store';
import { preferredEntry, selectEntry } from '@/lib/workflow-entry';
import { sourceHash } from '@/lib/source-hash';
import { makeGeneratedPlan } from './fixtures/lesson-plan.mjs';
import { makeAssessment } from './fixtures/workflow.mjs';

// 화면 전환과 자료 분리만 확인한다. PDF 업로드와 AI 호출은 하지 않는다.
vi.mock('@/components/workflow/ProjectStage.jsx', async () => {
    const { useSubmissionFiles } = await import('@/components/workflow/SubmissionFileProvider.jsx');
    return { ProjectStage({ process, project, plan, setProject }) {
        const files = useSubmissionFiles();
        const id = plan.sourceKind === 'direct' ? 'separate-file' : 'linked-file';
        const attach = () => {
            files.set(id, { packetFile: new Blob(['test']) });
            setProject(prev => ({
                ...prev, assessment: { approved: true, sourceHash: sourceHash(plan) },
                submissions: [{ id }], records: [{ submissionId: id }],
            }));
        };
        return <>
            <h1>{process} {plan.title}</h1>
            <p>답안 {project.submissions.length} · 세특 {project.records.length} · PDF {files.has(id) ? '있음' : '없음'}</p>
            <button type="button" onClick={attach}>승인 후 가상 답안 연결</button>
        </>;
    } };
});

beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:test'; } static revokeObjectURL() {} });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const click = name => fireEvent.click(screen.getByRole('button', { name }));
const tab = name => fireEvent.click(screen.getByRole('tab', { name }));
const titleInput = () => screen.getByRole('textbox', { name: '수업 주제' });
const type = (element, value) => fireEvent.change(element, { target: { value } });

function setup() {
    const plan = makeGeneratedPlan();
    saveWorkflow({
        ...createEmptyWorkflow(), activeProcess: 'assessment', lessonSnapshot: { plan },
        assessment: { ...makeAssessment(), sourceHash: sourceHash(plan), approved: true },
    });
    render(<TeachingWorkflow/>);
}

test('주제·목표·검색어·선택 기준은 탭 및 연결 모드를 바꿔도 문서별로 따로 남는다', () => {
    setup();
    click('주제부터 직접 입력');
    type(titleInput(), '과제 주제');
    type(screen.getByRole('textbox', { name: /학습 목표/ }), '목표 초안');
    type(screen.getByRole('searchbox'), '9국03-03');
    fireEvent.click(screen.getByRole('checkbox'));
    click('지도안에서 이어서');
    click('주제부터 직접 입력');
    expect(titleInput()).toHaveValue('과제 주제');
    tab(/학습지/);
    click('주제부터 직접 입력');
    expect(titleInput()).toHaveValue('');
    type(titleInput(), '학습지 주제');
    tab(/수행평가/);
    expect(titleInput()).toHaveValue('과제 주제');
    expect(screen.getByRole('searchbox')).toHaveValue('9국03-03');
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.getByRole('textbox', { name: /학습 목표/ })).toHaveValue('목표 초안');
    tab(/학습지/);
    expect(titleInput()).toHaveValue('학습지 주제');
    fireEvent(window, new Event('pagehide'));
    expect(window.localStorage.getItem(WORKFLOW_KEY)).not.toContain('목표 초안');
    click('새 작업 시작');
    click('모든 작업 지우고 새로 시작');
    tab(/학습지/);
    expect(titleInput()).toHaveValue('');
});

test('출처가 두 개면 상단 채점 탭이 현재 보고 있는 수행평가를 따르고 승인 전에는 다른 수업을 열지 않는다', () => {
    setup();
    click('주제부터 직접 입력');
    type(titleInput(), '토의 평가');
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    click('수행평가 설정하기');
    tab(/OCR·채점/);
    expect(screen.getByText(/방금 보던 수업의 수행평가/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '내 채점 기준 쓰기' })).toHaveAttribute('aria-pressed', 'true');
    tab(/수행평가/);
    click('승인 후 가상 답안 연결');
    tab(/OCR·채점/);
    expect(screen.getByRole('heading', { name: 'grading 토의 평가' })).toBeInTheDocument();
    click('확인한 수행평가');
    tab(/수행평가/);
    expect(screen.getByRole('heading', { name: 'assessment 식물의 구조와 기능' })).toBeInTheDocument();
    expect(preferredEntry('grading', 'records', 'direct', 'linked')).toBe('direct');
    expect(selectEntry([{ id: 'linked' }, { id: 'manual' }], 'direct')).toBe('manual');
});

test('독립 수행평가의 출처 변경은 확인 뒤 해당 답안·세특·파일만 정리하고, 취소하면 수정 중인 내용과 답안을 모두 유지한다', () => {
    setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    click('승인 후 가상 답안 연결');
    click('주제부터 직접 입력');
    type(titleInput(), '첫 평가');
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    click('수행평가 설정하기');
    click('승인 후 가상 답안 연결');
    click('주제와 성취기준 수정');
    click('수행평가 설정하기');
    expect(confirm).not.toHaveBeenCalled();
    click('주제와 성취기준 수정');
    type(titleInput(), '다음 평가');
    click('수행평가 설정하기');
    expect(confirm).toHaveBeenCalledOnce();
    expect(titleInput()).toHaveValue('다음 평가');
    tab(/OCR·채점/);
    expect(screen.getByText('답안 1 · 세특 1 · PDF 있음')).toBeInTheDocument();
    tab(/수행평가/);
    expect(titleInput()).toHaveValue('다음 평가');
    click('수행평가 설정하기');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByText('답안 0 · 세특 0 · PDF 없음')).toBeInTheDocument();
    click('지도안에서 이어서');
    expect(screen.getByText('답안 1 · 세특 1 · PDF 있음')).toBeInTheDocument();
});
