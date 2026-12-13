# Price-Tag Assistant for Older Adults（價牌助手）

Computer Vision final project. Take a photo of a supermarket shelf price tag and the web app reads it,
works out the promotion (member price, multi-buy, buy-one-get-one…), and shows the price you will
actually pay in large print, with optional speech.

Older adults often photograph tags with glare from store lights, shaky hands, a tilted phone or in dim
aisles. Versions 15–18 handle these cases and measure how much each one hurts recognition.

**Design principle: never show a wrong number.** An older shopper will trust the number on screen, so a wrong
price is worse than no answer. When the app is unsure it says what it could not read and how to retake;
when it can read only the price of one item, it shows that and says what it could not work out.

## Repository layout

| Path | Contents |
|---|---|
| `web/` | The app (plain HTML/JS, runs in the browser; OCR by Tesseract.js, alignment by OpenCV.js) |
| `eval/` | Headless evaluation: runs the app's own code on photos and scores it; data generators |
| `data/real/` | 9 real price-tag photos taken by the team in one supermarket |
| `data/simulated/` | The same 9 photos with simulated older-adult problems (6 conditions) |
| `data/pairs/` | Simulated second photos from another angle with the glare moved (mild, strong) |
| `data/synthetic/` | 44 synthetic tags (new products, prices, promotions) on the 3 real tag layouts, plus a font check |
| `eval/answers.csv`, `eval/answers_synth.csv` | Ground truth |
| `results/` | Scores, raw outputs, charts and app screenshots |

## Run the app

Open `web/index.html` in Chrome or Edge (needs internet: the OCR library, Chinese model and OpenCV.js load from a CDN),
or serve the folder with any static server and open it on a phone. Choose a photo, then set quantity and membership.
To merge two photos of a glare tag, take them one after the other, or choose both at once with 選擇照片.

## System framework

1. **Exposure correction** *(v15)* – if the photo is clearly too dark, stretch brightness so the tag paper is near
   white and lift mid-tones with a gamma curve.
2. **Glare detection** *(v15, v18)* – a glare spot is either a colourless blob much brighter than the tag's white paper
   (≥ paper + 30 and ≥ 225), or *(v18)* a colourless bright island whose surrounding ring is coloured paper (e.g. a
   yellow tag) and ≥ 35 brighter than that ring. If the spot covers ≥ 1.5 % of the frame it is circled in red.
3. **Two-photo glare removal** *(v17)* – if the previous photo also had glare, align it to the new one:
   ORB features (3000) on 1000 px greyscale copies → ratio-test matching (0.75) → RANSAC homography
   (≥ 25 inliers, ≥ 30 % inlier ratio) → warp to full size. Alignment is accepted only if the two photos agree outside
   the glare (mean brightness difference ≤ 28). Inside the enlarged glare area, wherever the new photo is clearly brighter
   than the old one, the old photo's pixel is used. Photos of different tags fail these checks and are never merged.
4. **Blur detection** *(v17)* – variance of the Laplacian on an 800 px greyscale copy; below 100 the photo is blurred and
   the retake message says so.
5. **OCR** – Tesseract.js (`chi_tra` + `eng`) on a contrast-enhanced greyscale copy; one OCR worker is reused *(v15)*.
6. **Tag layout matching** – colour masks find the yellow/red/white label, the dominant price, struck-through
   prices and the promotion banner; lines are re-read with digit whitelists.
7. **Promotion parsing and pricing** – rules turn the text into a promotion type (sale, member, bundle, gift…)
   and compute the total for the chosen quantity and membership.
   *(v19)* For buy-X-get-Y offers the quantity is the number of items taken to the checkout, free ones included:
   買一送一 at 39 元 → 1 item 39, 2 items 39, 3 items 78, 4 items 78; the app also says when one more item would be free.
   A 買一送一 tag is recognised only if the price of one item is confirmed by an independent reading: the big price
   must match the layout match or the printed unit price (元/100g × size); on tags that print 平均一件, the printed
   單瓶XX元 must be twice the big number or read the same again on its own crop. Otherwise the app still asks to check.
   *(v19)* 第二件X折 (any fold 1–9.5, 65折 = 6.5, 半價 = 5): 2 items = price + price × X/10, the discounted item
   rounded **up** to a whole 元 (132 at 第二件7折 → 132 + 93 = 225). The fold must be read twice the same way (whole
   tag, then its own text line cropped and enlarged), and the price of one item confirmed as for 買一送一; on tags with
   平均一件 the big number must equal the average of the two items. Not with 會員, 限購, 任選 or glare.
8. **Safety checks before answering** *(v18)*
   * promotion wording that the calculation did not use (第二件, 買一…, 送…, 任二件, 折): show only the price of one item
     and name the promotion (*"這張價牌有「第二件」的優惠，系統目前無法自動計算…"*);
   * 會員 wording but no member price worked out: ask the user to check (the big number may be a member price);
   * glare and the promotion wording was not read: ask for a second photo from another angle (glare may hide 會員 / 第二件).
9. **Package size and unit price** *(v15, checked in v17)* – parse sizes such as `400g`, `101g*3入`, `130公克x3入`,
   `120張*4捲`; keep the size only if the tag's own printed unit price (e.g. `6.50元/100g`) agrees within 3 %.
10. **Big-price re-read and partial answer** *(v16)* – if step 7 is unsure, Otsu-threshold the photo, take digit-shaped
    connected components on light paper, keep the tallest row, crop it, resize to ~80 px digit height and read it twice
    (greyscale, black/white) with a digits-only whitelist. The printed price is shown only if both reads agree
    (confidence ≥ 70), no promotion words were read, no glare remains, the digits are dark (red big digits on these tags
    are promotional averages), OCR returned no fewer digits than digit shapes, and no smaller digits follow (19.5).
11. **Output** – large-print result card and speech, or a retake request that names the problem.

## Evaluation

```bash
cd eval
npm install                                   # tesseract.js, language data, opencv-js, playwright
python degrade.py ../data/real ../data/simulated
python pairs.py ../data/real ../data/pairs
python synth_dataset.py ../data/real ../data/synthetic
node run_app.js ../web out_clear.jsonl ../data/real/*.jpg
node run_app.js ../web out_pairs.jsonl "../data/pairs/mild/139195_0_A.jpg|../data/pairs/mild/139195_0_B.jpg"
python score.py answers.csv clear=out_clear.jsonl
```

`run_app.js` loads the real `web/` files in headless Chromium and serves the OCR library, models and OpenCV.js from
`node_modules`, so the numbers come from exactly the code users run. Every test starts from a clean state;
`a.jpg|b.jpg` feeds two photos one after the other. Each test is scored as

* **correct** – full answer; the price for 1 and for 2 items both match the ground truth
* **partial** – only the price of one item was shown, and it is right
* **wrong** – any price shown that does not match (full or partial); a wrong package size is counted separately
* **rejected** – the app asked for a retake or a check

**Coverage** = (correct + partial) / photos. **Wrong** must stay 0.

### Result 1 – real tags, one photo (9 tags per condition; seconds per photo on a 2-core cloud CPU)

| Condition | v14 | v15 | v16 | v17 | v18 (full + partial) | Wrong | v18 time |
|---|---|---|---|---|---|---|---|
| Clear photo | 8/9 | 8/9 | 9/9 | 9/9 | **9/9** (8 + 1) | 0 | 9.4 s |
| Glare, mild | 4/9 | 4/9 | 4/9 | 4/9 | 3/9 | 0 | 8.2 s |
| Glare, strong | 4/9 | 4/9 | 4/9 | 4/9 | 4/9 | 0 | 8.2 s |
| Shake blur, mild | 6/9 | 6/9 | 7/9 | 7/9 | **7/9** (6 + 1) | 0 | 9.4 s |
| Shake blur, strong | 1/9 | 1/9 | 2/9 | 2/9 | **2/9** (1 + 1) | 0 | 11.4 s |
| Tilted phone | 8/9 | 8/9 | 9/9 | 9/9 | **9/9** (8 + 1) | 0 | 8.8 s |
| Dim light | 1/9 | 5/9 | 5/9 | 5/9 | **5/9** | 0 | 15.4 s |
| **All 63 photos** | **32** | **36** | **40** | **40** | **39** | **0** | |

v18 gives up one mild-glare answer (a plain price under glare now asks for a second photo, because glare may hide
會員 or 第二件 wording); the two-photo merge in Result 2 wins it back.

![one-photo results](results/results_chart.png)

### Result 2 – two photos of a glare tag (simulated second photo from another angle)

The user takes photo A; if the app cannot answer, they take photo B of the same tag from a slightly different angle.

| Glare | One photo | Retake, no merge | Retake + merge (v18) | Wrong |
|---|---|---|---|---|
| Mild | 3/9 | 4/9 | **7/9** (4 + 3) | 0 |
| Strong | 3/9 | 4/9 | 4/9 | 0 |

![two-photo results](results/pair_chart.png)

* **Mild glare: merging raised answered tags from 3 to 7 of 9**, three more than simply retaking.
* **Strong glare**: all 6 merges aligned, but the two reflections were so large they overlapped, so the middle of the tag
  stayed unreadable. Merging cannot recover text covered in both photos.
* **Different tags**: when photo B shows another tag, all 6 merge attempts were refused; no wrong answer.

### Result 3 – synthetic tags: promotion types the real photos do not have

44 tags made from the 3 real layouts by erasing text (morphological closing + inpainting) and printing new text
(Noto Sans CJK TC), with new products, prices and promotions; each also with mild glare and mild blur (132 photos).
Examples: `results/synthetic_tags_compare.jpg`.

![synthetic results](results/synth_chart.png)

* **0 wrong answers in all 132 synthetic photos with v18 and v19.** v19 calculates 買一送一 (3 of 24 photos answered
  correctly) and 第二件X折 (9 of 24 correct, 7 of 8 on clear photos; 2 more partial); the rest are refused, none wrong.
* v19 synthetic totals: clear 23/44 answered (21 correct + 2 partial), mild glare 7/44, mild blur 12/44 — 42/132 overall.
* **They exposed two real bugs, now fixed** (both were in the original layout matcher and would also hit real tags):
  1. On a yellow tag with 「第二件6折」 or 「買一送一」 the app read only the big price and treated it as a plain sale,
     so the total for 2 items was wrong (e.g. 80 元 instead of 60 元) — fixed by safety check 8.
  2. Glare on yellow paper was not detected (the paper is darker, so the glare never passed the fixed brightness floor);
     when it covered 「第二件5折」 or 「會員價｜非會員 75元」 a wrong answer followed — fixed by the coloured-paper
     glare test and the glare rule in check 8.
* Member prices, 3-for-10%-off and purchase limits are not
  calculated yet: the app asks to check instead of guessing. Supporting them is future work.

**Font check.** The synthetic font differs from the store's. The 3 real tags were re-printed with their own text in the
synthetic font and run under all 7 conditions: 14/21 (photo, condition) pairs gave the same outcome; the 7 others
moved between correct, partial and rejected in both directions, never to wrong. So coverage measured on synthetic tags
does not carry over to real tags, but the safety result (no wrong numbers) held for both.

### Detection rates (v18)

| Detector | Real photos | Synthetic photos |
|---|---|---|
| Glare: detected | 16/18 | 32/44 |
| Glare: false alarms | 1/45 (a dim white tag beside yellow; it only adds a "please check" note) | 0/88 |
| Blur: detected | 17/18 | 38/44 |
| Blur: false alarms | 0/45 | 0/88 |

### Errors found and fixed during development (all kept in `results/`)

* v16 first try: 2 wrong prices — glare erased the "1" of 129 (→ 29); blur hid 平均 so a multi-buy average was shown.
* v17 development: 2 wrong package sizes (130 g for 130 g × 3; a misread 3406.51 g) — fixed by the unit-price cross-check.
* v18 development, synthetic tags: first run 5 wrong 2-item totals on clear tags (第二件 / 買一送一 ignored); after the
  first fix 3 more (a 買一送一 misread by OCR as 「買一遂示」, and under undetected glare on yellow paper a wrong
  2-item total and a member price shown as the normal price) — fixed above.

### Limitations

* **One store.** All real photos and all synthetic layouts come from one supermarket. The rules (e.g. red big digits are
  promotional averages) reflect its design. Tags from other stores are needed before claiming the app works elsewhere.
* Only 9 real tags; the safety rules were designed after seeing errors on these and on the synthetic tags, so 0 wrong is
  optimistic.
* Glare, blur, tilt, dim light, second-angle photos and synthetic tags are all **generated**. Real glare moves less
  predictably, and the plastic shelf cover is not in the same plane as the tag, so real pairs align less exactly.
  Detector thresholds were chosen on these generated photos.
* Synthetic tags use a different font and show small erase artifacts (a smooth patch behind the new big price).
* Many promotion types are refused rather than calculated (see Result 3).
* Times are from a 2-core cloud machine; phones and laptops will differ.

## Changes

**v19** – 買一送一 / buy-X-get-Y: the quantity now means items taken to the checkout (taking 2 at 買一送一 costs
the price of 1; before, 2 meant 2 paid items + 2 free) · 買一送一 tags recognised when the single price is confirmed
independently · result text: 「其中 1 件是贈品，只付 1 件的錢」, 「還可以再免費多拿 1 件，金額不變」.
· 第二件X折 calculated (fold read twice, price confirmed), discounted item rounded up to whole 元.
Real-photo results are unchanged from v18 (39/63 answered, 0 wrong); synthetic: 33 → 42 of 132 answered, 0 wrong.

**v18** – safety checks for promotion wording not used in the calculation, for 會員 wording, and for glare hiding
conditions · glare detection on coloured (yellow) paper · looser 買一 matching for OCR misreads.

**v17** – two-photo glare removal (ORB + RANSAC homography, OpenCV.js) · blur detection and hint · unit price only when
the tag's printed unit price confirms the size · two photos can be chosen at once.

**v16** – big-price re-read and partial answers with safety rules; no product name on partial answers.

**v15** – glare detection with red-circle marking and retake instructions · exposure correction for dark photos ·
package-size parsing · one reused OCR worker · glare detection draws the photo at full size before shrinking it.
