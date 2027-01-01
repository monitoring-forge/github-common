# monitoring-forge-github-common

このリポジトリは、 monitoring-forge 組織で管理している GitHub リポジトリの共通設定や同期対象をまとめたものです。

## 対象ファイル

- .github/workflows/pr-agent.yml
- .github/workflows/dependabot-auto-merge.yml
- .github/dependabot.yml
- .golangci.yml


## 同期先の定期チェック

毎週月曜 09:17（日本時間）に `Check files-sync targets` が monitoring-forge の
リポジトリ一覧と `.github/files-sync-config.yaml` を比較します。
Actions から main を選んで手動実行もできます。差分があれば github-common に
設定変更の PR を作成します。実際の同期はマージ後の次回リリース時です。

- 新規追加から github-common 自身、fork、アーカイブ済み、無効化済みを除きます。
  github-common が公開の場合、公開リポジトリだけを追加します。
- 既存の `CLIENT_ID` と `APP_PRIVATE_KEY` を使います。GitHub App から見えない
  リポジトリは検出できません。追加先にも同期用 App のアクセスを設定してください。
- 一覧にない既存の同期先は維持します。自動作成した PR が開いている間は
  重複作成や上書きをせず、追加の変更はその PR を閉じた後の実行で確認します。

### 同期先から除外する方法

`.github/files-sync-exclude.txt` に1行1件、次の形式で記載します。

```text
monitoring-forge/example
```

大文字小文字を区別せず完全一致で判定します。空行と # で始まる行は無視します。
登録済みの場合は一覧から削除する PR を提案します。除外設定だけでは同期は止まらないため、
次のリリースから除外するにはリリース前に一覧の変更もマージしてください。
配布済みファイルは削除しません。

## Dependabot と file-sync の自動マージ

### file-sync

同期先で `.github/workflows/dependabot-auto-merge.yml` が次の条件を確認します。
files-sync-action の即時マージは有効にしません。

- 作成者が `monitoring-forge-files-sync-action[bot]`（ID `312405152`）で、
  同一リポジトリの `files-sync/monitoring-forge-github-common-0` から
  デフォルトブランチへのドラフトでない PR に `automated` と `file-sync` の両ラベルがある。
- 差分は上記4ファイルの追加・変更だけで、変更したファイルの Git blob とモードが
  公開リポジトリ `monitoring-forge/github-common` の最新リリースと一致する。
  `.github/dependabot.yml` は同期元の `.github/dependabot-for-sync.yml` と比較する。
  新しいリリースで内容が変わった場合、古い差分はマージしない。
- 最新の PR コミットで `test.yml`（test / Tests）または `ci.yml`（CI）が成功している。
  両方が存在する場合は両方、`benchmark.yml` がある場合は PR の benchmark も必須。
  未起動・実行中・失敗・無効の必須 Workflow がある間はマージしない。
- 同じコミット・ブランチで push / pull_request の CodeQL 実行が確認できた場合も成功を待つ。
  Bot でスキップされる PR Agent、リリース用の tagpr / release は対象外。

同期対象ファイルや同期ブランチの命名を変更する際は、判定側も更新してください。
初回配布の PR は手動でマージしてください。新しい判定は同期先のデフォルトブランチに
反映されてから動作します。PR 作成前にテストが終了した場合はテストを再実行してください。

### Songmu/tagpr

`.github/workflows/dependabot-auto-merge.yml` を各リポジトリに同期します。
Dependabot の GitHub Actions 更新では `Songmu/tagpr` を専用の `tagpr` グループに分離し、
他の依存関係を含む PR は自動マージしません。既存の `dependencies` グループの PR でも、
実際の差分が tagpr の参照更新だけなら対象になります。メジャー更新も対象です。
変更できるのは既存の `.github/workflows/*.yml` / `*.yaml` 内の
`uses: Songmu/tagpr@...` の参照と同行のコメントのみです。

### Go モジュール

通常のバージョン更新では、以下の5モジュールの minor / patch 更新を
`golang-x` グループにまとめます。自動マージの判定には PR 名やグループ名を使わず、
セキュリティ更新を含めて以下の条件を適用します。通常更新の cooldown は7日です。
セキュリティ更新には cooldown が適用されません。

- 許可対象は `golang.org/x/sync`、`golang.org/x/sys`、`golang.org/x/term`、
  `golang.org/x/text`、`golang.org/x/time` です。
- 変更ファイルはルートにある既存の `go.mod` と `go.sum` の2つに限ります。
- `go.mod` では既存の require（間接依存を含む）の正式版 vX.Y.Z の同一メジャー内での
  引き上げだけを許可します。go、toolchain、replace、依存の追加・削除、整形変更も対象外です。
- `go.sum` では対象の旧版の行の削除と新版の行の追加だけを許可します。
  各新版のモジュール本体のハッシュが新たに追加され、対応する /go.mod のハッシュも
  更新後に存在することが必要です。既存の同一キーのハッシュ変更は拒否します。
  判定は差分と形式の確認に限られ、ハッシュの正当性は配布先の Go CI で検証してください。

対象を変更するときは、両方の Dependabot 設定、ワークフローの allowed、テストを合わせて更新してください。

### Dependabot の共通条件

上記いずれかの差分条件に加え、次の条件をすべて満たす場合にマージします。

- PR の作成者が `dependabot[bot]` で、同じリポジトリのブランチからデフォルトブランチへの PR である。
- `.github/workflows/test.yml` または `.github/workflows/ci.yml` の `test` / `Tests` / `CI` が成功した。
- 成功した実行が PR の最新コミットに対応し、再実行や新しい実行で置き換えられていない。

### マージ処理（共通）

`workflow_run` でテスト終了後に起動し、PR のコード・成果物・キャッシュは実行しません。
GitHub API にマージ対象のコミット SHA を渡し、判定後に追加されたコミットのマージを防ぎます。
App をブランチ保護・ruleset の bypass 対象に追加する必要はありません。既存の保護を維持してください。保護設定などでマージが拒否された場合は
Actions の実行が失敗します。条件を解消した後、対象 PR のテストを再実行してください。
GitHub の「Allow auto-merge」設定には依存しません。

### 導入

事前に、既存 GitHub App を全対象リポジトリへインストールし、Actions Secrets の
`CLIENT_ID` と `APP_PRIVATE_KEY` を各リポジトリから利用可能にしてください。
Organization Secrets の場合は対象リポジトリへの公開範囲も確認してください。
App は Contents / Pull requests の読み書き権限を使用します。同期 PR が Workflow ファイルを変更する場合のみ、マージ用トークンに Workflows の書き込み権限も要求します。
Actions の読み取りは標準の `GITHUB_TOKEN` で行うため、App への追加権限は不要です。

1. この変更を `main` にマージし、通常の tagpr リリースを行います。
2. リリース時の既存のファイル同期により、設定されたリポジトリに同期 PR が作成されます。
3. 各同期 PR をマージすると有効になります。`github-common` 自身はこの変更のマージで有効になります。
4. すでにテストが終了している Dependabot PR は、導入後にテストを再実行すると判定されます。

テストが存在しない、または成功しない場合は自動マージされません。
テストと差分の確認には読み取り専用の `GITHUB_TOKEN` を使い、対象が見つかった場合のみ、
現在のリポジトリに限定した GitHub App トークンを発行してマージします。
そのため、マージ後の `push` を起点とするテスト・tagpr も起動します。
tagpr 側のトークン設定は変更しません。Secrets が未設定の場合はマージせず失敗します。
他の必須チェックがテストより遅れて終了する場合も、完了後にテストを再実行してください。

### 検証

`github-common` で `node --test tests/*.test.cjs` を実行します。
実際に同期するワークフロー内のスクリプトを、GitHub API の応答を模擬して検証します。
この検証用の `test.yml` と `tests/` は他のリポジトリには同期しません。
