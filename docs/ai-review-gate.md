# AIレビュー必須チェックの試行

この試行は、公開リポジトリの `develop` を対象とする。GitHub App「AI Delivery Review Gate」は当該リポジトリだけにインストールし、Checksの書き込みとPull requestsの読み取りを持つ。署名に使う鍵は環境シークレットに置く。

## 初期設定

1. GitHub ActionsのEnvironment `ai-review-gate` を作り、デプロイ元のブランチを `main` のみに制限する。
2. Environment変数 `REVIEW_GATE_APP_ID` にGitHub AppのID、Environmentシークレット `REVIEW_GATE_PRIVATE_KEY` にAppのPEM形式秘密鍵を登録する。
3. このワークフローを含む変更を人間が `main` にマージしてから、`develop` 向けの試行PRを作成する。
4. Codexレビュー完了後、GitHub Actionsの「AI Review publisher」を `main` から実行する。PR番号と最新コミットの完全なSHAを指定し、最初は `publish` をオフにして発行前検証を行う。
5. `publish` をオンにして、専用Appが最新SHAに `AI Review` を発行することを確認する。模倣コメント・古いSHA・未完了レビュー・指摘ありで成功しないことも確認する。

## 自動発行の対象

Level 1として承認され、管理者が自動マージを予約した同一リポジトリの codex/ 作業ブランチだけを対象にする。宛先は develop に限定する。Codexのレビュー結果が投稿・更新されると、main 上のワークフローがAPIから最新コミットと発行元を照合し、AI Review を発行する。未完了や異なるSHAの結果では成功チェックを発行しない。指摘がある場合は人間の確認に回す。

自動マージの予約前にレビューが完了した場合は、手動実行を使う。コードのマージは既存のCIと専用Appの必須チェックが成功した後にGitHubが行う。main とLevel 2以上のマージは人間が判断する。

## 判定と限界

Codex App自身が投稿したPRコメントを、App IDとBot IDの両方で確認する。現在観測できる結果の形式は公式のチェックAPIではないため、形式が変わった場合は失敗側に倒す。試行では重大度を機械的に区別できないため、指摘がある場合は人間による確認に回す。PRコードを実行せず、発行用トークンをChecksの書き込みに限定する。

GitHub API読み取りの一時エラーは初回に加えて最大2回再試行する。Codexレビュー自体の再依頼と自動マージはこの試行ワークフローの対象外で、動作検証と権限の確認後に追加する。
