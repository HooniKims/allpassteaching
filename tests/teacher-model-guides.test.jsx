import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { InstructionModelStep } from '@/components/lesson-plan/InstructionModelStep.jsx';
import { instructionModels } from '@/data/instruction-models';
import { activityGroups, modelGuides, recommendForTeacher } from '@/lib/teacher-model-guides';

function Step({ intent = '', onChange = () => {}, onNext = () => {} }) {
    const [selected, setSelected] = useState(null);
    return <InstructionModelStep basics={{ lessonType: 'single' }} lessonIntent={intent} selected={selected}
        onChange={model => { setSelected(model); onChange(model); }} onBack={() => {}} onNext={onNext}/>;
}

test('모든 표준 모형과 설계 틀은 선택 전에 용도와 예시를 보여 주고 상세 안내는 접어 둔다', () => {
    render(<InstructionModelStep lessonIntent="" selected={null} onChange={vi.fn()}/>);
    expect(screen.getAllByRole('radio')).toHaveLength(instructionModels.length);
    for (const model of instructionModels) {
        const guide = modelGuides[model.id];
        expect(activityGroups[guide.group]).toBeTruthy();
        const choice = screen.getByRole('radio', { name: `${model.name} 선택` });
        expect(choice).toHaveAccessibleDescription(expect.stringContaining(guide.when));
        expect(screen.getByText(guide.example)).toBeVisible();
        const details = screen.getByText(guide.tip).closest('details');
        expect(details.open).toBe(false);
        for (const stage of model.stages) expect(details).toHaveTextContent(stage);
    }
});

test('단서가 없으면 임의로 추천하지 않고 활동별로 좁혀도 교사의 선택과 원래 데이터를 보존한다', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onNext = vi.fn();
    render(<Step intent="봄이 왔어요" onChange={onChange} onNext={onNext}/>);
    expect(screen.queryByText('추천')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '융합 수업 설계' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '지도안 생성 →' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: activityGroups.share }));
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    await user.click(screen.getByText(modelGuides.cooperative.example));
    expect(onChange).toHaveBeenCalledWith(instructionModels.find(model => model.id === 'cooperative'));
    await user.click(screen.getByRole('button', { name: activityGroups.digital }));
    expect(screen.getByText(/협동 학습 선택 유지 중/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: '전체' }));
    expect(screen.getByRole('radio', { name: '협동 학습 선택' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: '지도안 생성 →' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledOnce();
});

test('추천 근거가 있는 모형만 함께 비교하고 자세히 읽어도 선택이 바뀌지 않는다', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Step intent="식물의 잎을 관찰하고 실험한다" onChange={onChange}/>);
    await user.click(screen.getByRole('button', { name: '추천 2개만 보기' }));
    const options = screen.getAllByRole('radio');
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveAccessibleName('실험·실습 학습 선택');
    expect(options[0]).toHaveAccessibleDescription(/‘실험’, ‘관찰’/);
    const details = screen.getByText(modelGuides.inquiry.tip).closest('details');
    await user.click(details.querySelector('summary'));
    expect(within(details).getByText('문제 인식')).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
    options[0].focus();
    await user.keyboard('[Space]');
    expect(options[0]).toBeChecked();
    await user.keyboard('[ArrowDown]');
    expect(options[1]).toBeChecked();
});

test('디지털 도구를 고르는 기준과 과제 변화를 보는 기준을 시간 순서로 표시하지 않는다', () => {
    expect(recommendForTeacher(instructionModels, 'AI').map(item => item.id)).toEqual(['tpack']);
    expect(recommendForTeacher(instructionModels, 'rain')).toEqual([]);
    render(<Step intent="디지털 도구를 활용한다"/>);
    for (const id of ['tpack', 'samr']) {
        const details = screen.getByText(modelGuides[id].tip).closest('details');
        expect(details).toHaveTextContent('설계 점검 기준');
        expect(details).not.toHaveTextContent('→');
    }
});

test('처음부터 융합 수업을 고르면 모형을 다시 묻지 않고 두 교과를 연결하는 예시를 제공한다', () => {
    const basics = { lessonType: 'integrated', schoolLevel: 'elementary', grade: '5', subject: '과학', integrationSubject: '수학', intent: '기온 측정' };
    const selected = { ...instructionModels.find(model => model.id === 'integrated'), integrationSubject: '수학', integrationStandards: [] };
    render(<InstructionModelStep basics={basics} selected={selected} onChange={vi.fn()}/>);
    expect(screen.getByText(modelGuides.integrated.example)).toBeVisible();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '지도안 생성 →' })).toBeDisabled();
});
