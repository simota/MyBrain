# MyBrain

このリポジトリは、思考テーマ創出・深掘り・実験支援プロダクト **MyBrain** の設計資料と現在のローカルアプリケーション実装です。
コンセプトは **「曖昧な思考テーマを、試せる思考実験まで育てるAI思考キャンバス」** です。

## リポジトリ内容

```text
IdeaMap/
├─ README.md
├─ AGENTS.md
├─ CLAUDE.md
├─ package.json
├─ package-lock.json
├─ package_manifest.json
├─ apps/
│  ├─ web/
│  │  ├─ index.html
│  │  ├─ package.json
│  │  ├─ design_tokens.json
│  │  └─ src/
│  │     ├─ App.tsx
│  │     ├─ components/
│  │     ├─ data/
│  │     ├─ domain/
│  │     ├─ lib/
│  │     ├─ state/
│  │     ├─ theme/
│  │     ├─ wasm/
│  │     └─ main.tsx
│  ├─ server-rs/
│  │  ├─ Cargo.toml
│  │  └─ src/
│  │     ├─ main.rs
│  │     ├─ db.rs
│  │     ├─ auth.rs
│  │     ├─ events.rs
│  │     ├─ mcp.rs
│  │     └─ models.rs
│  └─ desktop/
│     ├─ package.json
│     └─ src-tauri/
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
│  ├─ architecture/
│  └─ specs/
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

## カラーテーマ

Web・デスクトップではマップ一覧の「テーマ」または編集中の「設定」から切り替えられます。「Hacker」は暗い方眼と発光する接続線、「付箋ボード」は色紙とテープで枝を表現します。選択は端末に保存され、マップの内容は変わりません。iOSでは同じ名前の配色を選べます。

## 表示形式を切り替える

編集画面の上部で、同じマップをマインドマップ、ロジックツリー、ピラミッド、マンダラ、自由配置のどれでも表示できます。切り替えても内容は変わりません。iOSには表示形式の切り替えがありません。

マンダラは3×3のマスで、中央のテーマの周りに子を並べ、その外側に各マスを中心にした3×3を描きます。「＋」のマスで追加し、Space で選択ノードを中心にできます。中心のノードで Space を押すと上の階層に戻ります。

## マップに枝をまとめて追加する

自由配置以外の表示で親にするノードを選び、下部の「一括入力」を押します。ノードにフォーカスがあるときは Shift + Enter でも開けます。複数行のテキストをノードに貼り付けると、その内容でプレビューが開きます。

1行につき1ノードです。行頭の空白を増やすと子になり、同じ字下げに戻すと同じ階層に並びます。空行は無視されます。プレビューの枝をクリックすると該当行を編集できます。「マップに追加」（⌘ / Ctrl + Enter）で確定し、追加した枝は一度の取り消しでまとめて戻せます。

入力欄では1行または複数行を選び、字下げボタンか ⌘ / Ctrl + ] で階層を下げ、⌘ / Ctrl + [ で戻せます。入力中の行に対応する枝がプレビュー内で強調されます。

## 大きなマップを移動する

マップ上で ⌘ / Ctrl + K を押すと、ノード名、表示ラベル、概要、詳細項目、Markdown本文を検索できます。↑ ↓ で候補を選び、Enter でそのノードを中央に表示します。Esc で検索を閉じます。

自由配置以外の表示では、マップが画面からはみ出すと、右下にミニマップが現れます。狭い画面では地図のアイコンで開けます。クリックやドラッグで表示位置を変えられます。ミニマップにフォーカスがあるときは矢印キーで移動し、Enter で選択ノードに戻れます。

## 実行と検証

```bash
npm install
npm run dev
```

`npm run dev` は `apps/web` の Vite 開発サーバーを起動する。ローカル確認URL:

```text
http://localhost:5173/
```

Rust バックエンドAPIを起動する場合:

```bash
npm run server:dev
```

API確認URL:

```text
http://localhost:8787/v1/healthz
```

web は既定で `http://localhost:8787` の API を使います。`make dev-all` は起動ごとのREST用トークンを生成し、APIとVite開発サーバーに渡します。別の API ホストへ接続する場合は `VITE_API_BASE_URL` を指定してください。

編集は端末内のドラフトに保存され、キャンバスごとのキューから700msの待機後に順番に同期されます。一覧へ戻ると保存待ちの内容を送信し、通信失敗時はドラフトを保持して接続復旧時・3秒ごとの確認・「同期」操作で再試行します。外部更新とのrevision競合では自動上書きを止めます。競合中の編集は「出力」からJSONとして保存できます。キャンバスのローカルIDは初回同期後も変わりません。

JSONインポートは、出力したJSON（`ideamap.export.v1`）と、手書きや外部ツールで作れる[ツリーJSON（`ideamap.tree.v1`）](docs/specs/tree_import_format.md)に対応します。ノード1〜200個、接続線・コメント各400個以下、要素の型・ID・参照・親子の循環を検証してから保存します。ラベル120文字・説明1000文字はUnicode文字数、Markdown本文20,000バイト・コメント本文4,000バイトはUTF-8バイト数で数えます。[不具合修正と検証記録](docs/24_persistence_bugfix_verification.md)に保存・MCP・入力操作の回帰検証を記載しています。

個人利用では `IDEAMAP_AUTH_PERSONAL_MODE=true` と32文字以上の `IDEAMAP_LOCAL_API_TOKEN` を設定し、同じ値を `Authorization: Bearer <local-token>` で送ります。トークンなしの個人モード起動は拒否されます。`IDEAMAP_LOCAL_API_TOKEN`・`IDEAMAP_AUTH_TOKEN_SECRET` が32文字未満の場合と、`IDEAMAP_AUTH_PERSONAL_SUBJECT`（個人モードの subject。既定 `local|default`）が200バイトを超える場合も、無視せず起動エラーにします。デスクトップではTauriが起動ごとに生成し、IPC経由でWebクライアントに渡します。REST用とMCP用のトークンは別です。署名トークン方式を使う場合は個人モードを無効にし、32文字以上の `IDEAMAP_AUTH_TOKEN_SECRET` を設定してください。`IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER=true` は信頼できる開発環境専用で、個人モードのトークン検証を迂回できません。

```bash
make dev-all
# 個別起動時は、同じ開発用トークンをAPIとWebに渡す
IDEAMAP_AUTH_PERSONAL_MODE=true IDEAMAP_LOCAL_API_TOKEN=<32文字以上の開発用トークン> npm run server:dev
VITE_IDEAMAP_DEV_AUTH_TOKEN=<同じ開発用トークン> npm run dev
IDEAMAP_AUTH_TOKEN_SECRET=<32文字以上のランダムな値> npm run server:dev
VITE_IDEAMAP_DEV_AUTH_TOKEN=<開発用signed-token> npm run dev
```

RESTは許可されたOriginとHostを検証し、POST／PUTと本文のあるコンテキスト削除に `Content-Type: application/json` を要求します。`IDEAMAP_ALLOWED_HOSTS` はホスト名のカンマ区切り（既定 `localhost,127.0.0.1,[::1]`）、`IDEAMAP_CORS_ORIGINS` は追加するOriginのカンマ区切りです。Host設定にはポートを含めません。mock AI ルート（`/v1/maps:generate` など）のレート制限は全ルート共有の 30 リクエスト／60 秒で、`X-Forwarded-For` は信頼しません。エラー応答の `x-request-id` は、送信値が128文字以内の英数字と `-` `_` `.` `:` のみの場合に限り反映し、それ以外はサーバーが UUID を発行します。

保存JSONはドラフト全体で8 MiB、HTTP本文はその値＋4 KiBまでです。ドラフト内の未知のフィールドはインポート時に拒否します。Markdownは原文を保存し、表示時にHTMLをテキスト化し、危険なURLを制限します。座標の `px`／`%` とコメントの `createdAt`／`createdAtLabel` は保存・インポートで保持します。

端末への書き込み失敗時もDB同期を続け、画面の「JSONを保存」からメモリ上の編集を退避できます。復元できないドラフトや別タブとの同時編集は自動で破棄せず、「確認・修正」から元のJSONを出力・修正し、別のキャンバスに復元できます。不要になったデータは「削除」でこの端末から消せます（元に戻せません。保存先に同期済みのマップは残ります）。詳細と回帰検証は[保存とREST保護の修正記録](docs/25_persistence_hardening.md)を参照してください。

本番の Auth provider 連携は後続実装対象です。現在の Rust API は local personal mode、trusted header fallback、内部 signed token をサポートします。OIDC/JWKS 連携は未実装です。

SSE更新通知も通常APIと同じBearerまたはtrusted subjectヘッダーで購読し、切断後は認証情報を再取得して接続します。desktopの現在マップ情報は画面のセッションID付きで報告・退出時にクリアし、10秒ごとの更新が30秒以上途絶えた場合やマップ削除後はMCPに返しません。

`VITE_IDEAMAP_DEV_AUTH_TOKEN` はブラウザ bundle に埋め込まれるため、本番用 token の置き場には使わないでください。本番では `configurePersistenceAuthTokenProvider(() => getSessionToken())` のように auth provider/session getter から token を渡す構成にしてください。

ローカル MCP endpoint を手動確認する場合は、通常の `/v1` API 認証とは別に MCP 専用 token を設定します。MCP は server dev では既定で無効で、`MYBRAIN_MCP_ENABLED=true` のときだけ `POST /mcp` が登録されます。HTTP MCP client 向けに `initialize` / `notifications/initialized` / `ping` と tool calls に対応しています。

```bash
MYBRAIN_MCP_ENABLED=true MYBRAIN_MCP_TOKEN=<local-mcp-token> npm run server:dev
```

```bash
curl -s http://localhost:8787/mcp \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <local-mcp-token>' \
  -d '{"jsonrpc":"2.0","id":"tools","method":"tools/list"}'
```

MCP の有効化とクライアント設定は `docs/specs/mcp_server_setup.md`、LLM/MCP クライアント向けの呼び出し規約は `docs/specs/mcp_server_llm_guide.md` を参照してください。
Claude Code に登録する MCP server name は `mybrain` を使ってください。

SQLite のデータディレクトリと schema は Rust API が起動時に自動作成します。事前の DB 準備コマンドはありません。

既定の開発用接続先は `file:.data/ideamap.dev.db` で、相対パスは API を起動したディレクトリ（`npm run server:dev`／`make dev-server` ではリポジトリ直下）から解決されます。`.data/` は git 追跡対象外です。別の SQLite ファイルを使う場合は `DATABASE_URL=file:/absolute/path/to/ideamap.db` のように指定してください。

デスクトップアプリを起動する場合:

```bash
npm run desktop:dev
```

desktop mode では Tauri がローカルAPIを既定で `http://127.0.0.1:48787` に起動し、SQLite DB は OS の app data directory 配下に置かれます。`48787` が使用中の場合だけ動的ポートへ fallback します。MCP は desktop 起動時に既定で有効化され、起動ごとの local token が runtime config に渡されます。固定 token で外部クライアントから接続する場合は `MYBRAIN_MCP_TOKEN=<token>`、ポートを変える場合は `MYBRAIN_DESKTOP_API_PORT=<port>` を指定してください。無効化したい場合は `MYBRAIN_MCP_ENABLED=false` を指定してください。

内部向けの desktop packaged build:

```bash
npm run desktop:build
```

この build は `apps/server-rs` の release binary と `apps/web` の production build を作成し、Tauri bundle resources に local API sidecar を同梱します。macOS/Linux では `server-rs/ideamap-server`、Windows では `server-rs/ideamap-server.exe` が bundle 内の起動対象です。macOS の既定 internal smoke build は `.app` bundle までに限定し、DMG は `npm --workspace apps/desktop exec tauri build -- --bundles dmg` で外部配布 gate として明示的に作成します。Windows の smoke build は Windows 実機または Windows CI 上で実行し、`IDEAMAP_DESKTOP_API_BIN` を使わずに packaged app が起動することを確認してください。外部配布は macOS signing/notarization と Windows installer/code-signing readiness が通るまで release gate で止めます。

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

### iOS アプリ

`apps/ios/` に SwiftUI ネイティブの iOS / iPadOS 17+ クライアントがあります（[apps/ios/README.md](apps/ios/README.md)、設計は [docs/ios/](docs/ios/architecture.md)、[ADR-0005](docs/architecture/decisions/0005-ios-native-client.md)）。既存 API（`apps/server-rs`）に Bearer トークンで接続し、端末内保存＋DB 同期で編集します。UI 以外のロジックは Swift パッケージ `apps/ios/MyBrainKit` にあり、macOS / Linux でテストできます。

```bash
cd apps/ios/MyBrainKit && swift test            # ロジック（Linux 可）
sh apps/ios/scripts/run_integration_tests.sh    # 実 API との契約テスト込み
open apps/ios/MyBrain.xcodeproj                 # アプリ（macOS + Xcode 15 以上）
```

## 推奨の読み順

1. `docs/00_executive_summary.md` で全体像を確認
2. `docs/22_domain_language.md` で「思考実験を育てる」ための用語を確認
3. `docs/02_mvp_scope.md` でMVP範囲を確認
4. `docs/03_ux_flows.md` と `docs/04_ui_design_spec.md` で体験・画面を確認
5. `docs/05_mindmap_interaction_spec.md` と `docs/06_ai_experience_spec.md` でコア仕様を確認
6. `docs/07_information_architecture_data_model.md`、`docs/08_technical_architecture.md`、`docs/13_implementation_handoff.md` で現在の実装構成を確認
7. `docs/14_alpha_test_plan.md` と `docs/15_alpha_observation_template.md` でAlpha実験を実施
8. Alpha No-Go後は `docs/17_v0_1_ux_repair_charter.md`、`docs/19_v0_1_alpha_retest_readiness_kit.md`、`docs/20_v0_1_alpha_retest_evidence_log.md` でリテストを管理

## 重要な設計方針

- **マインドマップを作るサービスではなく、思考実験を育てるサービス** として設計する。
- AIへの接点は外部エージェントからの **MCP 経由**(`POST /mcp` のツール群)で、サーバ側で検証されたうえで確定マップデータに反映される。フロントエンド内に AI クライアントやゴースト候補の機構は持たない。
- UIは中央キャンバスを主役にし、右パネルは「詳細情報」ではなく **思考パネル** とする。
- MVPでは共同編集やスライド自動生成を後回しにし、**1人のユーザーがアイデアを実験計画まで進める体験** に集中する。

生成日: 2026-06-16
