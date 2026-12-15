# majsoul-tracker

雀魂牌譜屋（`amae-koromo`）API から自分や他プレイヤーの四人麻雀（四麻）・三人麻雀（三麻）の段位戦データを対局別・日別にローカル SQLite へ保存し、任意の期間・直近試合数での戦績分析・期間比較（Before / After）・稼働/コンディション分析・運/実力分析・戦績エクスポートを行える個人用ローカル Web アプリケーションです。

> **注意**: 雀魂本体サーバーには一切アクセスせず、牌譜屋 API のみを使用します。リクエストはすべて直列実行＋ウェイト（既定 `1500ms`）を挟み、更新がある日のみ差分取得します。

---

## 主な機能

* **四麻（`pl4`）・三麻（`pl3`）完全分離管理**：金の間・玉の間・王座の間／東風・半荘の計12モード対応。日付範囲・直近試合数（全期間対応）による絞り込みをタブごとに独立保持し、フィルタ・トグル設定を `localStorage` に永続化
* **マルチプレイヤー対応 & ローカル SQLite 保存**：
  * 自分のデータは `data/majsoul.db`、他プレイヤーは `data/players/<playerId>/majsoul.db` で分離管理（生 JSON 保存、JST（UTC+9）基準の日別集計、レジューム対応一括取得、差分自動更新）
  * ヘッダーからのプレイヤー切替と「プレイヤー管理」モーダル（追加・期間指定バックグラウンド取得・進捗表示/中断・名前/メモ編集・削除）に対応
* **ダッシュボード（牌譜屋風ダーク UI）**：
  * 基本戦績サマリー（平均順位・和銃差・和了率・放銃率・立直率・副露率・実対象期間表示）、均等基準ガイド線付き着順分布ゲージ（3色/4色）、**安定段位＆1戦あたり段位pt期待値**パネル
  * **和了・放銃の内訳円グラフ**：和了内訳（立直・副露・ダマ）／放銃相手内訳／放銃時の自分の状態（立直宣言牌・立直宣言牌除く・副露・門前）
  * **3モード切替グラフ**：`順位推移（20/50/100戦移動平均）` / `累積pt` / `段位推移（段位境界ライン付き）`＋**グラフ上のドラッグ操作による期間指定**（全タブへ一括反映可能）
  * ホバー表示の **段位マイルストーン**・**日付マイルストーン（30日以上の期間ブランク区切り線）**
  * 加重平均復元の詳細スタッツ（牌譜屋 0回=`null` 仕様を補正）、牌譜リンク付き対局履歴
* **運・実力分析（四麻・三麻対応）**：
  * **実力・内容スコア × 運・展開スコア** の2軸評価（`卓標準比` / `自分の通算比` 切替・信頼度表示）
  * 中央の安定圏を塗りつぶした **4象限マップ** と、日次/週次/月次の **2本折れ線推移グラフ**
  * スコアへの寄与度順による **要因ブレイクダウン**（非立直放銃率・順位運・痛い親かぶり損失など）
* **期間比較（Before / After）**：任意2期間（日付プリセット・試合数指定・マイルストーン前後・段位推移グラフのドラッグ選択）での全指標（安定段位・1戦あたり段位pt期待値含む）横並び比較・改善/悪化色分け
* **稼働・コンディション分析**：日次・週次・月次の着順積み上げ対局数＆平均順位/収支pt、稼働サマリー（稼働日数・1日最多・最長連続稼働）、時間帯別（JST 0〜23時・4区分）、セッション・メンタル分析（前戦着順別の継続率＆次戦成績・累計収支別の続行成績）、連続対局数別（期間別自動閾値＋ラス率/平均順位切替）パフォーマンス分析
* **戦績エクスポート**：表示中のタブ全体を **2x高解像度 PNG 保存**・**クリップボードコピー**・**オフライン閲覧可能な単一 HTML** として出力可能（匿名モード・対局履歴テーブル ON/OFF 対応、PNG/HTML は `data/downloads/YYYY-MM-DD/` へ自動保存）
* **マイルストーン管理**：「打ち方を変えた日」のメモ登録・編集・削除、グラフ縦線オーバーレイ、期間フィルタ連携
* **Windows タスクトレイ常駐 & PWA 対応**：`tray_app.py` / `start_majsoul-tracker.vbs` によるバックグラウンド常駐起動に対応

---

## セットアップ手順

### 1. 牌譜屋 API トークンの取得（必須）

本ツールで雀魂牌譜屋（`amae-koromo`）API からデータを取得するには、API トークン（Bearer トークン）が必要です。
牌譜屋の作者である **sapikachu** さんへメール等で連絡し、API トークンを発行してもらってください。取得したトークンは手順 3 の `.env`（`AMAE_API_KEY`）に設定します。

### 2. 依存パッケージのインストール

```bash
pnpm install
```

### 3. 環境変数ファイル（`.env`）の作成

`.env.example` をコピーして `.env` を作成し、ご自身の設定を記入します（`.env` は `.gitignore` で除外されています）。

```powershell
# PowerShell
Copy-Item .env.example .env
```

```dotenv
AMAE_API_BASE_URL=https://5-data.amae-koromo.com/api/v2
PLAYER_ID=あなたの牌譜屋プレイヤーID（数値）
ENABLED_GAME_TYPES=pl3,pl4
DEFAULT_GAME_TYPE=pl3
AMAE_API_KEY=発行してもらったBearerトークン
REQUEST_INTERVAL_MS=1500
DB_PATH=./data/majsoul.db
SERVER_HOST=127.0.0.1
SERVER_PORT=8812
WEB_HOST=127.0.0.1
WEB_PORT=3812
```

### 4. API 疎通確認

```bash
pnpm collector:probe
```

### 5. 初回データ取得（過去データ一括取得）

```bash
# 例: 2026-01-01 以降の全有効ルールを取得
pnpm collector:backfill -- --from 2026-01-01

# 全期間を取得する場合
pnpm collector:backfill

# ルール指定・強制再取得・対局履歴取得スキップ（日別スタッツ再開用）
pnpm collector:backfill -- --game-type pl3 --from 2026-06-01
pnpm collector:backfill -- --from 2026-11-01 --force
pnpm collector:backfill -- --game-type pl3 --skip-records

# 他プレイヤーのデータを別DB（data/players/<ID>/majsoul.db）へ取得
pnpm collector:backfill -- --player-id 12345678 --name "表示名" --memo "メモ" --from 2026-01-01
```

※途中で終了した場合や HTTP 429 が発生した場合でも、取得済みの日別スタッツはスキップされるため、同じコマンドを再実行すれば続きから再開できます。

### 6. Web アプリの起動

```bash
pnpm dev
```

* Web UI: `http://localhost:3812`
* ローカル API サーバー: `http://127.0.0.1:8812`

#### Windows タスクトレイ常駐起動（任意）

Python 依存（`pip install -r requirements-tray.txt`）をインストールすると、`start_majsoul-tracker.vbs`（または `pythonw tray_app.py`）からコンソールウィンドウを出さずにサーバー＋Web UI をタスクトレイ常駐で起動できます。

---

## 日次差分更新コマンド

```bash
pnpm collector:sync

# ルール指定・他プレイヤー指定での差分更新
pnpm collector:sync -- --game-type pl3
pnpm collector:sync -- --player-id 12345678
```

* 引数なしで実行すると、`.env` の `PLAYER_ID`（自分の DB）のみを更新します。
* 新規対局が 0 件の場合は `player_stats` 系 API を一切叩かずに即終了します。
* Web UI 右上の「今すぐ同期」ボタンからも、選択中プレイヤーの差分同期を手動実行できます。

---

## OS 定期実行の設定手順（1日1回の自動同期）

### Windows（タスクスケジューラ）

1. 「タスク スケジューラ」を開き、**「基本タスクの作成」** をクリック
2. 名前を `majsoul-tracker-sync` 等に設定し、トリガーを **「毎日」**（例：深夜 `04:00`）に設定
3. 操作は **「プログラムの開始」** を選択し、以下を設定：
   * **プログラム/スクリプト**: `powershell.exe`
   * **引数の追加**: `-ExecutionPolicy Bypass -Command "pnpm collector:sync"`
     * ※`fnm` 等のバージョンマネージャを PowerShell プロファイルで読み込んでいる環境でも動作するよう、`-NoProfile` は付けません。
     * ※ログを残したい場合：`-ExecutionPolicy Bypass -Command "New-Item -ItemType Directory -Force logs | Out-Null; pnpm collector:sync *>> logs\sync.log"`
   * **開始（オプション）**: リポジトリのフルパス（例：`C:\src\personal\majsoul-tracker`）
4. （任意）タスクのプロパティ →「設定」タブで「スケジュールされた時刻にタスクを開始できなかった場合、すぐにタスクを実行する」にチェック
5. 動作確認（コマンドプロンプト等で手動実行し、`前回の結果: 0` かつ Web UI 右上の「最終同期」が更新されることを確認）：
   ```cmd
   schtasks /run /tn "majsoul-tracker-sync"
   schtasks /query /tn "majsoul-tracker-sync" /v /fo list
   ```

### Linux（cron）

`crontab -e` で以下を追加（毎日 JST 04:00 実行の例）：

```cron
0 4 * * * cd /path/to/majsoul-tracker && /usr/local/bin/pnpm collector:sync >> /path/to/majsoul-tracker/logs/sync.log 2>&1
```

### macOS（launchd）

`~/Library/LaunchAgents/com.local.majsoul-tracker.sync.plist` を作成：

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>com.local.majsoul-tracker.sync</string>
    <key>WorkingDirectory</key>
    <string>/path/to/majsoul-tracker</string>
    <key>ProgramArguments</key>
    <array>
      <string>/opt/homebrew/bin/pnpm</string>
      <string>collector:sync</string>
    </array>
    <key>StartCalendarInterval</key>
    <dict>
      <key>Hour</key>
      <integer>4</integer>
      <key>Minute</key>
      <integer>0</integer>
    </dict>
    <key>StandardOutPath</key>
    <string>/path/to/majsoul-tracker/logs/sync.log</string>
    <key>StandardErrorPath</key>
    <string>/path/to/majsoul-tracker/logs/sync.err.log</string>
  </dict>
</plist>
```

登録コマンド：

```bash
mkdir -p /path/to/majsoul-tracker/logs
launchctl load ~/Library/LaunchAgents/com.local.majsoul-tracker.sync.plist
```

---

## 開発・検証コマンド

```bash
pnpm typecheck   # 全パッケージの TypeScript 型チェック
pnpm lint        # 全パッケージの Oxlint チェック
pnpm test        # Vitest 単体・統合テスト
pnpm build       # フロントエンド本番ビルド
```
