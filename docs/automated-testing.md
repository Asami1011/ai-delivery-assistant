# 開発時の自動検証

Node.js 22、Docker Compose、Gitを使用する。作業ブランチのルートで実行し、ポートが既存環境と重複していないことを確認する。

## Backend

```powershell
docker build -t quality-backend ./backend
docker run --rm --network none quality-backend sh -ec 'touch .env && php artisan test'
docker run --rm --network none quality-backend vendor/bin/pint --test
docker run --rm --network none quality-backend vendor/bin/phpstan analyse --no-progress
```

## Frontend

```powershell
Push-Location frontend
npm ci
npm run test:unit
npm run typecheck
npm run lint
$env:NEXT_PUBLIC_API_URL = 'http://localhost:8300/api'
npm run build
Pop-Location
```

## ブラウザとWorktree

実行ごとに、他のWorktreeと重複しないプロジェクト名とポートを明示する。テストDBはプロジェクト内のPostgreSQLに作成される。ブラウザはフロントエンドからLaravelのデモ応答を取得する。実APIはこの検証の対象外とする。

```powershell
$env:E2E_FRONTEND_PORT = '3300'
$env:E2E_BACKEND_PORT = '8300'
$env:E2E_BASE_URL = "http://localhost:$env:E2E_FRONTEND_PORT"
$testProject = 'quality-worktree-a'
docker compose -p $testProject -f compose.e2e.yml up -d --build
Invoke-RestMethod "http://localhost:$env:E2E_BACKEND_PORT/api/health"
Invoke-WebRequest "$env:E2E_BASE_URL/"
Push-Location frontend
npx playwright install chromium
npm run test:e2e
Pop-Location
docker compose -p $testProject -f compose.e2e.yml stop
```

起動直後に応答がない場合は、ヘルスチェックが成功してからPlaywrightを実行する。ブラウザの証跡はダミー入力で取得し、ログやTraceを公開する前に内容を確認する。

## developの統合プレビュー

統合プレビューは develop の専用Worktreeで起動する。上記の手順でプロジェクト名に ai-delivery-develop-preview、Frontendポートに 3400、Backendポートに 8400 を指定する。ブラウザで `http://localhost:3400/` を開く前に、`http://localhost:8400/api/health` が `status: ok` を返すことを確認する。プレビューには別のテストDBとデモ応答を使う。develop の更新を反映する際は、専用Worktreeを対象コミットに更新してからイメージを再ビルドする。

## 公開前検査

コミット直前に `node scripts/check-public-files.mjs` と、Gitleaksのステージ済み差分検査を実行する。push直前に、対象リモートに含まれない送信予定の全コミットをGitleaksで再検査する。検出内容に秘密値を含めず、検査の失敗時は公開操作を停止する。CIの `Backend`、`Frontend`、`E2E`、`Secret Scan` は同じPRの先端で確認する。
