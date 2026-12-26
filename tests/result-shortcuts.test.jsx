import { expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AssessmentDesignStage } from '@/components/workflow/AssessmentDesignStage.jsx';
import { WorksheetStage } from '@/components/workflow/WorksheetStage.jsx';
import { assessmentRequestFromDesign, extractAssessmentDesign } from '@/lib/assessment-design';
import { sourceHash } from '@/lib/source-hash';
import { makeGeneratedPlan } from './fixtures/lesson-plan.mjs';
import { makeAssessment, makeWorksheet } from './fixtures/workflow.mjs';

const lessonPlan = makeGeneratedPlan();
const source = sourceHash(lessonPlan);

test('학습지 바로가기는 다시 만들기를 접은 채 저장 영역으로 이동한다', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<WorksheetStage lessonPlan={lessonPlan} value={{ ...makeWorksheet(), sourceHash: source }} onChange={onChange}/>);
    const regenerate = screen.getByText('요청 내용으로 다시 생성');
    expect(regenerate).not.toBeVisible();
    await user.click(screen.getByRole('button', { name: '학생용·교사용 학습지 보기' }));
    expect(screen.getByRole('group', { name: '학생용·교사용 학습지 저장' })).toHaveFocus();
    await user.click(screen.getByText('형식과 문항 유형을 바꿔 다시 만들기'));
    expect(regenerate).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
});

test('수행평가 바로가기는 초안을 바꾸거나 승인하지 않고 과제와 저장 영역으로 이동한다', async () => {
    const user = userEvent.setup();
    const value = { ...makeAssessment(), sourceHash: source, approved: false };
    const design = { ...extractAssessmentDesign(value), sourceHash: source };
    const onChange = vi.fn();
    const props = { lessonPlan, design, request: assessmentRequestFromDesign(design), onChange, onRequestChange: onChange, onDesignChange: onChange };
    const { rerender } = render(<AssessmentDesignStage {...props} value={value}/>);
    expect(screen.getByText('AI 초안 다시 만들기')).not.toBeVisible();
    await user.click(screen.getByRole('button', { name: '과제·채점 기준 보기' }));
    expect(screen.getByRole('group', { name: '과제와 채점 기준' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '평가지 저장·확인으로 이동' }));
    expect(screen.getByRole('region', { name: '평가지 저장과 확인' })).toHaveFocus();
    expect(screen.getByRole('button', { name: '수행평가·루브릭 확인 완료' })).toBeEnabled();

    rerender(<AssessmentDesignStage {...props} value={null}/>);
    expect(screen.queryByRole('button', { name: '평가지 저장·확인으로 이동' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '평가지 만들기로 이동' }));
    expect(screen.getByRole('group', { name: '학생용 평가지 만들기' })).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
});
