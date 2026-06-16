# IdeaMap Studio 設計資料パッケージ

このパッケージは、事業アイデア創出・深掘り・検証支援プロダクト **IdeaMap Studio** の設計資料一式です。  
コンセプトは **「曖昧な事業アイデアを、検証可能な事業仮説まで育てるAI思考キャンバス」** です。

## パッケージ内容

```text
IdeaMap_Studio_Design_Package/
├─ README.md
├─ docs/
│  ├─ 00_executive_summary.md
│  ├─ 01_product_prd.md
│  ├─ 02_mvp_scope.md
│  ├─ 03_ux_flows.md
│  ├─ 04_ui_design_spec.md
│  ├─ 05_mindmap_interaction_spec.md
│  ├─ 06_ai_experience_spec.md
│  ├─ 07_information_architecture_data_model.md
│  ├─ 08_technical_architecture.md
│  ├─ 09_roadmap_backlog.md
│  ├─ 10_validation_kpi.md
│  ├─ 11_gtm_pricing_business.md
│  ├─ 12_risks_decisions_open_questions.md
│  └─ 13_implementation_handoff.md
├─ assets/
│  ├─ ui_v1_dashboard.png
│  ├─ ui_v2_refined_mindmap.png
│  └─ assets_readme.md
├─ backlog/
│  ├─ mvp_user_stories.csv
│  └─ release_plan.csv
├─ prompts/
│  └─ ai_actions_prompt_pack.md
├─ prototype/
│  └─ static_mockup.html
├─ src/
│  ├─ App.tsx
│  ├─ App.css
│  └─ main.tsx
├─ index.html
├─ package.json
├─ package-lock.json
├─ design_tokens.json
└─ package_manifest.json
```

## Alphaプロトタイプの実行

```bash
npm install
npm run dev
```

ローカル確認URL:

```text
http://localhost:5173/
```

ビルド確認:

```bash
npm run build
```

## 推奨の読み順

1. `docs/00_executive_summary.md` で全体像を確認
2. `docs/02_mvp_scope.md` でMVP範囲を確認
3. `docs/03_ux_flows.md` と `docs/04_ui_design_spec.md` で体験・画面を確認
4. `docs/05_mindmap_interaction_spec.md` と `docs/06_ai_experience_spec.md` でコア仕様を確認
5. `docs/08_technical_architecture.md` と `docs/13_implementation_handoff.md` で実装検討
6. `docs/14_alpha_test_plan.md` と `docs/15_alpha_observation_template.md` でAlpha検証を実施

## 重要な設計方針

- **マインドマップを作るサービスではなく、事業仮説を育てるサービス** として設計する。
- AIは勝手に図を完成させるのではなく、**ゴーストノード** として候補を提示し、ユーザーが採用する。
- UIは中央キャンバスを主役にし、右パネルは「詳細情報」ではなく **思考パネル** とする。
- MVPでは共同編集やスライド自動生成を後回しにし、**1人のユーザーがアイデアを検証計画まで進める体験** に集中する。

生成日: 2026-06-16
