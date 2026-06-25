# Skin Pull Stretch

「Chikuwa Stretch Pinch」から派生した、手の皮膚をつまんで引っ張るカメラ作品です。

Repository folder: `segmentation-illusion`

## 動かし方

1. このディレクトリでローカルサーバーを起動します。

   ```sh
   python3 -m http.server 8080
   ```

2. `http://localhost:8080` をブラウザで開き、カメラを許可します。
3. 両手を映し、片方の親指と人差し指でもう片方の手に触れてからつまみます。
4. つまんだまま指を動かすと、接触部分の映像が引っ張られて伸びます。

画面左のメーターには、手検出モデルの設定（`HIGH`）とログインアカウント名が表示されます。
アカウント表示を変更する場合は `http://localhost:8080/?account=your-name` のように開くと、その名前がブラウザに保存されます。

## デモモード

カメラなしで変形を確認する場合は `http://localhost:8080/?demo=1` を開き、中央の手をドラッグします。

手の骨格は常に表示されます。画面右上の「塗り ON」で、手領域のセグメンテーション風の色塗りを切り替えられます。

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

## 変更記録

- Project folder was renamed from `skin-pull-stretch` to `segmentation-illusion`.
- Git repository was initialized.
- SAM / SlimSAM based hand-mask experiment was attempted on `sam-hand-mask`, but it was too heavy for the browser workflow and was removed from the current `main` working state.
- Current `main` state is back to the original MediaPipe Hands + WebGL skin-pull interaction without segmentation model loading.
- 2026-06-25: Created the first `main` baseline commit so VS Code can show real branches. Recreated `sam-hand-mask` as a parked branch from `main`; future experiments should be committed on their branch before switching back to `main`.
- 2026-06-25: Created `landmark-segmentation-overlay` for a lightweight real-time overlay: MediaPipe hand skeleton is always visible, and the hand region is approximated from landmarks with a blurred cyan fill.
- 2026-06-25: Updated the overlay experiment so the camera image no longer stretches; only the cyan segmentation-like hand fill stretches outward while pulling.
- 2026-06-25: Reworked the pull effect from repeated full-hand mask trails into a localized elastic patch from the pinch contact point, reducing draw work and making the color behave more like rubber.
- 2026-06-25: Created `performance-lighten-overlay` to reduce runtime cost: disabled canvas blur, switched MediaPipe Hands to FAST (`modelComplexity: 0`), lowered camera input to 960x540, and reduced joint-dot drawing to wrist and fingertips.
- 2026-06-25: Created `elastic-anchor-overlay` so the stretched color membrane stays embedded in the detected hand region: the base is attached to the nearest target-hand landmark and the two root corners are inset into the hand.
- 2026-06-25: Created `landmark-root-triangle-overlay` so the stretch root is explicitly formed from two target-hand landmarks plus the pinch contact point.
- 2026-06-25: Created `align-pinch-tip-overlay` so the stretched membrane tip and pink pull guide use the live pinching hand position instead of a delayed virtual tip.
- 2026-06-25: Simplified the `align-pinch-tip-overlay` HUD: only the stretch value remains in the upper-left overlay, and the no-hand state now shows a larger "手をかざしてみよう" prompt.
- 2026-06-25: Created `stretch-tuning-sliders` to expose three realtime controls for the elastic overlay: stretch length, membrane tension, and membrane width.
- 2026-06-25: Created `multiplayer-hand-pairs` from `stretch-tuning-sliders`: MediaPipe now tracks up to four hands, hand keys include the detection index to avoid left/right collisions, and multiple pinch pairs can stretch separate color membranes at the same time.
