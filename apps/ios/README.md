# MyBrain for iOS

SwiftUI ネイティブの MyBrain クライアント（iOS / iPadOS 17 以上）。既存の Rust API（`apps/server-rs`）に接続し、Web・デスクトップ版と同じ思考キャンバスを端末内保存＋DB 同期で編集します。設計は [docs/ios/architecture.md](../../docs/ios/architecture.md)、決定記録は [ADR-0005](../../docs/architecture/decisions/0005-ios-native-client.md)。

## 構成

| パス | 内容 |
|---|---|
| `MyBrainKit/` | UI 非依存の Swift パッケージ（モデル・検証・自動整列・出力・REST/SSE・保存キュー・同期・エディタ）。macOS / Linux で `swift test` 可能 |
| `MyBrain/` | SwiftUI アプリ（`App/`, `Views/`, `Resources/`） |
| `MyBrainUITests/` | XCUITest（P0 の E2E） |
| `MyBrain.xcodeproj` | `scripts/generate_xcodeproj.py` で生成（`project.yml` は XcodeGen 用の同等定義） |

## 必要環境

- アプリ: macOS + Xcode 15 以上（iOS 17 SDK）
- ロジックのテストのみ: Swift 5.9 以上（macOS または Linux）
- 接続先: `apps/server-rs`（個人モード推奨）

## ビルド・起動

```sh
# 1) API を起動（リポジトリルートで。トークンは 32 文字以上）
IDEAMAP_AUTH_PERSONAL_MODE=true IDEAMAP_LOCAL_API_TOKEN=<token> npm run server:dev

# 2) Xcode で開いて MyBrain スキームを実行（Simulator は http://localhost:8787 にそのまま届きます）
open apps/ios/MyBrain.xcodeproj
#   またはコマンドライン:
xcodebuild -project apps/ios/MyBrain.xcodeproj -scheme MyBrain \
  -destination 'platform=iOS Simulator,name=iPhone 15' build
```

アプリの「設定」でサーバー URL とトークンを入力し、「接続をテスト」→「保存」。サーバー未設定・オフラインでも編集は端末に保存され、接続が戻ると同期します。

実機から Mac 上の API に接続する場合:

- サーバー側で LAN のホスト名/IP を許可する（例 `IDEAMAP_ALLOWED_HOSTS=localhost,127.0.0.1,[::1],my-mac.local`）。
- サーバーは既定で `127.0.0.1` で待ち受けるため、LAN から到達できる待ち受け設定またはリバースプロキシが必要です。
- アプリは http をローカルネットワーク（`localhost`, `*.local`, プライベート IP）にのみ許可します。インターネット越しは https を使ってください。
- 署名: Xcode の Signing & Capabilities で自分のチームを選択（`DEVELOPMENT_TEAM` は空で配布しています）。Bundle ID `jp.mybrain.ios` は仮です。

## テスト

```sh
# ロジック（macOS / Linux）
cd apps/ios/MyBrainKit && swift test

# 実バックエンドとの契約テストを含める（server-rs をビルド・起動して実行）
sh apps/ios/scripts/run_integration_tests.sh

# Web(TypeScript) 実装からパリティ用フィクスチャを再生成（TS 側の仕様を変えた時）
npx vitest run --config apps/ios/scripts/parity/vitest.config.ts

# Xcode プロジェクトの再生成と静的検証（Swift ファイルを追加・削除した時）
python3 apps/ios/scripts/generate_xcodeproj.py && python3 apps/ios/scripts/validate_xcodeproj.py

# UI テスト（macOS）
xcodebuild test -project apps/ios/MyBrain.xcodeproj -scheme MyBrain \
  -destination 'platform=iOS Simulator,name=iPhone 15'
```

## 操作

| 操作 | 内容 |
|---|---|
| 空白をドラッグ / ピンチ | パン / ズーム |
| カードをタップ | 選択（選択中をもう一度タップで Thinking Panel） |
| カードをドラッグ | 移動 |
| カードを長押し | 子ノード追加・パネル・接続・削除 |
| 空白をダブルタップ | 独立ノードを追加 |
| ⌘Z / ⇧⌘Z / ⌘N | 元に戻す / やり直し / 子ノード追加（ハードウェアキーボード） |
