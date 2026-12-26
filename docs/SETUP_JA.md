# 初回セットアップ（BadgeManagementのみ）

## 0. 既存データと現行版の保護
1. Firebase Console で **badge-management-71209** プロジェクトを選択する。
2. Realtime Database のデータをJSONでエクスポートしてローカルに保管する。名簿を含むためGitHubに置かない。
3. 既存のDatabase Rulesもテキストで保管する。ServerManagementのFirebase（server-b9730）には何もしない。
4. GitHubのBadgeManagementの現行index.htmlを保持し、テスト完了まではmainと公開ページを置き換えない。

## 1. Firebase管理者認証
- BadgeManagementのFirebase Console → Authentication → Sign-in methodでメール/パスワードを有効化。
- Usersで管理者を登録し、そのUIDを控える（メールアドレスやDiscord IDではない）。
- 許可する管理者を決め、Authenticationの承認済みドメインに `kumatto2062-dev.github.io` を設定。
- Database Rulesの現在の内容を確認する。既存の公開ルールを使い続けないこと。
- 同梱の `firebase/database.rules.example.json` は管理者1人だけにmembers・badgesの読み書きを許可する例。REPLACE_WITH_ADMIN_UIDを実際のUIDに置き換える。複数人ならUIDの条件を追加する。
- 他アプリが同じDatabaseを利用する場合は、そのルールを消さないように既存ルールと統合する。上位パスに公開read/writeが残っていると保護されないため確認する。
- ルールを適用すると未ログインの旧ページが利用できなくなる場合があります。バックアップ・切替の確認後に適用し、最初はテストデータで確認してください。

## 2. Discordの読み取り用Bot
- BadgeManagementの対象サーバーに招待した専用Discordアプリ/Botを使用します。
- Discord Developer Portalのアプリ → Bot → **Server Members Intent** を有効化（参加者一覧取得に必要）。
- アプリを対象のサーバーにインストール（Botスコープ）。今回、Administrator・Manage Roles・Kick Membersは付与しないでください。
- Discordの開発者モードで、対象サーバーのIDを控えます。ServerManagementとは別のIDであることを確認します。
- Bot TokenはCloudflareのSecretにのみ保存します。チャット・GitHub・config.jsなどには貼り付けないでください。

## 3. Cloudflare Worker
- **新しいWorker名 badgemanagement** として、このZIPのworker/index.jsをデプロイします。servermanagementを上書きしないでください。
- wrangler.toml の設定名を使用してください。ローカルCLIの場合はNode.jsを用意し、Cloudflareにログインして、対象アカウントを確認してから `npx wrangler deploy` します。Cloudflare Dashboardから作成・設定しても構いません。
- Settings → Variables and Secrets に以下を設定します。

| 変数名 | 内容 | 種類 |
|---|---|---|
| DISCORD_TOKEN | 対象サーバー用のBot Token | Secret |
| DISCORD_GUILD_ID | BadgeManagement対象サーバーのID | Text |
| EXCLUDED_DISCORD_IDS | 集計・取り込みから除外するDiscord ID（複数はカンマ区切り、任意） | Text |
| ADMIN_UIDS | 手順1のFirebase管理者UID（複数はカンマ区切り） | Text |
| FIREBASE_WEB_API_KEY | BadgeManagementのWeb APIキー（wrangler.toml設定済み） | Text |
| ALLOWED_ORIGINS | https://kumatto2062-dev.github.io | Text |

- 今回Firebaseのサービスアカウント秘密鍵は不要です。WorkerはFirebase認証の確認とDiscordのGET取得だけを行います。
- 発行されたWorker URLの末尾に `/health` を付けて開き、`{"ready":true}` が返ることを確認。これはWorkerの稼働確認のみで、Discord接続確認ではありません。

## 4. フロント側設定・検証
1. config.jsの `apiBase:""` に作成したBadgeManagement専用Worker URLを設定（末尾の/apiは不要）。
2. GitHubのBadgeManagementに index.html、app.js、reconcile.js、config.js を置く。テスト用ブランチやローカルのHTTPサーバーで動作確認し、問題がなければ公開版に切り替える。
3. ローカルで確認する場合は `python -m http.server 8080` などを使用し、WorkerのALLOWED_ORIGINSに `http://localhost:8080` を追加（カンマ区切り）。Firebase認証の承認済みドメインにもlocalhostを追加する必要がある場合があります。テスト後に不要なローカル許可は削除する。
4. 管理者としてログインできるか、元の名簿や既存の各月の星数が表示されるか確認してください。
5. Discord参加者を取得します。ここでは本番名簿は変更されません。
6. 初回は未紐付けの既存名簿とDiscord参加者を確認。名前が同じだけで本人と確定しないこと。同名候補ボタンは選択の補助で、確認なしでは保存しません。分からない人は保留にできます。
7. 確認後に差分保存を実行。新規、既存紐付け、既存の状態変更を確認します。
8. 再取得時に同じ人を重複登録しないこと、手動入力済み星数が残っていることを確認します。

## 5. 今回の仕様外
- Discordのロールの取得・管理・付与なし。
- Discordへのキック等の変更リクエストなし。
- 月別の実際のIRIAM星数は手入力のまま。未入力を星0とは扱わない。
- 退去候補の判断基準・実行条件・例外等は相談して決定する。

## テスト
Node.js 22以降を使用し `npm test` / `npm run check` を実行。
ブラウザ検証はPlaywright/Chromiumを別途用意し、`PLAYWRIGHT_MODULE` と `CHROME_BIN` 環境変数を適宜指定して `node test/browser.cjs` で実行できます。実際のFirebase・Discordとの通信は行いません。
