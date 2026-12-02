# majsoul-tracker 要件定義書

## 1. プロジェクト概要・目的

雀魂牌譜屋（`amae-koromo`）のAPIから自分の四人麻雀（四麻）・三人麻雀（三麻）の段位戦データを対局別・日別にローカル保存し、任意の期間での戦績分析および期間比較（打ち方変更前後の検証）を行える個人用Webアプリケーションを構築する。

### 前提・制約事項

* **雀魂本体サーバーには一切アクセスしない**（アカウント保護のため、牌譜屋APIのみを使用する）。
* **対象は四麻・三麻の段位戦のみ**（金の間・玉の間・王座の間／東風・半荘の計12モード）。友人戦・銅の間・銀の間は対象外。
* ローカル実行を前提とし、ユーザー認証機能は不要。
* 外部API（牌譜屋サーバー）への負荷を抑えるため、**リクエストは直列実行＋ウェイト必須**とし、更新があった日のみ取得する差分更新を徹底する。

---

## 2. 技術スタック・リポジトリ構成

### 技術選定（TypeScript / ESM統一）

* **Runtime / Package Manager**: Node.js (LTS) / pnpm (`pnpm@12.25.1`, workspaces, `allowBuilds` で `better-sqlite3` / `esbuild` を許可)
* **Language**: TypeScript (`~7.0.2`, ESM `"type": "module"`, `strict: true`, `module/moduleResolution: "NodeNext"`, `verbatimModuleSyntax: true`, `erasableSyntaxOnly: true` ※`enum` 等の非消去構文は使用不可)
* **Linter / Test / Runner**: Oxlint（全パッケージ適用予定）, Vitest, tsx
* **Database**: SQLite（`better-sqlite3`、単一ファイル `data/majsoul.db`）
* **Backend API**: Hono (`@hono/node-server`)
* **Frontend**: React 19 + Vite 8 + Tailwind CSS v4 (`@tailwindcss/vite`) + Apache ECharts 6 + lucide-react
* **Validation**: Zod

### パッケージ責務と依存関係

* `@majsoul-tracker/shared`：ブラウザ・Node両対応の純粋TypeScript（`types: []`）。共通型定義、Zodスキーマ、モード定数、期間合算ロジックを担当。
* `@majsoul-tracker/collector`：SQLite DB層（接続・マイグレーション・リポジトリ）、牌譜屋APIクライアント、CLI収集バッチ（`probe` / `sync` / `backfill`）を担当。`@majsoul-tracker/shared` に依存。
* `@majsoul-tracker/server`：ローカルREST APIサーバー（Hono）。`@majsoul-tracker/shared` および `@majsoul-tracker/collector`（DB読み書き・手動同期ロジック）に依存。
* `@majsoul-tracker/web`：牌譜屋風ダッシュボードUI（React + Vite、ポート `3812`）。`@majsoul-tracker/shared` に依存。開発時は Vite プロキシで `/api` をローカルAPIサーバー（ポート `8812`）へ転送。

### ディレクトリ構成

```text
majsoul-tracker/
├── .env.example
├── .gitignore                   # node_modules/, dist/, .env, data/*.db*, logs/, *.log を除外
├── package.json                 # ルート共通スクリプト（build / typecheck / lint / test 等）
├── pnpm-lock.yaml
├── pnpm-workspace.yaml          # packages/*, allowBuilds(better-sqlite3, esbuild)
├── tsconfig.base.json           # 共通TypeScript設定
├── docs/
│   └── requirements.md          # 本要件定義書
├── data/                        # SQLite DB格納（.gitkeepのみGit管理、*.db*は除外）
│   └── .gitkeep
└── packages/
    ├── shared/                  # 共通型定義・Zodスキーマ・モード定数・期間合算ロジック（Node非依存）
    │   └── src/
    ├── collector/               # SQLite DB層・牌譜屋APIクライアント・CLI収集バッチ（probe / sync / backfill）
    │   └── src/
    ├── server/                  # ローカルREST APIサーバー（Hono）
    │   └── src/
    └── web/                     # 牌譜屋風ダッシュボードUI（React + Vite）
        └── src/
```

---

## 3. 外部API仕様（雀魂牌譜屋）

### 接続設定（`.env` 管理）

APIホスト名、プレイヤーID、APIキー等はハードコードせず、環境変数から読み込む。
（※既存の `.env.example` にある `PORT` / `MAJSOUL_API_KEY` は、Phase 1で以下のキー構成へ更新・統一する。）

| 環境変数 | 説明 | 設定例 |
| --- | --- | --- |
| `AMAE_API_BASE_URL` | 牌譜屋データAPIの共通ベースURL | `https://5-data.amae-koromo.com/api/v2` |
| `PLAYER_ID` | 対象の雀魂プレイヤーID（牌譜屋上の数値ID） | `12345678` |
| `ENABLED_GAME_TYPES` | 同期対象のルール（カンマ区切り） | `pl3,pl4` |
| `DEFAULT_GAME_TYPE` | UI初期表示のルール | `pl3` |
| `AMAE_API_KEY` | APIキー（取得した場合のみ・任意） | （空文字可） |
| `REQUEST_INTERVAL_MS` | APIリクエスト間の待機時間（ms） | `1500` |
| `DB_PATH` | SQLiteファイルパス | `./data/majsoul.db` |
| `SERVER_PORT` | ローカルAPIポート（バックエンド） | `8812` |
| `WEB_PORT` | フロントエンド開発サーバーポート（Vite） | `3812` |

### ルール区分と対象モードID（計12モード）

APIパスは四麻が `${AMAE_API_BASE_URL}/pl4/...`、三麻が `${AMAE_API_BASE_URL}/pl3/...` を使用する。

| 卓 | 四麻・東風 (`pl4`) | 四麻・半荘 (`pl4`) | 三麻・東風 (`pl3`) | 三麻・半荘 (`pl3`) |
| --- | --- | --- | --- | --- |
| **金の間** | `8` | `9` | `21` | `22` |
| **玉の間** | `11` | `12` | `23` | `24` |
| **王座の間** | `15` | `16` | `25` | `26` |

### 取得対象エンドポイント（四麻・三麻共通系統）

1. **`player_records`**: 1戦ごとの対局履歴（牌譜UUID、開始・終了時刻、モードID、各プレイヤーの素点・順位・段位pt変動等）
2. **`player_stats`**: 指定期間の基本戦績（対局数、各着順率、平均順位、飛び率、段位情報等）
3. **`player_extended_stats`**: 指定期間の詳細スタッツ全部（総局数、和了率、放銃率、立直率、副露率、平均打点、平均銃点、立直収支、先制率、一発/裏ドラ率、和了巡目、最大連荘等）

> **実装上の重要指示**: 各エンドポイントの正確なパス、クエリパラメータ仕様、レスポンスJSONのフィールド名（四麻・三麻間の差異を含む）は推測で決め打ちしないこと。必ずPhase 1の疎通確認コマンド（`collector:probe`）または本家 `SAPikachu/amae-koromo` リポジトリの定義を確認したうえで、`packages/shared` の型定義とスキーマを確定させること。

---

## 4. データ設計（SQLite）

### 設計原則

* **生JSON保存**: APIの将来変更や未利用項目への対応のため、`matches` および `daily_stats` にAPIの生レスポンスJSONをそのまま保存する。
* **タイムゾーン統一**: 日別集計の境界はすべて **JST（`Asia/Tokyo`, UTC+9）** の `00:00:00.000` 〜 `23:59:59.999` とし、日付文字列は `YYYY-MM-DD` 形式で格納する。
* **ルール分離**: すべての戦績データは `game_type`（`'pl4' | 'pl3'`）で明確に分離し、四麻と三麻が混在集計されないようにする。

### テーブル定義

#### 1. `matches`（対局履歴）

| カラム | 型 | 制約 / 説明 |
| --- | --- | --- |
| `uuid` | TEXT | PRIMARY KEY（牌譜UUID） |
| `game_type` | TEXT | NOT NULL, INDEX（`'pl4'` / `'pl3'`） |
| `start_time` | INTEGER | NOT NULL（Unix秒） |
| `end_time` | INTEGER | NOT NULL（Unix秒） |
| `date_jst` | TEXT | NOT NULL, INDEX（`YYYY-MM-DD`、JST基準） |
| `mode_id` | INTEGER | NOT NULL, INDEX（`8,9,11,12,15,16,21,22,23,24,25,26`） |
| `rank` | INTEGER | NOT NULL（自分の順位: 四麻 `1..4` / 三麻 `1..3`） |
| `score` | INTEGER | NOT NULL（最終持ち点） |
| `grading_score` | REAL | 段位pt変動 |
| `raw_json` | TEXT | NOT NULL（`player_records` の1対局分生JSON） |

#### 2. `daily_stats`（ルール別 × 日別 × モード別スタッツ）

| カラム | 型 | 制約 / 説明 |
| --- | --- | --- |
| `game_type` | TEXT | PK（複合キー、`'pl4'` / `'pl3'`） |
| `date_jst` | TEXT | PK（複合キー、`YYYY-MM-DD`） |
| `mode_id` | INTEGER | PK（複合キー、対象モードID） |
| `match_count` | INTEGER | NOT NULL（その日・モードの対局数） |
| `round_count` | INTEGER | NOT NULL（総局数、加重平均の重み用） |
| `stats_json` | TEXT | NOT NULL（`player_stats` 生JSON） |
| `extended_stats_json` | TEXT | NOT NULL（`player_extended_stats` 生JSON） |
| `updated_at` | TEXT | NOT NULL（ISO8601） |

#### 3. `milestones`（打ち方変更・検証メモ）

| カラム | 型 | 制約 / 説明 |
| --- | --- | --- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `game_type` | TEXT | NOT NULL（`'pl4'` / `'pl3'` / `'all'`） |
| `date_jst` | TEXT | NOT NULL（`YYYY-MM-DD`） |
| `title` | TEXT | NOT NULL（例：「押し引き基準を見直し」） |
| `memo` | TEXT | 詳細メモ |
| `created_at` | TEXT | NOT NULL |
| `updated_at` | TEXT | NOT NULL |

#### 4. `sync_logs`（同期実行ログ）

| カラム | 型 | 制約 / 説明 |
| --- | --- | --- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `game_type` | TEXT | NOT NULL（`'pl4'` / `'pl3'`） |
| `run_type` | TEXT | NOT NULL（`'sync'` / `'backfill'`） |
| `status` | TEXT | NOT NULL（`'success'` / `'no_update'` / `'rate_limited'` / `'error'`） |
| `new_matches_count` | INTEGER | NOT NULL DEFAULT 0 |
| `updated_days_count` | INTEGER | NOT NULL DEFAULT 0 |
| `message` | TEXT | エラー詳細や補足情報 |
| `executed_at` | TEXT | NOT NULL（ISO8601） |

---

## 5. 機能要件

### 5.1 データ収集CLI（`packages/collector`）

1. **疎通確認コマンド（`collector:probe`）**
   * `ENABLED_GAME_TYPES` ごとに `player_records`（直近数件）、`player_stats`、`player_extended_stats` を各1回ずつ取得し、HTTPステータス・レート制限（429等）の有無・レスポンスサンプルJSONを出力する。

2. **差分自動更新コマンド（`collector:sync`）**
   * OSスケジューラ（Windowsタスクスケジューラ / cron / launchd）から1日1回以上自動実行される前提で設計する。
   * `ENABLED_GAME_TYPES` に含まれる各 `game_type` について順番に以下を実行する：
     1. `matches` から該当 `game_type` の最新 `start_time` を取得する。
     2. 最新の `player_records` を取得し、ローカル未保存の対局（新規UUID）が存在するか判定する。
     3. **新規対局が0件の場合は即終了**（`sync_logs` に `no_update` を記録し、`player_stats` 系のAPIは一切叩かない）。
     4. 新規対局を `matches` にUPSERTし、該当対局に含まれる `(date_jst, mode_id)` のユニークな組み合わせを抽出する。
     5. 抽出した `(date_jst, mode_id)` ごとに、該当日のJST `00:00:00〜23:59:59` を指定して `player_stats` と `player_extended_stats` を取得し、`daily_stats` にUPSERTする（各リクエスト間に `REQUEST_INTERVAL_MS` の待機を入れる）。

3. **過去データ一括取得コマンド（`collector:backfill`）**
   * `--game-type pl3|pl4|all`、`--from YYYY-MM-DD`、`--force` オプションに対応する。
   * 対象期間の `player_records` をページネーションで取得して `matches` に保存し、対局が存在した `(game_type, date_jst, mode_id)` のみ `daily_stats` を取得する。
   * **レジューム対応**: すでに `daily_stats` に存在する `(game_type, date_jst, mode_id)` はスキップし、途中終了やHTTP 429が発生しても再実行で続きから再開できるようにする（`--force` 指定時のみ上書き再取得）。

4. **レート制限・エラー耐性**
   * HTTP 429（CAPTCHA / レート制限）または 5xx を受け取った場合は、連続リクエストを行わず安全に中断し、`sync_logs` に `rate_limited` または `error` として記録する。

### 5.2 任意期間のオフライン再集計ロジック（`packages/shared`）

SQLite内の `matches` と `daily_stats` から、指定された `game_type`・期間（`from` 〜 `to`）・モードID群の合算スタッツをオフラインで算出する。

* **基本戦績（厳密値）**: `matches` テーブルから直接算出（対局数、着順回数・着順率、平均順位、平均素点、飛び率、最大/最小素点、段位pt変動累計）。
* **詳細スタッツ（加重平均による復元）**: `daily_stats` の `extended_stats_json` を合算する。指標ごとに適切な分母を用いて重み付け合算すること。
  * **総局数（`count`）を分母とする率**（和了率、放銃率、立直率、副露率、ダマ率、流局聴牌率 等）：
    $$\frac{\sum (\text{rate}_i \times \text{count}_i)}{\sum \text{count}_i}$$
  * **イベント回数を分母とする指標**：
    * 和了系（平均和了点、ツモ率、裏ドラ率、和了巡目 等）：分母＝推定和了回数（$\text{和了率}_i \times \text{count}_i$）
    * 放銃系（平均放銃点、放銃時立直率 等）：分母＝推定放銃回数（$\text{放銃率}_i \times \text{count}_i$）
    * 立直系（立直和了率、立直放銃率、先制率、一発率、立直収支 等）：分母＝推定立直回数（$\text{立直率}_i \times \text{count}_i$）
    * 副露系（副露後和了率、副露後放銃率 等）：分母＝推定副露回数（$\text{副露率}_i \times \text{count}_i$）
  * **最大値系**（最大連荘、最大和了点 等）：期間内の最大値（`max`）を採用。
  * **四麻・三麻固有項目**: 実レスポンスで片方のルールのみ存在するフィールドは、欠損値（`null` / `undefined`）を安全に扱う。
* **テスト**: Vitest により、四麻・三麻それぞれの複数日合算、欠損データ、0除算境界ケースの単体テストを実装する。

### 5.3 バックエンドAPI（`packages/server`）

すべての分析系エンドポイントは `gameType`（`pl4` | `pl3`）を必須またはデフォルト付きで受け取る。

* `GET /api/config` : デフォルトルール（`DEFAULT_GAME_TYPE`）、有効ルール一覧、利用可能なデータ期間（最古日・最新日）を返す。
* `GET /api/overview?gameType=&from=&to=&modes=` : 指定期間・モードの合算基本戦績＋詳細スタッツを返す。
* `GET /api/compare?gameType=&fromA=&toA=&fromB=&toB=&modes=` : 期間Aと期間Bのスタッツおよび全項目の差分（`B - A`）を返す。
* `GET /api/trends?gameType=&from=&to=&modes=&granularity=day|week|month` : 期間内の主要スタッツ（平均順位、和了率、放銃率、立直率、副露率、平均打点等）の時系列配列を返す。
* `GET /api/matches?gameType=&from=&to=&modes=&limit=&offset=` : 対局履歴一覧（雀魂牌譜再生URL付き）と、順位推移・移動平均描画用の系列データを返す。
* `GET /api/milestones?gameType=` / `POST /api/milestones` / `PUT /api/milestones/:id` / `DELETE /api/milestones/:id` : マイルストーンのCRUD（指定 `gameType` および `'all'` を返却）。
* `GET /api/sync/status` / `POST /api/sync/run` : ルール別の最終同期ステータス確認と、UIからの手動差分同期実行（多重実行防止ロック付き）。

### 5.4 Web UI（`packages/web`）

雀魂牌譜屋のダークテーマ・情報整理をベースにしつつ、四麻・三麻の切り替えと期間比較に特化したUIを構築する。

1. **共通ヘッダー / グローバルフィルタ**
   * **ルール切替タブ（三麻 / 四麻）**: 選択ルールに応じて、着順分布（3色 / 4色）、平均順位の基準線（`2.00` / `2.50`）、初期持ち点表記（`35,000` / `25,000`）、対象モード一覧を動的に切り替える。
   * **期間指定**: 任意日付ピッカー＋プリセット（直近7日 / 30日 / 90日 / 今月 / 全期間 / 選択マイルストーン以降）。
   * **モードフィルタ**: 全卓 / 東風のみ / 半荘のみ / 金・玉・王座の個別トグル。
   * **同期ステータス**: 最終同期日時の表示と「今すぐ同期」ボタン。

2. **ダッシュボード画面（牌譜屋再現メイン）**
   * **基本戦績サマリー**: 対局数、平均順位、着順分布の横積みゲージバー（1〜3位 または 1〜4位）、飛び率、平均素点、連対率（四麻はラス回避率も表示）。
   * **順位・ポイント推移グラフ（ECharts）**: 対局ごとの順位推移＋移動平均（直近20戦 / 50戦 / 100戦切替）。該当ルールの `milestones` を縦線（`markLine`）＋ツールチップでオーバーレイ表示する。
   * **詳細スタッツパネル**: 牌譜屋に準じたカテゴリ分け（基本・和了・放銃・立直・副露・流局等）で取得可能な全指標を一覧表示する。
   * **対局履歴テーブル**: 日時（JST）、卓・ルール、順位、素点、段位pt変動、牌譜リンク。

3. **期間比較画面（Before / After）**
   * 期間Aと期間Bをそれぞれ日付ピッカーまたはマイルストーン基準で選択可能にする。
   * 基本戦績・詳細スタッツの全項目を横並び比較し、差分（`B - A`）を改善／悪化の方向に応じた色分けでハイライト表示する（例：放銃率・平均順位の低下はプラス評価）。

4. **時系列トレンド画面**
   * 日次・週次・月次ごとの主要指標（平均順位、和了率、放銃率、立直率、副露率、平均打点等）の推移を折れ線グラフで表示し、マイルストーン線と重ねて変化を追えるようにする。

5. **マイルストーン管理画面（またはサイドドロワー）**
   * 「打ち方を変えた日」のルール区分（三麻 / 四麻 / 共通）・日付・タイトル・メモの登録・編集・削除を行える。

---

## 6. 開発フェーズ（実装順序）

1. **Phase 1: 基盤補完とAPI疎通確認**
   * 既存モノレポ構成に対して、不足パッケージ（`hono`, `@hono/node-server`, `zod`, `oxlint` の全パッケージ展開、`better-sqlite3` の `collector` 配置および `server -> collector` の `workspace:*` 参照）と、`.env.example` の更新、実行スクリプト（`collector:probe`, `collector:sync`, `collector:backfill`, `dev` 等）を整備する。
   * `collector:probe` を実装して `pl3` / `pl4` の実APIレスポンスを取得・検証し、`packages/shared` の型定義とZodスキーマを確定させる。

2. **Phase 2: DB層・収集バッチ・再集計ロジック**
   * `packages/collector` にSQLiteスキーマ初期化（マイグレーション）、`collector:sync`、`collector:backfill` を実装し、実データで差分更新とレジューム動作を確認する。
   * `packages/shared` に任意期間の加重平均再集計ロジックとVitest単体テストを実装する。

3. **Phase 3: バックエンドREST API**
   * `packages/server`（Hono）で全エンドポイントを実装し、ローカルSQLiteデータを用いた動作確認を行う。

4. **Phase 4: フロントエンドUIと運用ドキュメント**
   * `packages/web` に Vite の開発ポート（`3812`）および `/api` プロキシ（`http://localhost:8812`）を設定し、「ダッシュボード（牌譜屋再現） → マイルストーン管理 → 期間比較（Before/After） → 時系列トレンド」の順に実装する。
   * Oxlint / TypeScript型チェック / Vitest / Viteビルドがすべて通ることを確認し、起動手順とOS定期実行（Windowsタスクスケジューラ / cron / launchd）の設定手順を `README.md` にまとめる。
