# Development Log

Internal notes for the Skin Pull Stretch prototype. This file keeps branch history, implementation notes, and Codex work records that are too detailed for the public README.

## Original Project Notes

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

画面右上のスライダーで、伸び、張り、太さを調整できます。現在の伸び量はスライダー群の下に `STRETCH` として表示されます。

`塗り OFF` は半透明の手領域塗りとランドマークを表示します。`塗り ON` は手と伸びる三角形を不透明な青で塗り、ランドマークは表示しません。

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
| `main` | `current` | 本線。最新の採用版を置く。重いセグメンテーションモデルは読み込まず、MediaPipe Hands とランドマーク幾何で動かす。 | 本線 |
| `sam-hand-mask` | `fa44ca0` | SAM / SlimSAM 系の手マスク案を試すために作ったブランチ。ブラウザ用途には重すぎたため現在は駐車。 | 駐車 |
| `landmark-segmentation-overlay` | `9a28ef2` | MediaPipe の手ランドマークから手領域を近似し、骨格を常時表示しつつシアンのセグメンテーション風塗りを重ねる。後半で局所的なゴム状パッチに変更。 | 実験 |
| `performance-lighten-overlay` | `5d911c5` | `landmark-segmentation-overlay` を軽量化。Canvas blur 削除、`modelComplexity: 0`、カメラ 960x540、関節点描画を削減。 | 良好 |
| `elastic-anchor-overlay` | `8693fe4` | 伸びる膜の根元をターゲット手の最近傍ランドマークに埋め込み、手の動きに追従するよう調整。 | 実験 |
| `landmark-root-triangle-overlay` | `34ff4bd` | 伸びる根元を、ターゲット手のランドマーク2点 + つまんでいる接地点の3点で作る。 | 実験 |
| `align-pinch-tip-overlay` | `6a83b25` | 伸ばす膜の先端とピンクのガイド点を現在のつまみ手の `pinch` 座標に合わせる。左上HUDは `STRETCH` だけに整理し、手が未検出のときは「手をかざしてみよう」を表示。 | 実験 |
| `stretch-tuning-sliders` | `1bec4c8` | `align-pinch-tip-overlay` から派生。右上に `伸び`、`張り`、`太さ` のリアルタイムスライダーを追加し、色膜の長さ・ベジェ曲線・幅を調整可能にした。 | 実験 |
| `multiplayer-hand-pairs` | `15391d7` | `stretch-tuning-sliders` から派生。最大4手を検出し、複数のつまみペアが同時に別々の色膜を伸ばせるようにした。 | mainへ採用 |

ブランチの流れ:

```text
main
  -> landmark-segmentation-overlay
    -> performance-lighten-overlay
      -> elastic-anchor-overlay
        -> landmark-root-triangle-overlay
          -> align-pinch-tip-overlay
            -> stretch-tuning-sliders
              -> multiplayer-hand-pairs
```

## 実装メモ

このメモは `stretch-tuning-sliders` ブランチの `app.js` を基準にしています。現在の最新実験では、重い画像セグメンテーションAIは使わず、MediaPipe Hands のランドマークから幾何的に「手っぽい塗り」と「伸びる色膜」を作っています。

### ストレッチ計算

つまんでいる点は、親指先 `4` と人差し指先 `8` の中点です。

```js
const pinch = {
  x: (points[4].x + points[8].x) / 2,
  y: (points[4].y + points[8].y) / 2,
};
```

伸びる膜の先端 `tip` は、ターゲット手側の接地点 `contact` から、つまみ手の `pinch` 方向へ伸ばします。`伸び` スライダーは、この距離倍率 `stretchGain` です。

```js
function getGripTip(contact) {
  const puller = appState.hands.find((hand) => hand.key === appState.grip.pullerKey);
  if (puller) {
    return {
      x: contact.x + (puller.pinch.x - contact.x) * appState.tuning.stretchGain,
      y: contact.y + (puller.pinch.y - contact.y) * appState.tuning.stretchGain,
    };
  }
  return {
    x: contact.x + appState.visualDrag.x * appState.tuning.stretchGain,
    y: contact.y + appState.visualDrag.y * appState.tuning.stretchGain,
  };
}
```

表示用の `STRETCH` は、接地点から先端までの距離 `pullLength` を `effectRadius` で割って、`1.00x` から増える値にしています。

```js
const pullLength =
  appState.grip.active && contact
    ? distance(contact, getGripTip(contact))
    : Math.hypot(appState.visualDrag.x, appState.visualDrag.y) * appState.tuning.stretchGain;
const stretch = 1 + pullLength / Math.max(100, appState.grip.effectRadius * 1.08);
```

膜そのものは、根元2点、接地点、先端幅からベジェ曲線で描きます。`張り` スライダーは曲線の制御点と先端の締まり方に効きます。

```js
const controlLength = Math.max(24, length * (0.28 + tension * 0.14));
const rootPull = 0.16 + tension * 0.08;
const tipPull = 0.54 + tension * 0.16;

overlay.bezierCurveTo(
  origin.x + unit.x * controlLength + normal.x * startWidth * rootPull,
  origin.y + unit.y * controlLength + normal.y * startWidth * rootPull,
  tip.x - unit.x * controlLength * 0.46 + normal.x * endWidth * tipPull,
  tip.y - unit.y * controlLength * 0.46 + normal.y * endWidth * tipPull,
  endLeft.x,
  endLeft.y,
);
```

`太さ` スライダーは根元の幅 `baseWidth` に掛けています。先端幅 `tipWidth` は、引っ張り量 `pullRatio` と `張り` に応じて少し細くなります。

```js
const tension = appState.tuning.tensionGain;
const widthGain = appState.tuning.widthGain;
const pullRatio = clamp(pullLength / Math.max(80, hand.palmScale * 1.25), 0, 1);
const baseWidth = clamp(distance(base.left, base.right) * 0.55 * widthGain, 16, 64);
const tipWidth = clamp(
  baseWidth * (0.66 - tension * 0.08 - pullRatio * (0.1 + tension * 0.08)),
  8,
  38,
);
```

スライダーは `input` イベントで `appState.tuning` を直接更新します。再描画ループが常にこの値を読むので、リアルタイムに反映されます。

```js
function bindTuningSlider(input, output, key) {
  const update = () => {
    const value = Number(input.value);
    appState.tuning[key] = value;
    output.value = `${value.toFixed(2)}x`;
  };
  input.addEventListener("input", update);
  update();
}
```

### 手領域塗り

手の領域塗りは本物のセグメンテーションマスクではありません。MediaPipe Hands の21点ランドマークから凸包 `hull` を作り、それを少し外側に広げたポリゴンを塗っています。

```js
const points = landmarks.map(toScreenPoint);
const hull = convexHull(points);
const expandedHull = expandPolygon(
  hand.hull,
  hand.bounds.center,
  clamp(hand.palmScale * 0.14, 12, 34),
);
```

まず広げた凸包をシアンで塗ります。これが手のひら全体のベースになります。

```js
overlay.beginPath();
expandedHull.forEach((point, index) => {
  if (index === 0) overlay.moveTo(point.x, point.y);
  else overlay.lineTo(point.x, point.y);
});
overlay.closePath();
overlay.fill();
```

そのままだと指の隙間や細い指先が弱いので、骨格線を太いストロークでなぞって指の領域を足しています。

```js
overlay.lineWidth = Math.max(fingerWidth, palmWidth * 0.24);
for (const [start, end] of handConnections) {
  overlay.beginPath();
  overlay.moveTo(hand.points[start].x, hand.points[start].y);
  overlay.lineTo(hand.points[end].x, hand.points[end].y);
  overlay.stroke();
}
```

さらに主要な関節点だけ円で塗り足して、指先や関節まわりが途切れにくいようにしています。軽量化のため、全21点ではなく `skeletonJointIndices` だけを使います。

```js
for (const pointIndex of skeletonJointIndices) {
  const point = hand.points[pointIndex];
  overlay.beginPath();
  overlay.arc(point.x, point.y, jointRadius, 0, Math.PI * 2);
  overlay.fill();
}
```

描画順は、先に手領域塗り、その上に骨格、最後にグリップガイドです。

```js
for (const hand of appState.hands) {
  drawHandMask(hand, hand.key === appState.grip.targetKey);
}
for (const hand of appState.hands) {
  drawHand(hand, color, isTarget);
}
drawGripGuide();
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
- 2026-06-25: Added implementation notes for the stretch calculation and landmark-based hand-region fill, including concrete code snippets from `stretch-tuning-sliders`.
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
- 2026-06-25: Promoted `multiplayer-hand-pairs` into `main`.
- 2026-06-25: Removed demo mode completely from `main`: the demo button, `?demo=1` path, generated demo canvas, and pointer-drag demo handlers are gone.
- 2026-06-25: Simplified the guide copy: removed the intermediate "もう片方の手" prompt and now shows "手の甲をつまんで伸ばしてみよう" once any hand is visible.
- 2026-06-25: Moved the `STRETCH` value into the tuning panel under the sliders and removed the separate left-side meter UI.
- 2026-06-25: Changed the paint toggle behavior: `塗り OFF` keeps the previous translucent overlay with landmarks, while `塗り ON` renders opaque blue hand and stretch shapes without landmarks.
- 2026-06-25: Removed the persistent bottom guide bar. The centered prompt bar is now the only guide UI, showing either "手をかざしてみよう" or "手の甲をつまんで伸ばしてみよう" and hiding while stretched.
