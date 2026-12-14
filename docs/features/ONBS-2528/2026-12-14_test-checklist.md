# ONBS-2528 確認項目

AI チャット編集の「詳細設定 > AIモデル」の表記を、「推論なし・推論あり」から「スピード重視・複雑な処理向け」に変えた。
保存する値（`model`・`reasoning_effort`）は変えていないので、表記と、選んだものが今までどおり保存されることを確かめる。

- 修正: onboarding-manage-web `feature/ONBS-2528`（PR #1313）。`app/pages/ai/chats/[id]/index.vue` の `toLLMModelLabel`
- 環境: dev。検証用プロダクト 248（新 TS）。管理画面だけの変更で、配信 JS・デモサイトには関係しない
- スクリプト: `docs/testing/scripts/onbs-2528-label.mjs`（chrome-agent ＋ `login-dev-manage.mjs` でログインしてから流す）
- 作るもの: `[自動検証] ONBS-2528_YYYYMMDD_表記` の AI チャット 1 件。確認が終わったら `--cleanup` で消す
- プレビューからの質問はしない（OpenAI へ送る値は ONBS-2360 から変わっていない）

## 確認項目

| # | 項目 | 期待 | 結果 |
|---|---|---|---|
| D1 | 新規作成したチャットの AI モデルの表示 | gpt-6.1-terra（スピード重視）。`data.llm` は `{model: gpt-6.1-terra, reasoning_effort: none}` || gpt-6.1-terra（スピード重視）・`data.llm` も一致 ✅ |
| D2 | 選択肢の並びと表記 | `llm_models` の利用可能なモデルを priority 順に。`none` は（スピード重視）、`medium` は（複雑な処理向け）、空はモデル名だけ。「推論なし」「推論あり」が残っていない || gpt-6.1-terra（スピード重視）/ gpt-6.1-terra（複雑な処理向け）/ gpt-5.1 / gpt-5 / gpt-4.1。「推論」の語なし ✅（dev は gpt-5・gpt-4.1 がまだ選べる） |
| D3 | 「gpt-6.1-terra（複雑な処理向け）」を選ぶ | PATCH 200・`options` が `{model: gpt-6.1-terra, reasoning_effort: medium}`。開き直しても表示が「（複雑な処理向け）」 || PATCH 200・options 一致・開き直しても「（複雑な処理向け）」 ✅ |
| D4 | 「gpt-6.1-terra（スピード重視）」に戻す | PATCH 200・`options` が `{model: gpt-6.1-terra, reasoning_effort: none}`。開き直しても表示が「（スピード重視）」 || PATCH 200・options 一致・開き直しても「（スピード重視）」 ✅ |
| D5 | 確認後に作ったチャットを消した | 一覧に残っていない || `--cleanup` で削除。残り 0 件 ✅ |

## 本番（リリース後）

検証用プロダクト 392 で、既存のチャットは触らずに、確認用のチャットを作って D1・D2 を見て消す（`--env prod`）。

| # | 項目 | 期待 | 結果 |
|---|---|---|---|
| P1 | D1・D2 を本番の 392 で | dev と同じ | |
| P2 | 作ったチャットを消した | 一覧に残っていない | |
