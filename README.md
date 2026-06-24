# MyBrain 設計資料パッケージ

このパッケージは、思考テーマ創出・深掘り・実験支援プロダクト **MyBrain** の設計資料一式です。
コンセプトは **「曖昧な思考テーマを、試せる思考実験まで育てるAI思考キャンバス」** です。

## パッケージ内容

```text
MyBrain_Design_Package/
├─ README.md
├─ AGENTS.md
├─ CLAUDE.md
├─ package.json
├─ package-lock.json
├─ package_manifest.json
├─ apps/
│  ├─ web/
│  │  ├─ index.html
│  │  ├─ design_tokens.json
│  │  ├─ package.json
│  │  └─ src/
│  │     ├─ App.tsx
│  │     ├─ components/
│  │     ├─ data/
│  │     ├─ domain/
│  │     ├─ lib/
│  │     ├─ state/
│  │     ├─ theme/
│  │     └─ main.tsx
│  └─ server/
│     ├─ package.json
│     └─ src/
│        ├─ app.ts
│        ├─ aiProvider.ts
│        ├─ aiValidation.ts
│        ├─ schemas.ts
│        └─ index.ts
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
│  ├─ 13_implementation_handoff.md
│  ├─ 14_alpha_test_plan.md
│  ├─ 15_alpha_observation_template.md
│  ├─ 16_alpha_evidence_decision.md
│  ├─ 17_v0_1_ux_repair_charter.md
│  ├─ 18_product_roadmap.md
│  ├─ 19_v0_1_alpha_retest_readiness_kit.md
│  ├─ 20_v0_1_alpha_retest_evidence_log.md
│  ├─ CHARTER.md
│  ├─ CHARTER.roster.yaml
│  ├─ CHARTER.run.log.md
│  └─ architecture/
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
```

## 実行と検証

```bash
npm install
npm run dev
```

`npm run dev` は `apps/web` の Vite 開発サーバーを起動する。ローカル確認URL:

```text
http://localhost:5173/
```

バックエンドAPIを起動する場合:

```bash
npm --workspace apps/server run dev
```

API確認URL:

```text
http://localhost:8787/v1/healthz
```

web は既定で `http://localhost:8787` の API を使うため、ローカル SQLite の DB 同期は追加の API 設定なしで動作します。別の API ホストへ接続する場合だけ `VITE_API_BASE_URL` を指定してください。

```bash
npm run dev
```

DB persistence API の認証は `Authorization: Bearer <signed-token>` を優先します。個人利用のローカル SQLite 運用では、サーバーに `IDEAMAP_AUTH_PERSONAL_MODE=true` を設定すると既定のローカル subject `local|default` で保存できます。サーバー側で署名検証する場合は、32文字以上の `IDEAMAP_AUTH_TOKEN_SECRET` を設定してください。ローカル開発で従来のブラウザ内 subject fallback を使う場合だけ、サーバーに `IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER=true` を設定します。

```bash
IDEAMAP_AUTH_PERSONAL_MODE=true npm --workspace apps/server run dev
IDEAMAP_AUTH_TOKEN_SECRET=<32文字以上のランダムな値> npm --workspace apps/server run dev
VITE_IDEAMAP_DEV_AUTH_TOKEN=<開発用signed-token> npm run dev
```

本番の Auth provider 連携では、provider の JWKS / issuer / audience をサーバーに設定します。Clerk / Auth0 / Supabase Auth などが発行する RS256 JWT の `sub` が DB の `externalSubjectId` になります。

```bash
IDEAMAP_AUTH_JWKS_URL=https://<provider>/.well-known/jwks.json
IDEAMAP_AUTH_ISSUER=https://<provider>/
IDEAMAP_AUTH_AUDIENCE=<api-audience>
IDEAMAP_AUTH_SUBJECT_CLAIM=sub
```

`VITE_IDEAMAP_DEV_AUTH_TOKEN` はブラウザ bundle に埋め込まれるため、本番用 token の置き場には使わないでください。本番では `configurePersistenceAuthTokenProvider(() => getSessionToken())` のように auth provider/session getter から token を渡す構成にしてください。

SQLite + Prisma persistence をローカルで確認する場合:

```bash
make db-migrate
```

既定の開発用接続先は `file:./.data/ideamap.dev.db` です。DB ファイルは `apps/server/.data/` 配下に作成され、git 追跡対象外です。別の SQLite ファイルを使う場合は `DATABASE_URL=file:/absolute/path/to/ideamap.db` のように指定してください。PostgreSQL 向けの旧 migration は `apps/server/prisma/postgresql_migrations_archive/` に保管しています。

検証コマンド:

```bash
npm --workspace apps/web run build:wasm
npm run build
npm test
npm run typecheck
python3 -m json.tool package_manifest.json
python3 -m json.tool apps/web/design_tokens.json
```

`build:wasm` はキャンバス自動整列の Rust/Wasm バイナリを更新するための任意コマンドです。通常のフロントエンド build は生成済み Wasm と TypeScript fallback で動作します。

## 推奨の読み順

1. `docs/00_executive_summary.md` で全体像を確認
2. `docs/22_domain_language.md` で「思考実験を育てる」ための用語を確認
3. `docs/02_mvp_scope.md` でMVP範囲を確認
4. `docs/03_ux_flows.md` と `docs/04_ui_design_spec.md` で体験・画面を確認
5. `docs/05_mindmap_interaction_spec.md` と `docs/06_ai_experience_spec.md` でコア仕様を確認
6. `docs/08_technical_architecture.md` と `docs/13_implementation_handoff.md` で実装検討
7. `docs/14_alpha_test_plan.md` と `docs/15_alpha_observation_template.md` でAlpha実験を実施
8. Alpha No-Go後は `docs/17_v0_1_ux_repair_charter.md`、`docs/19_v0_1_alpha_retest_readiness_kit.md`、`docs/20_v0_1_alpha_retest_evidence_log.md` でリテストを管理

## 重要な設計方針

- **マインドマップを作るサービスではなく、思考実験を育てるサービス** として設計する。
- AIは勝手に図を完成させるのではなく、**ゴースト候補** として候補を提示し、ユーザーが正式化する。
- UIは中央キャンバスを主役にし、右パネルは「詳細情報」ではなく **思考パネル** とする。
- MVPでは共同編集やスライド自動生成を後回しにし、**1人のユーザーがアイデアを実験計画まで進める体験** に集中する。

生成日: 2026-06-16
