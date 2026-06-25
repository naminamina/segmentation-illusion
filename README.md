# Skin Pull Stretch

「Chikuwa Stretch Pinch」から派生した、手の皮膚をつまんで引っ張るカメラ作品です。

Repository folder: `segmentation-illusion`

## 動かし方

1. このディレクトリでローカルサーバーを起動します。

   ```sh
   python3 -m http.server 8080
   ```

   もし `8080` が使われている場合は、次のように別ポートで起動します。

   ```sh
   python3 -m http.server 8081
   ```

2. `http://localhost:8080` または `http://localhost:8081` をブラウザで開き、カメラを許可します。
3. 両手を映し、片方の親指と人差し指でもう片方の手に触れてからつまみます。
4. つまんだまま指を動かすと、接触部分の映像が引っ張られて伸びます。

画面左のメーターには、手検出モデルの設定（`HIGH`）とログインアカウント名が表示されます。
アカウント表示を変更する場合は `http://localhost:8080/?account=your-name` のように開くと、その名前がブラウザに保存されます。

## デモモード

カメラなしで変形を確認する場合は `http://localhost:8080/?demo=1` を開き、中央の手をドラッグします。

画面右上の「骨格 OFF」で手のランドマーク表示を切り替えられます。

## Git / Codex 作業ルール

- `main` は動作する基準状態として扱います。
- 新しい実験や実装は、必ず作業ブランチを切ってから行います。

  ```sh
  git switch -c feature-name
  ```

- `main` に戻すときは、作業ブランチ上で変更をコミットしてから戻ります。未コミットのまま `main` に戻りません。

  ```sh
  git add .
  git commit -m "Describe the experiment"
  git switch main
  ```

- 実験が微妙だった場合も、作業ブランチは履歴として残します。`git switch -C main` のようにブランチを上書きする戻し方は使いません。
- VS Code のターミナルやステータスバーにブランチが出ない場合は、まず初回コミットがあるか確認します。Git は初回コミット前だとブランチ一覧や表示が空に見えることがあります。

## ブランチ対応表

| Branch | Commit | 内容 | 状態 |
| --- | --- | --- | --- |
| `main` | `fa44ca0` | 基準状態。MediaPipe Hands + WebGL の皮膚引っ張り表現。重いセグメンテーションモデルは読み込まない。 | 基準 |
| `sam-hand-mask` | `fa44ca0` | SAM / SlimSAM 系の手マスク案を試すために作ったブランチ。ブラウザ用途には重すぎたため現在は駐車。 | 駐車 |
| `landmark-segmentation-overlay` | `9a28ef2` | MediaPipe の手ランドマークから手領域を近似し、骨格を常時表示しつつシアンのセグメンテーション風塗りを重ねる。後半で局所的なゴム状パッチに変更。 | 実験 |
| `performance-lighten-overlay` | `5d911c5` | `landmark-segmentation-overlay` を軽量化。Canvas blur 削除、`modelComplexity: 0`、カメラ 960x540、関節点描画を削減。 | 良好 |
| `elastic-anchor-overlay` | `8693fe4` | 伸びる膜の根元をターゲット手の最近傍ランドマークに埋め込み、手の動きに追従するよう調整。 | 実験 |
| `landmark-root-triangle-overlay` | `34ff4bd` | 伸びる根元を、ターゲット手のランドマーク2点 + つまんでいる接地点の3点で作る。 | 実験 |
| `align-pinch-tip-overlay` | `6a83b25` | 伸ばす膜の先端とピンクのガイド点を現在のつまみ手の `pinch` 座標に合わせる。左上HUDは `STRETCH` だけに整理し、手が未検出のときは「手をかざしてみよう」を表示。 | 実験 |
| `stretch-tuning-sliders` | `1bec4c8` | `align-pinch-tip-overlay` から派生。右上に `伸び`、`張り`、`太さ` のリアルタイムスライダーを追加し、色膜の長さ・ベジェ曲線・幅を調整可能にした。 | 最新実験 |

ブランチの流れ:

```text
main
  -> landmark-segmentation-overlay
    -> performance-lighten-overlay
      -> elastic-anchor-overlay
        -> landmark-root-triangle-overlay
          -> align-pinch-tip-overlay
            -> stretch-tuning-sliders
```

## 変更記録

- Project folder was renamed from `skin-pull-stretch` to `segmentation-illusion`.
- Git repository was initialized.
- SAM / SlimSAM based hand-mask experiment was attempted on `sam-hand-mask`, but it was too heavy for the browser workflow and was removed from the current `main` working state.
- Current `main` state is back to the original MediaPipe Hands + WebGL skin-pull interaction without segmentation model loading.
- 2026-06-25: Created the first `main` baseline commit so VS Code can show real branches. Recreated `sam-hand-mask` as a parked branch from `main`; future experiments should be committed on their branch before switching back to `main`.
- 2026-06-25: Switched from `align-pinch-tip-overlay` back to `main` after committing the experiment, then added this branch map so each experiment can be identified from the main README.
- 2026-06-25: Updated the `align-pinch-tip-overlay` branch entry after simplifying the HUD to stretch-only and adding the no-hand prompt.
- 2026-06-25: Added `stretch-tuning-sliders` to the branch map after committing realtime controls for stretch length, membrane tension, and membrane width.
