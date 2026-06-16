import { useEffect, useState } from 'react';
import type { GhostSuggestion, HypothesisSnapshot, IdeaNode } from '../../domain/types';

interface ThinkingPanelProps {
  hypothesis: HypothesisSnapshot;
  selectedNode: IdeaNode;
  visibleGhosts: GhostSuggestion[];
}

export function ThinkingPanel({ hypothesis, selectedNode, visibleGhosts }: ThinkingPanelProps) {
  const [isValidationPlanOpen, setIsValidationPlanOpen] = useState(false);
  const validationPlanId = 'validation-plan';

  useEffect(() => {
    setIsValidationPlanOpen(false);
  }, [selectedNode.id]);

  return (
    <aside className="thinking-panel" aria-label="Thinking Panel">
      <h1>{selectedNode.label}</h1>
      <span className="status-pill">{selectedNode.state === 'confirmed' ? '採用済み・仮説' : '仮説・未検証'}</span>

      <section className="panel-section">
        <h2>仮説</h2>
        <p>
          {hypothesis.who}では、{hypothesis.problem}。{hypothesis.solution}ことで、
          質問対応工数と新人教育コストを削減できるのではないか。最初の検証として、{hypothesis.validation}。
        </p>
      </section>

      <section className="panel-section">
        <h2>次に考えること</h2>
        <div className="panel-chips">
          {['顧客の切実度', '代替手段', '支払い意欲', '導入障壁'].map((chip) => (
            <button className="chip" key={chip}>
              {chip}
            </button>
          ))}
        </div>
      </section>

      <section className="panel-section">
        <h2>AIからの問い</h2>
        {hypothesis.openQuestions.map((question) => (
          <div className="question" key={question}>
            {question}
          </div>
        ))}
      </section>

      <section className="panel-section">
        <h2>次の一手</h2>
        <button
          className="next-action"
          aria-controls={validationPlanId}
          aria-expanded={isValidationPlanOpen}
          onClick={() => setIsValidationPlanOpen((current) => !current)}
        >
          <strong>5社ヒアリング案を作る</strong>
          <span>対象、30分質問、成功条件を整理します。候補ノードは採用後にこの仮説へ反映されます。</span>
        </button>
        {isValidationPlanOpen ? (
          <div className="validation-plan" id={validationPlanId}>
            <h3>30分で確認する質問</h3>
            <p>
              対象: {hypothesis.who}。最初の検証: {hypothesis.validation}。
            </p>
            <ul>
              <li>現状の運用で一番重い質問は何ですか？</li>
              <li>代替手段で十分だと判断される条件は何ですか？</li>
              <li>支払い意思を判断する条件は何ですか？</li>
            </ul>
            <h3>成功条件</h3>
            <p>5社中2社以上が次回ヒアリングまたはPoC相談に進む。</p>
            <p className="validation-plan-note">これはローカルの検証メモで、参加者記録ではありません。</p>
          </div>
        ) : null}
      </section>

      <section className="panel-section">
        <h2>表示中のゴースト</h2>
        <p className="panel-note">{visibleGhosts.length}件。採用するまで正式ノードには入りません。</p>
      </section>
    </aside>
  );
}
