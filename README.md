# BadgeManagement v0.1.3（参加状態の自動取得・検証版）

既存 BadgeManagement の main の index.html（blob 633421f79155ec8fc6c0972ded1ea4a779cf2930）をベースに改修しました。ServerManagementとは別のDiscordサーバー、別のFirebaseを使います。

## v0.1.3の追加
- 選択月の参加中★1・確認済みバッジなしを候補一覧に表示。未確認（空欄）は別の絞り込み。既存の星数は保持し、ボタン「なし」で数値0を明示的に保存。
- Discordの退出済み（紐付け済み）の人を選択・再取得・確認後、通常名簿から一括除外。名簿のキーと全月の履歴は保持し、「整理済み（履歴）」で参照。再参加時は差分保存で同一キーへ復帰。
- 実際のDiscordキックは未実装。本番の役割・権限、Worker、Firebaseルールは変更不要。

## v0.1.2の追加
- 星2以上の人数・絞り込み・一覧に変更。星1と未入力は含めない。退去判定やキック処理は未実装。

## v0.1.1の追加
- 管理対象外のDiscord ID（Worker環境変数 EXCLUDED_DISCORD_IDS）を人数・新規登録候補・既存の変更差分から除外。名簿や月別履歴は削除しない。

## 対応した内容
- 管理者ログイン（既存BadgeManagement Firebaseのメール・パスワード認証）
- Discordから名前・ID・参加状態を取得（Botを除外）。ロールの取得・管理は行いません。
- **差分プレビューのみ**ではFirebaseに書き込みません。確認して保存した場合のみ名簿を更新します。
- 登録済みDiscord IDで照合、参加中→退出済み／退出→参加中、Discord表示名変更を表示。
- 初回紐付け：同名候補を選択するボタン、既存名簿への紐付け、新規登録、保留。自動確定しません。
- 誤った紐付けは、解除して再取得・再選択できます。名前・星数は残ります。
- 名簿は検索・在籍状態・未紐付け・星2以上・星数未入力で絞り込みできます。
- 手入力で名前、バッジなし（0）・星1〜5、未入力、未紐付けメンバーの参加状況を管理できます。星の同じボタンを再度押すと未入力に戻る既存仕様を維持。
- 月別履歴、既存のメンバーID、星2以上の集計を保持しています。

**ロール管理・Discordキックは未実装。** 候補の表示は選択月の確認済み★1となし。

## 保存先
- 既存の Firebase Realtime Database の `members/<既存push ID>` と `badges/YYYY-MM/<既存push ID>` を変更せず使います。
- 名簿の紐付け時は既存メンバーのレコードに `discordId`, `discordGuildId`, `discordName`, `discordDisplayName`, `discordCheckedAt` を追加し、参加状態のみ更新します。IRIAM名と星数は上書きしません。
- 新規参加者は新しいpush IDを発行するため、既存の履歴との衝突はありません。
- 未紐付けの既存メンバーは、Discord一覧から見つからなくても退出扱いしません。
- 取得に失敗した場合や別の端末で名簿が変更された場合は保存しません。
- 元々の未紐付けメンバーの手動削除は残しています（全月履歴の削除確認あり）。紐付け済みのユーザーは退出後に一覧から整理できます。月別履歴の削除はしません。

## 構成
| ファイル | 用途 |
|---|---|
| index.html / app.js / reconcile.js / config.js | GitHub Pages側 |
| worker/index.js / wrangler.toml | BadgeManagement専用Cloudflare Worker |
| firebase/database.rules.example.json | 管理者限定ルールの例（未適用） |
| test/ | 合成データのテスト |
| docs/SETUP_JA.md | 設定・移行手順 |

この検証版はレビュー用です。本番main、Firebase、Discord、Cloudflareへの反映は接続設定と確認の後に行います。実際の動作には一度だけ設定が必要です。詳細は `docs/SETUP_JA.md` を参照してください。
