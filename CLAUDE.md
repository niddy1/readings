# Readings

Personal "books I read this year" shelf. Plain static site (index.html + bookdrop.js + books/), served by GitHub Pages at ianandreu.com/readings.

## Workflow

- Commit and push straight to `main`. No branches, no PRs. Pushing to `main` is deploying to the live site, and that's fine.
- No build step; keep asset paths relative.

## Spines

Every book on the shelf is drawn from its spine image. In the `DATA` block of `index.html`, each book has:

- `spine`: path to the spine picture, e.g. `books/2187-spine-b.jpg`.
- `sr`: spine ratio, the picture's width divided by its height (0.15 means the spine is drawn 15% as wide as it is tall).

A book with no `spine` falls back to the page's generated coloured spine. Every book currently has a cover and a spine.

There are three kinds of spine file in `books/`:

- `<name>-spine.jpg` with a short name (`aoi`, `woosters`, ...): real photographs. Leave these alone. Exceptions: the photos of Aunts Aren't Gentlemen, Ficciones and The Stone Diaries were crooked, so on 20 Dec 2026 Ian asked for them to be redrawn; they now use designed `-spine-b` files (last block of `rest.py`) and `aunts-spine.jpg`, `fic-spine.jpg`, `st-spine.jpg` are unused.
- `<id>-spine-b.jpg`: 81 designed spines, made in November 2026 by the scripts in `spinegen/`. These are what `index.html` uses for those books.
- Ian replaced the covers of Demon Copperhead, Summer Lightning and The Shipping News and asked for designed spines to match, and for Football's spine to be redone. Their old spine files (`dc-spine.jpg`, `sl-spine.jpg`, `ship-spine.jpg`, `football-spine.jpg`) are still in `books/` but unused.
- `<id>-spine.jpg` with a numeric id (8 files): an earlier generated attempt from `tools/`. No longer referenced by `index.html`. `tools/` is superseded by `spinegen/`.

### How the `-spine-b` images are made

They are original designs matched to each cover's colours, type and feel, not copies of the real editions' spines. Each is 1100px tall; width is `1100 * sr`.

### Book sizes (Dec 2026)

Ian noticed The Overstory (502 p.) stood shorter than, and barely wider than, Mr Mulliner Speaking (232 p.): heights were random per title and widths came from a squashed formula (`0.105 + 0.00021 * pages`, capped at 0.25). Now `spinegen/sizes.py` gives every book a physical size and writes it into `DATA`:

- `ht`: height in mm, from the format of the edition the spine shows (`BOOK` table: `mm` mass-market ~175, `pbb` UK/Penguin paperback ~198, `pb` trade paperback ~206, `hcs` small Overlook/Everyman hardback ~194, `old` 1920s-70s first editions with bulky paper ~192, `hc` full hardback ~238, `tiny` Here Is New York). The page draws books `ht * 1.1` px tall (`h0` in the script; books without `ht`, e.g. fresh from the book drop, keep the old guess).
- `sr`: from pages × paper caliper + boards, widened by up to ×1.5 for slim books (about where the model matches the photographed first editions) with the widening fading to none at 70 mm thick, so fat books keep real proportions. Floor 0.10 so slim books keep legible lettering; cap 0.32 (a flat ×1.5 once made Lonesome Dove 0.5, nearly a cube, and Ian rightly objected).
- `MEASURED` in `sizes.py` overrides the model with a copy's real height and thickness. Lonesome Dove is Ian's Simon & Schuster 2010 anniversary trade paperback (8 × 5.25 × 1.9 in, 864 p.), not the Pocket mass-market Goodreads lists. Sizing it as a mass-market made the longest book on the shelves one of the shortest, so its pages in `DATA` are 864 and its spine foot reads Simon & Schuster. When Ian gives real dimensions, put them here. Caliper, height and boards are jittered per book (seeded by id) so equal page counts don't give identical books.
- Photographed spines (`<name>-spine.jpg`) keep their own measured `sr` (they are the real copies) but get an `ht`.
- `eng.py` and `first8.py` take each spine's width from `sr` in `DATA` (`width_for(id)`), so re-render after running sizes. Lonesome Dove's hand design would set its title across in two lines on a spine over 400px wide; at 0.32 it reads down the spine as before.
- For a new book: add its id and format to `BOOK` in `sizes.py`, then `python3 spinegen/sizes.py && python3 spinegen/rest.py <id>`.

- `spinegen/lib.py`: text rendering, and `finish()`, which adds paper grain, spine-curve lighting, paperback creases and edge wear, then saves the JPEG. Wear is randomised per book (seeded by id) so no two spines share a pattern; do not add any shading that is identical on every book.
- `spinegen/eng.py`: layout engine. A spine is a background plus a top-to-bottom list of items (vertical text, horizontal text, cover crop, rule, gap, flex spacer). Text shrinks automatically to fit.
- `spinegen/first8.py`: hand-built designs for Uncle Fred in the Springtime, Middlesex, The Goldfinch, The Hitchhiker's Guide, The Overstory, White Noise, Lonesome Dove, Mrs. Dalloway.
- `spinegen/rest.py`: one spec per book for the other 61, including the shared template for the cream Wodehouse series (`ev(...)`). The last block ("added later") holds 8 more: Cathedral, Demon Copperhead, Sisters of a Halved Heart, The Stalker, Summer Lightning, The Clicking of Cuthbert (redone for its new green cloth cover), The Shipping News and Football. After it, a block for the five shelved through the book drop on 30 Nov 2026: The Talented Mr. Ripley (its Open Library cover is the German Diogenes edition, so the spine is Diogenes-style with the English title), There There, The Mambo Kings Play Songs of Love, The Adventures of Huckleberry Finn (Penguin Classics black) and James. James's spine uses the cover's own lettering rather than a font: the cover (Emily Mahon, Doubleday) mixes custom/unidentified faces (a serif J with a curly tail, condensed sans AMES, an Onyx-like author line) that no source names, and the workspace can't download fonts anyway. `lift(cover, box, test, color, across, left)` keys lettering off the cover by colour, rotates it to read down the spine (cover top → spine right, so the J's stem runs off the edge as it runs off the cover's top), upsamples the soft mask and re-thresholds it for clean edges. Use it for any other cover whose type can't be matched. A last block holds three added by hand on 20 Dec 2026 when the page's token had stopped working: Piccadilly Jim (Overlook hardback; the deco title is `lift`ed off the cover), A Damsel in Distress (the 1919 jacket Ian chose; dark brown serif on grey-tan) and Nobody's Fool (Vintage: farmhouse photo over the green band). Their covers were fetched from Open Library through a browser, as the workspace can't reach it. A spec can pass `cover='name-cover.jpg'` when the cover file isn't named by id. `stamp(...)` lifts gilt line-art off a cloth cover and re-inks it on the spine.

Run from the repo root; with no arguments each script renders everything, or pass keys/ids to render some:

```
python3 spinegen/first8.py            # or: first8.py mid gold
python3 spinegen/rest.py              # or: rest.py 54983 11376
```

Needs Python 3 with Pillow, NumPy and OpenCV (`pip install pillow numpy opencv-python`). The fonts are bundled in `spinegen/fonts/` (only the styles actually used; licences in `spinegen/fonts/licenses/`), so it runs on any OS. To use a new font, add the file there and a key to `F` in `lib.py`. Output is deterministic: re-running gives byte-identical images.

### Rules of thumb learned along the way

- Spines display at roughly 230–290px tall, so check any new spine scaled to about 264px. Thin or light lettering fades at that size: use bold weights, dark-on-light or light-on-dark, and titles of at least ~45px in the 1100px image.
- Harry Potter and Shooting Columbo spines are type and colour only, with no character art.
- Publisher names at the foot are plain text from memory of the edition and may be wrong.
- Covers for Ring for Jeeves, Something Fresh, Uncle Fred and The Goldfinch are very small (about 125px wide), so crops from them are soft.

### Adding a spine for a new book

1. Put the cover at `books/<id>-cover.jpg` (or upload it through edit mode, below). If added by hand, shrink it to at most 900px tall first, and when replacing an existing cover file change the `?v=` suffix on its `cover` path in `index.html` so browsers fetch the new one.
2. Add a spec to `spinegen/rest.py` (copy a similar book) and run `python3 spinegen/rest.py <id>`.
3. In `index.html`, set the book's `spine` to `books/<id>-spine-b.jpg` (`sr` and `ht` come from `sizes.py`, run before rendering; see "Book sizes").

## Edit mode (changing a cover from the page)

Open the site with `?edit` on the end, e.g. `ianandreu.com/readings/?edit`. Normal visitors never see any of this.

1. **Connect once.** The bar at top right asks for a GitHub token. Make a fine-grained token at github.com/settings/personal-access-tokens/new with *Repository access: Only select repositories → niddy1/readings* and *Permissions → Contents: Read and write*. Paste it and press Connect. It is kept in that browser's localStorage under `readings.githubToken` and sent only to api.github.com. "Disconnect" removes it.
2. **Change a cover.** Take a book off the shelf, press *Change cover…*, pick a JPEG/PNG/WebP. The page shrinks it to at most 900px tall, re-encodes it as JPEG and shows it on the shelf as a preview.
3. **Save to GitHub** makes one commit on `main` ("Change cover: <title>") containing `books/<id>-cover.jpg` and `index.html` with that book's `cover` and `cr` updated. GitHub Pages then redeploys, about a minute. *Cancel* drops the preview.

How it works (all in the `EDIT MODE` block of the script in `index.html`):

- Uses the GitHub Git Data API: read `main`, fetch the current `index.html` from GitHub (not the copy in the browser), edit only the `const DATA = ...;` line, create two blobs, a tree, a commit, then move `main`. If `main` moved in the meantime the save is rebuilt once on the new head.
- The saved `cover` path gets a `?v=<timestamp>` suffix so browsers fetch the new image instead of a cached old one. Scripts that read `cover` paths from `DATA` should strip anything after `?`; `spinegen` builds the cover path from the id, so it's unaffected.
- The spine is not changed. Re-run `spinegen` for that book if the new cover calls for a new spine.
- Constants at the top of the block: `GH_REPO`, `GH_BRANCH`, `COVER_MAX_H`, `COVER_QUALITY`.
- Covers can be added this way for books that had none (e.g. Cathedral, Sisters of a Halved Heart, The Stalker); after that, spinegen can make them a spine.

## Book drop (adding books from a Goodreads CSV, Nov 2026)

The readings version of the viewings site's VCR. `bookdrop.js` (loaded at the end of `index.html`, which exposes `window.readings = { DATA, YEARS }` for it) is a hidden panel: type `drop` anywhere on the page, open it with `#drop` on the end (phones), or press **Book drop…** in the `?edit` bar. It uses the same GitHub token as edit mode (`readings.githubToken`), and can take one itself.

Drop in the Goodreads library export (My Books → Import and export → Export library) and it:

- **Adds** books on the `read` shelf whose `Book Id` isn't in `DATA` and whose `Date Read` is in the earliest year in `DATA` or later. A year with no shelf yet gets one: a new `DATA` key, and `YEARS`, `YEAR` and the `<title>` are updated to match. Books read before the earliest year are ignored. Read-shelf books with **no Date Read** on Goodreads (Ian sometimes leaves it blank, e.g. The Talented Mr. Ripley) are listed unticked under their own heading: tick one, pick the month and year in Finished, and it is shelved like the rest (its cover is looked up only once ticked).
- **Cleans up** each new book before saving, all editable in the panel: series suffix and subtitle dropped from the title ("Pigs Have Wings (Blandings Castle, #8)" → "Pigs Have Wings"), spaces collapsed in the author, `last` guessed as the surname (keeps particles like "Van", drops "Jr."). `finished` is the month of the Date Read, saved as the 1st (Ian files books by month and year only, not exact days, 30 Nov 2026; the 1st shows as just the month), picked in the panel with month and year dropdowns; `pages` and `rating` are left out when Goodreads has 0.
- **Covers** come from Open Library: the edition's ISBN cover first, then covers of works matching title + author (thumbnails to pick from). Or click the cover box to choose a file, or copy an image (e.g. from the Goodreads page) and paste it into the panel; or add the book with no cover. Covers get the same treatment as edit mode (≤900px tall, JPEG 0.86) and are saved as `books/<id>-cover.jpg?v=<stamp>`. Open Library allows cross-origin downloads; if a picked cover won't download, the panel says so and the paste/file routes still work.
- **Re-ratings**: a book already on the shelf whose Goodreads rating differs gets the new rating. Nothing else about an existing book is ever changed (titles, dates, `undated`, covers and spines are hand-tuned; e.g. A Gentleman in Moscow's Goodreads date differs on purpose). An unrated row never wipes a rating.
- **Removals**: shelf books missing from the export are listed, unticked; only ticked ones come off.
- **Saves** one commit on `main` (`Book drop: …`, listing every change): the new covers plus `index.html`, re-read from GitHub and edited only on the `DATA` line (and the year lines for a new year). New books are slotted into their year by `finished`. Books already on the shelf on GitHub are skipped, so saving the same export twice adds nothing, and if that leaves nothing to change no commit is made (an empty "Book drop:" commit, 2970e47, came from a second save before reloading). After a save the panel also remembers what it shelved, so dropping the CSV again before reloading doesn't offer the same books.

New books have no `spine`, so they show the page's generated coloured spine until spinegen makes them one ("Adding a spine for a new book" above; the cover is already in place).

Tested in Playwright with GitHub and Open Library stubbed (the workspace can't reach either): a doctored export checked a re-rating, a removal and a new 2027 shelf. First real use, 30 Nov 2026 (Ian's own save): The Talented Mr. Ripley, There There, The Mambo Kings Play Songs of Love, The Adventures of Huckleberry Finn and James, with real Open Library covers (so cross-origin cover downloads work). Huck Finn and James went in as 11 Nov and were then moved to November (the 1st) by hand.

### Shelf shadow

`.slot::after` in `index.html` draws a small contact shadow under each book. It has `z-index: -1` so it sits behind the book: without that it was painted over the spine and put an identical dark smudge on the bottom of every book (the spine is drawn slightly larger than its slot because of the 3D perspective, so moving the shadow down is not enough).

## Library look and the pulled-out book (Nov 2026)

- The page is styled as a library: a green reading-room wall (warm plaster in light mode), brass label holders for the month tags on each shelf, and a typed catalogue card per year (`headHTML()` in the script) with a red rubber stamp of the book count. The card text (pages, month span, most-read author) is worked out from `DATA`, so it needs no hand edits.
- Taking a book off the shelf opens a full-screen viewer (`#viewer`): the room dims, a large copy of the book flies from its slot to the middle and turns to show its cover, and the book's catalogue card (`#card`) sits beside it with stars, page count, a "Finished" date stamp and Goodreads / Put back. The slot stays empty (`.slot.out`) until the book is put back. ← / → or the side arrows flip between books (across both years), Esc or clicking the dimmed room puts it back. Code: the "TAKING A BOOK OFF THE SHELF" block (`openBook`, `flipTo`, `closeBook`, `shelfPose`).
- Edit mode's Change cover / Save controls live inside that card.
- Shelves are deliberately untidy (`layout()`): every third row (starting with the second) begins with a pile of 2–3 books lying flat (`.pile`, `.slot.flat`, spine rotated -90°), every third row (starting with the third) begins with a brass bookend, the last book on a row leans into any gap wide enough (`.slot.lean`, `--lean`), a bookend closes rows with a wider gap, and the last shelf of each year gets Mookie as a waving maneki-neko (`NEKO`, an inline SVG; `.mk-wave` makes the raised arm beckon forward and back. The arm is L-shaped like the real figurine (photo-matched): a short upper arm comes out of his side just under the end of the collar (a painted crease shows where it enters the body), bends at a rounded elbow at the bottom outer corner, and the forearm rises to a paw at ear height; the whole L swings as one piece from the shoulder inside the body, so from the front it tips towards you, off under reduced motion; claw marks are cream). All choices come from the row index and book titles, so the layout is stable between visits. The viewer's `shelfPose` accounts for flat and leaning books so they fly out and back from the right angle.
- The catalogue card in the viewer shows only the book's number within its year ("No. 22").
- There is no "Room for more" note on the last shelf any more (removed at Ian's request); `wantNote` is fixed to false in `layout()`.
- In the borrower's card stats, Longest, Shortest, Most borrowed and Busiest month each take two of the four columns, and counts like "(56 p.)" never wrap onto their own line (`.nw`).
- **Borrower's card**: a "Borrower's card →" button under each year's stamp opens a manila library card (`#slip`, `openSlip()`) with the year's stats (books, pages, average rating and length, longest, shortest, most-read author, busiest month) and every book with its finished date in ink stamps. Dates with a real day show "27 JAN"; month-only dates show "JAN". Clicking a title opens that book.

## Tab icon (Dec 2026)

`favicon.ico` (16/32/48), `favicon.png` (32px) and `apple-touch-icon.png` (180px, on the reading-room green): a pixel-art stack of four books in green, red, navy and mustard with gold bands, linked in the `<head>` on line 1 of `index.html`.
