# Langy Reader

Langy Reader is a self-hosted EPUB and PDF library for language learning. Organize books into categories, hover or tap for word help, and generate a summary of the page you are reading.

See it in action at https://langy.srtw.win | Screenshots at https://imgur.com/a/wzt5KDB

## Series, document conversion and connected libraries

Import or edit a book to set its **Series** and optional **Book number** (fractional numbers such as 1.5 are supported). Filter by series or choose **Series order** to read in sequence. Series metadata survives OCR replacement.

EPUB and PDF open directly, up to the existing 120 MiB self-hosted limit. **TXT (UTF-8), Markdown, HTML/XHTML, DOCX, ODT, RTF and FB2** can be uploaded for background conversion to EPUB, up to **30 MiB** (20 MiB in the public demo). Conversion preserves text, headings and supported embedded raster images; complex layouts can change. External/local linked images, active content and source-provided converter options are removed. PDF stays PDF; use OCR for scanned PDFs. MOBI, AZW/KFX, DRM, spreadsheets, presentations and image archives are not offered as automatic conversions. Only upload documents you are entitled to use.

In **Import book**, select multiple files, drop them onto the file picker, or use **Choose folder** where supported. Subfolders are included. Review the checklist, choose a destination category, and select **Import selected**. Each checked file becomes a separate book in that category. Leave the language blank for per-book detection unless the category sets a language. Sharing and audiobook settings apply to the entire selection.

Keep Langy open while it uploads one file at a time. **Stop after this file** leaves the remaining files selected. Failed uploads stay in the list for retry. Follow background document conversions in **Process queue**.

On a self-hosted server, choose **Import book → Images to EPUB (OCR)**. Set the OCR language and use **Choose story folder** or select JPEG, PNG or WebP files with **Add images**. The folder name fills in the book title if you left it blank.

- **Chapter folders** group all the images in each subfolder into a single chapter named after that subfolder. For example, `Story/Chapter 2/1.png` and `Story/Chapter 2/2.png` become two pages in Chapter 2.
- **Loose images** each become one chapter. For example, `Story/The Arrival.jpg` becomes a chapter named **The Arrival**.

To leave out margins, headers or controls in screenshots, check **Set OCR windows before scanning** before adding images. Draw over the text on a page, then drag the box or its corners. Use **Window edges (%)** for precise placement. The arrows move between pages. Each selection follows its image when you change the order.

**Apply to all pages** copies the current window to the batch and to images added later in this session. **Select pages…** lets you tick individual pages or enter ranges such as `1, 3–6`, then choose **Apply to selection**. Positions scale with each image. Use the reset arrow to return to **Full page**. Choose **Start OCR** once the windows are ready. The split-page divider is relative to the selected window.

To adjust a completed scan, open **OCR window** on that page and choose **Scan changed pages**. Langy asks before replacing existing text. For background scans, the reader stores full page images with their windows in the draft so you can adjust them during review. Only the selected region is sent to the OCR provider.

To scan while reading, check **Run OCR in background**. Set the book details, destination category and optional chapter numbering before choosing files. Keep the dialog open until the upload finishes. Once it closes automatically, you can close the browser. Langy saves each completed page on the server, resumes after restarts and imports the finished EPUB into your library.

Choose **Review before importing** to edit the text and chapter titles first. Open **Process queue → Review scan** or **Import book → Images to EPUB (OCR) → Saved scans**. Choose **Import all saved scans** to turn existing scans into separate books without redoing OCR. If a page has no text or an import fails, the scan stays available with an explanation. Correct or remove blank pages in the editor before importing.

**Retry OCR** continues from the first unfinished page after a service error. Each account can keep up to 20 scans, with up to 2,000 pages and 1 GiB of normalized images per scan, subject to its storage limit.

Langy sorts chapter and page names in natural order, so 2 comes before 10. Pages scan one at a time. With background scanning off, you can pause and resume in the open dialog. Choose a page under **Page order** to correct its text, rescan it, move it or edit its **Chapter title**. The title applies to every page in that chapter. **Use numbers as chapter titles** names the chapters **1**, **2**, **3** and so on in their current order. Uncheck it to restore the original or edited titles.

Choose **Download EPUB** or **Import book**. Both produce a text-only EPUB with chapter headings and a matching table of contents. Closing the editor discards unsaved edits. The original background scan remains available until you import the book or select **Discard scan** in the queue. After a download, discard the scan when you no longer need it.

The reader image includes a checksum-pinned official **Pandoc 3.14** static binary for amd64/arm64. It runs separately with sandboxing, a 512 MiB managed-heap cap, a two-minute timeout, compressed-container expansion limits and no inherited provider credentials. Native Node installations should run `sudo sh scripts/install-pandoc.sh` first, or set `LANGY_PANDOC_BIN` to that static binary. The converter is GPL v2 or later; its license is in [licenses/pandoc-GPL-2.txt](licenses/pandoc-GPL-2.txt), and the image includes upstream copying conditions and corresponding-source links in `/usr/local/share/doc/langy-pandoc/`.

In **Settings → Book sources → Kavita**, paste your personal OPDS URL from Kavita's **User settings → 3rd Party Clients**. The URL must be reachable from the Langy container; use a LAN address or a shared Docker-network service name rather than `localhost` for another container. Optional HTTP Basic credentials are supported. Save and test, then **Browse Kavita** from settings or Import book. Browse collections, search when the feed provides OpenSearch, and queue EPUB/PDF acquisitions into your own folder. This connection only browses and imports; it does not change Kavita or synchronize reading progress. Each Langy account has its own private connection. Feed keys and credentials are stored server-side with restricted file permissions, never returned in catalogue JSON, and never forwarded to another origin. Configure Kavita's hostname so its feed links use the same origin as the URL you saved.

Cover imports and accepted PDF OCR scans close their dialogs immediately; follow progress, retry errors, or reopen Details in **Process queue**. Conversions and Kavita downloads also run there, continue when their dialogs close, and refresh the library when finished. Conversion source files are removed after success, failure or cancellation; upload the original again to retry a failed conversion. Web/Kavita downloads can be retried from the queue.

## Read with sentence translations

The administrator can enable **Settings → Narration → Book translation** and enter a trusted Ollama URL and installed translation model. Access for other accounts is optional. Preview and translation send text to that endpoint. The connection is separate from word help and summaries. For an existing Ollama server, install a model there with `ollama pull translategemma:4b` or `ollama pull translategemma:12b`.

For bundled Ollama, add `TRANSLATION_MODEL=translategemma:4b` to your Compose environment and rebuild the `ollama` and `reader` services with your usual Compose files. Use `http://ollama:11434` in Langy and enter the same model tag. The model downloads during the image build because the running Ollama container uses an internal network. For hosts with NVIDIA Container Toolkit, optionally append `-f compose.ollama-gpu.yaml` to your Compose file list. This assigns GPU 0 to the bundled Ollama service unless you set `READER_OLLAMA_GPU`. Keep using those same files when recreating services.

For an existing book, open **Analysis & audio → Translations**, choose a language and select **Generate translation**. Langy saves the sentence pairs with the original book. Repeat for other languages. Langy prefers your native language (L1) when available. With several translations, use the language code in the sentence strip to switch languages at the current sentence. You can choose English even if you have no native language set. Translations use the audiobook text saved in **EPUB tools**. All sections are included by default. Skipped sections, excluded passages and text removed by audio filters stay out of the translation and its context. Scanned PDFs need OCR first. You can close the app while the server works. After changing a saved selection, use **Refresh sentence translations** to translate the revised text.

Choose **Read with translations** or press **T** in the reader to toggle the sentence strip. Change the key under **Settings → Hotkeys**. Longer translations scroll within the two-line strip. Hover over a word or tap it to see the usual word popup next to the text. When audio is paused, the strip follows the sentence you point to. **Hide** conceals the sentence meaning and **Show** brings it back. Close the strip with **×**.

For Spanish, Langy gives the translator nearby sentences from the same section and hints for known regional vocabulary such as *esculcar*. Use **Refresh sentence translations** on a previously translated book to revisit these words. When the book and model are unchanged, Langy keeps the other saved sentences.

During playback the source highlight and meaning follow the recording’s timestamps, including after a seek or speed change. **≈** indicates approximate timing, including pages with only start and end times. Langy skips number-only headings and hides any previously saved translations for them. Pairs are private to the owner, require a connection to Langy and are unavailable in Safe mode and L1 folders.

If an earlier version created a translated copy, open **Translations** on the original and choose **Link existing translation** for that language. From the copy, **Open original book’s translations** takes you there. Langy checks the export for the selected language, its source text and the translation settings. It reuses matching sentence pairs and sends any unmatched passages to the configured model. If it cannot verify the copy, it translates from the original. Keep the copy until you have checked the pairs.

To start translations during import, set **Settings → Language help → Native language (L1)** and check **Save sentence translations in my native language (L1)** in **Import book**. This applies to each book in a batch.

To make a second library item for translated narration, expand **Create a separate EPUB**. Check the primary language and audiobook selection. **Preview passage** translates a short sample. The export contains the selected sections in order and omits illustrations, complex layout and annotations. For mixed-language works the export uses the primary book language as its source. Select **Schedule audiobook after translation** to request narration after one minute for languages with built-in Kokoro voices. Normal audio permissions and queue limits apply.

Use **Process queue** to monitor or cancel work. The administrator can reorder jobs. Completed passages survive a restart. After an error, retry with the same selection, model and languages to resume.

## Optional reading profile

Open **Reading profile** in the library sidebar or the mobile library menu. **Overview** shows all-time totals and a full year of daily reading minutes for the selected language. Choose **Trends** to explore activity by period, change the chart measure or see recorded dates in a table. Mandarin uses **Han characters**; other languages use **lemmas**. Counts are kept separate by language, and your configured **L1 is excluded from all profile API results, graphs, estimates and selectors**, including regional/script variants.

In **Self-assessment**, add estimated **input hours outside Langy**, excluding time already tracked in the app, and optional reading/listening comprehension checks. The page combines this context with repeated exposure, your familiarity threshold, books encountered and active reading hours. The broad ACTFL-inspired ranges come from the comprehension checks; vocabulary counts and hours do not automatically award a level. There is no validated universal conversion from hours or lemma/Han-character counts to OPI/CEFR proficiency. Reading/listening self-estimates do not measure speaking or writing. The page links to the [ACTFL overview](https://www.actfl.org/proficiency-guidelines-overview) and [Nation's English coverage research](https://www.lextutor.ca/cover/papers/nation_2006.pdf); English word families are not equated to lemmas or Han characters. No AI calls or paid tokens are needed for this page.

First-encounter history can be reconstructed from saved exposure records. Langy saves the reading profile to your account. As you read, it groups reading time and vocabulary events from all your devices into five-minute updates. The last partial interval also counts. Opening the profile reuses the saved data, and a visible profile checks for updates every five minutes without replacing edits in progress. The profile and any pending update survive a server restart. Demo data expires with the session. Changing L1 hides its stored history without erasing it, and changing the exposure threshold filters the familiar-vocabulary graph to matching observations. This optional page adds no streaks, scores or ranking to the library.

## Run it on your server

On a Docker host with Docker Compose installed:

```bash
git clone https://github.com/Attach7830/Langy-Reader.git
cd Langy-Reader
docker compose up -d --build
```

For an existing Compose installation, update your checkout and run `python3 scripts/update-reader.py` with Docker access. It rebuilds the running reader, language service and optional local PaddleOCR service with each container’s original Compose files. Add `--reader-only` for reader updates that leave the other services running. It verifies library and narration mounts before restarting services. Add `--require-nas` if narration must use a separate NFS or SMB bind mount. Leave the tunnel running. Use `/#library` to open your library. If a saved link shows `Cannot GET /open-reader`, open `/?reader-retry=1#library` on the same server to request fresh reader files. This leaves your offline books and sign-in data intact.

Open `http://YOUR_SERVER_IP:8088`. The first build downloads Qwen3 4B Instruct (about 2.5 GB of model weights) into the Ollama image. Subsequent starts use the baked-in model and can run offline. CPU inference works. As a starting point for the bundled model, allow about 8 GiB of available RAM and 12 GB of free disk space for the images and build cache.

The default listener is available on your LAN. Set `READER_BIND=127.0.0.1` in a copy of `.env.example` named `.env` if you prefer a local reverse proxy. Configure `READER_USER` and `READER_PASSWORD` there to enable sign-in. Use HTTPS when forwarding password-protected traffic beyond the server.

Books, categories and reader preferences live in the data volume. Reading preferences follow each reader account across browsers and devices: appearance, language choices, pinyin, shortcuts, audio controls and selected recordings. The first browser imports its existing preferences into an empty account; later browsers load the saved account choices. Local caching keeps reading available offline and retries changed preferences when connected. Device names and the device’s progress-sync toggle stay local; reading positions use the separate progress-sync feature. Demo preferences are private to each expiring visitor session. Back up the data volume to preserve uploaded files, the catalog and account preferences.

Selecting an EPUB or PDF in **Import book** fills in its title, author and primary language from embedded metadata. When no language is declared, Langy samples readable text to estimate it. A missing title falls back to the filename; an undetectable language defaults to Spanish. Review or change the fields before importing, or use **Book details** (the pencil on a library card) afterward. Blank fields request automatic details; saved details are retained when the file supplies none. Your edits take precedence over automatic suggestions; language folders still apply their configured language. Detection runs locally without an AI API. Scanned or locked PDFs and files with incomplete metadata may need manual details. Books use one primary language by default; enable **Multiple languages in this book** to detect passages among explicitly selected languages.

The stack also includes a local `language` service for lemma analysis and audio alignment. Its first build installs Spanish, English and Portuguese spaCy models, lookup data for additional supported languages, and the multilingual Whisper **small** model. These models run offline after the build and require no paid API. Set `READER_WHISPER_MODEL=base`, `small`, `medium` or `large-v3` in `.env` before building to choose the recognizer; larger models require more download space, RAM and CPU time. Rebuild both `language` and `reader` after changing it. Narration connects to your existing Kokoro server.

For NVIDIA hosts, [optional GPU alignment](docs/gpu-alignment.md) moves Whisper recognition to CUDA while keeping your existing Kokoro setup. Run `sudo bash scripts/enable-gpu-alignment.sh` after updating; it builds and checks real local inference before briefly restarting the reader and language service. Runtime logs show the actual device and time spent aligning each audio chunk. Keep `compose.gpu.yaml` in future language-service update commands.

## Accounts and shared books

Set `READER_USER` and `READER_PASSWORD` in `.env` to enable accounts. On the first start after this update, that existing account becomes the instance administrator and keeps its library, categories, reader preferences, progress and reading history. There is no public registration. Administrators can open **Settings → Users** to create accounts, manage permissions, disable access or reset passwords. Expand **Create an account** to add a reader or administrator. New passwords must contain 15–256 characters. Each user can change their own password in **Settings → Account**. Password changes, resets and disabling an account end its existing sessions.

To limit an existing reader account, open **Settings → Users**, expand that reader’s **Permissions and limits**, and enable **Safe mode**. The change saves immediately. Readers can open books they already have access to, play saved audio and keep personal reading data. The server blocks uploads, imports, library editing, processing, AI and device integrations for that account. Existing sessions are restricted immediately, and the interface updates when the reader reloads. Previously submitted tasks can finish.

Every new account starts with an empty, private library. In **Import book** or **Edit book details**, use **Share with** to choose **Only me**, **Everyone on this server**, or **Selected users**. With **Selected users**, check the accounts that should have access, then save. Recipients can find the book in their library and OPDS feed, read and listen, and save their own bookmarks and progress. The book owner manages sharing, book details, analysis, OCR and recordings. Folders stay private to their owner. **Show shared books** lets each reader hide received books from their library view. Deselect a recipient or switch to **Only me** to revoke future server access. Copies already downloaded remain on their devices.

In the online library, **Shift-click the first book, then Shift-click the last** to select the entire visible range in either direction. Covers and titles both work. You can also choose **View → Select books**, tap individual covers, or use **Select all shown** for the current filters. Changing filters keeps your selections. **Clear** resets the whole selection. Open **Actions** and expand **Books included** to check the titles before confirming. **Share books with users** grants access to one or more accounts while preserving each book’s existing audience. Sharing, moving to a category, assigning a series and rerunning analysis only include books you own. You can also change your own read, currently reading and set-aside status for received books. Safe mode keeps the individual reading controls.

Use **Actions** to process several books you own. Review the included and skipped titles before applying. If a batch partially fails, the failed titles stay selected for another attempt.

- **Generate translation** uses each book’s saved audiobook selection and preserves translations in other languages.
- **EPUB tools** changes only the fields you select. You can add, replace or clear patterns and adjust headings, links and audio settings. Each book keeps its own sections and excluded passages. For PDFs with saved OCR text, Langy uses that text without rerunning OCR.
- **Generate audiobook** waits for text analysis when necessary. Select **Replace existing recordings** to remove each book’s latest generated recording once its replacement is ready. Failed and canceled jobs leave the old recording available. Uploaded audio stays intact.
- **Re-sync audiobooks** checks one recording per book, using your saved choice when compatible or the latest compatible recording. Books awaiting analysis, missing audio or already syncing are skipped. Langy matches uploads to the text again using saved transcripts when available. For generated audio it checks word times throughout each recorded section, keeping existing matches where recognition is uncertain. Audio files stay intact. Track or cancel jobs in **Processes**.

Choose **Actions → Fill book covers** to step through editable books in selection order. Upload a cover image or paste a public HTTPS image link. Use **←** or **→** to skip without saving. **Enter** or **Save and next** saves just the current cover, then advances. A failed save keeps the current book open. Closing the tool keeps earlier saves. Each image can be up to 4 MiB.

Langy saves generated title covers as PNGs on first display. Changing the title, author or cover design refreshes the image. Column changes reuse the same artwork. The grid tries a smaller WebP first and retries the original image if the thumbnail is missing or unreadable. If both requests fail for a generated cover, Langy can draw the same design locally and keep a PNG in the account’s device cache when cover caching is enabled. Cover changes leave the original PDF or EPUB intact.

To number a series, select the books in reading order and choose **Actions → Set series**. Choose an existing series or type a new name. **Start at** defaults to 1. Check the numbered preview and choose **Apply**. Shift-click ranges follow the direction you selected. **Select all shown** adds books in their current display order. Deselecting and reselecting a book moves it to the end.

Preferences, bookmarks, AI answer caches, vocabulary exposure, reading time, read/currently-reading/set-aside status and browser/KOReader progress are separate for every reader, including when they read the same shared book.

To stay signed in as more than one reader, open **Settings → Account → Switch user → Add account**. Sign in to an existing account, then choose a username under **Switch user** to change libraries without retyping a password. This requires a server connection and changes all tabs in the same browser profile. Only use this on a trusted device. **Anyone using the browser can access every signed-in account, including administrators.**

Choose **Remember me** separately for each account you want to keep across browser restarts. The default limit is 30 days when checked and 24 hours or the end of the browser session when unchecked. Switching preserves the original expiration. Browser session restoration can retain session cookies. **Log out** ends the active sign-in and leaves the others on the sign-in page. **Log out all accounts on this device** ends every sign-in in this browser profile. Other browsers and devices stay signed in.

Signing out or switching clears local preferences and retains each account’s downloads by default. On Android, **Remove this account’s downloaded books from this device** removes only the current account’s downloads and download queue. The server library stays saved.

Administrators may disable remembered logins or change their duration, the session-only duration, maximum browser sessions, account expiry and OPDS/KOReader device access. **Revoke browser sessions** signs that account out without deleting books; reset its password to revoke saved device credentials too. Remembered sessions survive server restarts, use an HttpOnly cookie rather than a saved browser password, and can still be revoked by logout, password changes, resets or account disabling. A password change retains the current device's remembered/session-only choice. OPDS and older clients can continue using HTTP Basic authentication with each user's own credentials. Use HTTPS for remote access.

Users initially use the server's AI connection. They can save a separate model/API key in **Settings → AI connection**, or choose **Use server AI connection** to return to the default. Members can use the server-approved endpoint or OpenAI, OpenRouter and Groq; administrators can configure other endpoints. A member's API key and connection changes never change the administrator's connection. The shared Kokoro connection and Anna’s Archive mirror/retry policies are administrator-managed. Readers may save their own private Anna’s Archive membership key in **Settings → Book sources**. A new Standard reader does not inherit the administrator’s membership key; grant **Allow use of the administrator’s Anna’s Archive membership key** in their account permissions to offer that option. Each queued import rechecks its owner’s current permission before using the shared key. The existing Audiobookshelf connector remains exclusive to the initial instance owner, including automatic exports and listening-position sync, so another reader's private books or progress are not sent through that account.

Under **Settings → Users → Permissions and limits**, choose **Guest** for per-job approval or **Priority** for daily allowances. Existing readers keep **Standard** access. Safe mode still blocks imports and generation. Shared-key downloads and audiobook generation by guests appear in the administrator’s **Process queue** with the username and **Approve** or **Deny**. Each imported book’s scheduled narration needs its own approval. Free slow downloads and personal keys do not spend the shared allowance.

Priority limits reset at midnight UTC. Enter the number of shared downloads and hours of generated audio per day, including fractional hours. Zero pauses that activity. The first shared download attempt per job per day counts even if the transfer fails. Retries of that job on the same day count once. Langy measures synthesized passages with pauses. A passage that would exceed the remaining allowance waits for the reset before it can be included. Already saved audio can still play.

Administrators can reorder all server jobs at their next safe pause, including jobs awaiting approval. Changing priority never approves a request. Other readers see their own jobs and statuses for shared books. The process list does not grant access to private book files. Book owners can delete individual recordings in **Analysis & audio**. Removing the book also removes all its Langy recordings. Audiobookshelf keeps separately published copies.

Select the panel icon above **All books** to collapse the desktop library sidebar. The icon moves beside the library title so you can restore the sidebar. You can also toggle **View → Show sidebar**. Langy remembers the choice on each device. Click the AI status to edit the connection. Highlighted explanations start with the meaning of the selected wording and use a short nearby excerpt. Web search remains optional.

**Reading profile** shows daily, Monday-based weekly, monthly and yearly activity. Dated encounters and tracked reading include partially read books. Older undated hours remain in lifetime totals. The **Reading minutes per day** calendar shows a square for each day of the year in the selected language. Choose a year and hover over, tap or focus a date to see the minutes. Use the arrow keys to move between days. Color intensity follows daily tracked minutes. Future days are outlined. The calendar includes February 29 in leap years and splits into two halves on narrow screens.

Year in Review covers January 1 through December 31. Your username appears in the heading and on newly generated posters. Its daily calendar adds tracked minutes across all target languages. Tap or hover over a day to see its minutes and how many days you read that month. The arrow keys move by day or week. The bars under **Reading by language** show each language’s share of tracked time. Expand this section on a phone to see vocabulary, books and active days. **Download PNG** saves the illustrated poster. Each book spine on the monthly chart shows how many days you read.

If you already have a December preview from an older version, choose **Update preview** once to get the interactive calendar and new poster. Final editions remain frozen. The PNG and the expandable **Reading by language** view list each active target language by days read, with books explored, tracked time and new vocabulary (lemmas or Mandarin characters). A multilingual book or a day spent reading in several languages counts once in each relevant row and once in the overall totals. From December 1 through December 31, the library features a saved preview. Opening and downloading it reuse that snapshot. If the PNG fails to load, choose **Retry image** to fetch the saved version again. You can still expand **Reading by language** if its data loaded. Choose **Update preview** to include more recent activity. On January 1, Langy saves the final PNG permanently under **Account → Year in Review archive** and **Reading profile**. If the server is offline at the turn of the year, it catches up when it restarts. The server uses the last browser time zone reported by the account, defaulting to UTC. Back up the data directory including `year-reviews.sqlite` and `usage.sqlite`.

Keep `.env` unchanged after changing an administrator password in the app: the in-app password survives normal restarts. Explicitly changing the initial `READER_USER` or `READER_PASSWORD` in `.env` is an administrator recovery path and revokes that account's old sessions. Back up the entire data directory, including `accounts.sqlite`, and keep credentials outside Git. Removing `READER_PASSWORD` after accounts have been created does not reopen anonymous access. An installation that has never configured accounts can still run in the existing trusted-LAN, passwordless mode.

## Reading controls

While a library or book is loading, you can play **Page Flight**. Tap, click or press **Space** to keep the book aloft and collect stars. It uses the selected theme and closes as soon as loading finishes.

Open **EPUB tools → Format** and turn on **Space after headings** to preview a blank line after each detected chapter title. Save the selection to use the spacing in Langy, or download a formatted EPUB to keep a separate copy. Chapter pauses in the recording are controlled separately.

The browser and Android app show a loading screen until the signed-in library and initial view are ready. It reports the current stage, elapsed time and saved-book counts during offline cache loading. Failed startup offers **Try again**. Background **Process queue** entries show section/passage counts during narration and vocabulary analysis, repair-window counts, download progress, current stages and elapsed time where available. Updated PaddleOCR services report live pages processed; older services and built-in OCR remain usable with a stage indicator when no percentage is available. Server status checks are distinct from worker progress, and a completed page/section counter does not mean that final file saving has finished. Rebuild `reader` for the shared app/browser interface and `paddle-ocr` for live OCR page counts; existing APKs load the updated interface from the server.

**Settings** opens a separate page. Use **Back** to return to the library or your saved reading position. Reader page numbers are buttons: select one, or open **Sections → Jump to page**, to enter a page. PDFs use document pages; EPUBs use pages within the selected source section and depend on text size. On phones and tablets the reading surface fills the available width. The audio toolbar’s **×** hides its controls while playback continues. Tap outside **Book sections** to dismiss it.

Choose **Book options → Download EPUB** or open **••• → Download EPUB** while reading. The download keeps embedded images and removes saved pattern matches in the sections you selected. With no patterns saved, you get the original EPUB. For a PDF, **Download simplified EPUB** uses the indexed OCR or reviewed text with your saved page exclusions and pattern rules. These downloads require a connection and are available to readers who currently have access to the book.

Each cover has a star and a **⋯** menu for book options. Headphones in the lower-left corner indicate synchronized audio. Choose **⋯ → Analysis & audio** to see file size and chapters in **Overview**, check word counts in **Vocabulary**, manage recordings in **Audio** or save translations in **Translations**. While reading, use **⋯** for tools such as **Full screen** and **Sentence translations**.

Use the sun or moon in the library header to switch between light and dark mode. Each device remembers the last light and dark themes you used. The active theme follows your account.

Open **View** for layout preferences, reading history and bulk selection. Enable **Show reading details** there to display statistics on each card. Check storage in **Settings → Devices**. The library shows a warning below 10% free space or when the account is over its limit.

Choose **Filters** to change the format, series, order or reading status. **Fewest distinct lemmas or characters** sorts by the count of distinct lemmas or Mandarin characters across target languages. Books without a usable count appear last. The AI reading level is still available in **Overview** and has no effect on sorting. For format, choose **All formats**, **EPUB** or **PDF**. This format preference follows your account across sessions and devices and combines with search, categories, reading status and shared-book visibility. Star a book to mark it **Currently reading** and keep it first, including when sorting by vocabulary density. Unstar it to remove the pin. **Set aside** saves a separate status and removes the book from the default **On shelf** view; choose **Set aside** or **All books** to find it, then **Return to shelf** when desired. Neither action changes completion, text, audio or bookmarks. Starring a set-aside book returns it to the shelf. These choices persist across browsers; demo visitors have separate temporary choices.

The reader’s **Immersion mode** button, also available in Appearance settings, hides page numbers and reading progress. The Process queue button slides off the left edge and returns when you exit Immersion mode. The audio toolbar shows elapsed and total listening time and the recording’s completion percentage whenever it’s open. Listening time reflects the playback speed. Word help and summaries remain available, and reading activity is tracked in the background.

**Interface language** is separate from book, summary and translation languages. Choose **Settings → Language help → Interface language** for English, Mandarin Chinese, Hindi, Spanish, Arabic, French, Bengali, Portuguese, Indonesian, Urdu or Russian. Arabic and Urdu use right-to-left controls. Some translations are machine-assisted. Technical help, server errors and generated content may appear in English. **Native language (L1)** is optional. Setting English, for example, excludes English from book vocabulary breakdowns, the seen/likely-known catalogue, below-threshold lists and vocabulary-overlap recommendations. Actual reading records are retained, so changing or clearing L1 updates these views without rescanning books or losing exposure history. Literal book word counts and reading-time totals remain available for every language.

**Reading history** shows total active reading time and a per-language breakdown. Time pauses after **two minutes without interaction**, while the app is hidden/unfocused, or while a dialog is open. Page turns, keyboard/touch actions, scrolling and intentional word lookups renew activity; automatic audio page turns and passive mouse movement do not. Long sleep/timer gaps are excluded, retries are idempotent, and overlapping intervals from multiple tabs/devices count once. Mixed-language time is an estimate based on visible text, not a measurement of eye movements. Server totals persist across sessions and book deletion; offline intervals sync on reconnection.

Select the reader’s **search** button for whole-book phrase search and a **character guide**. A search result jumps to its text position and updates normal page/audio following; the previous-location button returns to where you were. Search ignores case and accents, including Spanish/Portuguese diacritics, and supports Mandarin. Character explanations use only excerpts reached by your current page. The summary panel also has an **Ask the chatbot** box with **Current page** and **Book so far** scopes. Answers use your summary language and configured model. Earlier context is selected within a bounded budget; later text is excluded before prompting. The model may still misinterpret or invent details, so these tools do not guarantee spoiler-free or error-free answers.

## About, setup and saved AI answers

Use the arrows or the left and right arrow keys to page through **About**. Choose a section number to jump directly to it. Section 03 includes the Paulo Freire quotation and source. The page covers the project's purpose, an anonymous personal story, access and equity commitments, and the research informing its reading experience. Links lead to primary work by Krashen, Mason and Smith, VanPatten, Nakamura and Csikszentmihalyi, Kohn, Ryan and Deci, and extensive-reading research. The page distinguishes these foundations from claims about Langy's own effectiveness. **How to** covers Docker setup, local models, external OpenAI-compatible providers, API keys, costs/privacy, narration, offline reading and maintenance. Both pages are available on self-hosted installations and the demo.

**Settings → Language help → Saved AI answers → Save and reuse AI answers** is enabled by default and follows the reader account. Completed summaries, deeper explanations, word help, book questions, character guides, reading estimates and discovery generations are cached persistently in `ai-responses.sqlite` in the data directory. Matching requests reuse answers across sessions and devices. Keys include the model/endpoint configuration, action and complete request context; changing those inputs produces a new answer. Only hashed request keys and completed results are stored in this cache. Concurrent identical requests share a generation; failed or aborted requests are retryable. Demo accounts have separate caches that expire with their sessions.

Turning saving off clears that account's saved-answer cache and bypasses new cache reads/writes. **Clear saved AI answers** forces subsequent generation to request a new answer. Already-rendered text and library artifacts such as completed analysis and discovery results remain visible. Back up the data directory to preserve saved answers. Provider-side prompt caching is separate; new requests can still incur provider charges.

On touch devices the library uses a collection selector, compact filters, cover cards, a book action sheet and bottom navigation. Book options contains actions only. Reading statistics appear separately when **Show reading details** is enabled. Desktop retains its sidebar and full library controls.

## Offline reading and Android

Choose **Book options → Save offline**, select whether to include a synced recording, then **Add to download queue**. The dialog closes immediately so you can keep reading or queue other books. Open **Process queue** in the library or mobile bottom navigation to see each book’s status, progress bar and transferred bytes, cancel a queued/active transfer, or retry a failed download. Completed tasks clear automatically from Process queue, including book downloads; failed tasks remain for retry or dismissal. Clearing a task never removes a downloaded book. Books download one at a time. The device saves the queue and resumes interrupted jobs after reopening or reconnecting; interrupted transfers restart safely. Keep Langy open while downloads run—Android may suspend a WebView after the app is backgrounded. Byte counts measure the current book/audio file; the bar also includes dictionary and reader preparation.

Langy saves the EPUB/PDF, indexed text, available dictionary entries, bookmarks, the reader’s fonts/PDF resources and optional complete audio. Completed packs show **Downloaded** on the library card. Wait for the download to finish before disconnecting. Downloaded source files open from device storage immediately, including while online. A failed, cancelled or interrupted replacement keeps the previous completed pack. Remove a pack using the same dialog.

Offline reading supports page navigation, saved dictionary help, Mandarin pinyin, whole-book search and downloaded audio with synchronized page following. Dictionary coverage varies by language and the installed datasets; offline meaning lookup does not call an AI API. New AI answers, audio generation, PDF OCR and external imports require the server. Browser storage limits apply, especially to long audiobooks; download without audio or remove another pack if space is insufficient. Packs with over 150,000 dictionary candidates need smaller volumes.

Bookmarks, completion/currently-reading/set-aside changes, reader preferences, reading positions, time and vocabulary exposure remain on the device when offline. Reconnection retries pending changes, including positions from books you have closed. A newer position on another device is retained until you choose how to resolve it. Offline packs, bookmark outboxes and download queues remain tied to their account. Switching accounts retains them by default and loads only the new account’s data. Choose the removal checkbox during sign-out or switching to delete the current account’s downloads. Keep these downloads on your personal device.

The Android app is built by [Build Android APK](https://github.com/Attach7830/Langy-Reader/actions/workflows/android.yml). Download and extract **Langy-Reader-Android** from the latest successful run’s Artifacts, then install `app-debug.apk` (Android 8+). In **Settings → Devices → Android app → Server connection**, enter your public HTTPS Langy URL and the same username/password used in your browser. For example, use `https://books.example.org`; do not enter your Audiobookshelf URL. The app stores its remembered login encrypted with Android Keystore and keeps external links in your browser. Update your server before downloading reading packs. Its initial connection and each new pack need Internet/server access; downloaded packs remain usable without it. Browser offline packs likewise need HTTPS or localhost.

**Appearance → Fill screen with page color** is on by default for phones and tablets. Android preview **1.6** matches the status and navigation bars to the current theme in the library, settings and open books. Text, PDF pages and controls stay clear of the camera and system bars in portrait and landscape. Mobile browsers control how much of their own interface can be tinted. Turn the setting off to restore the previous margins and system colors.

From version 1.2, the Android title/action bar is absent in every view, including outside full screen. Server connection and Reload app remain in **Settings → Devices → Android app**. Main-frame connection failures reopen the connection dialog automatically.

This is a sideloadable preview, not a Play Store release. Version 1.1 uses the **Langy Reader Preview** app (`win.srtw.langy.preview2`), which installs alongside the original preview: that earlier build failed to retain its signing key and cannot receive a compatible update. Keep the old app until its pending reading changes have synced; sign into the same server in the new app and download offline packs there. The old app’s offline files are not deleted or transferred automatically.

The build now signs with an explicit, cached key, verifies its public certificate against `android/preview-signing.sha256`, and fails rather than silently replacing a missing signing identity. The owner’s private backup can restore the key through the repository secret `LANGY_ANDROID_KEYSTORE_BASE64` if its cache is lost. The canonical repository also uploads an encrypted key backup readable only with the owner’s separately retained private backup key. Neither private key nor plaintext keystore is committed or uploaded as a public artifact. Forks generate their own identity and do not use the canonical backup recipient. Production distribution still needs a managed release key. The APK has been compiled in CI; physical-device behavior should be checked on your Android/WebView version.

## Audiobookshelf

Connect in **Settings → Devices → Audiobookshelf** using the full server URL and an API key with the required permissions. Separate machines are supported. The key stays in a private file on the Langy server. Only the instance owner uses this connection.

**Automatic uploads and progress sync start off, including after upgrading from the previous default-on version.** Existing files, credentials, folder mappings and recording associations are retained. To enable either feature for an individual title, go to **Analysis & audio → Audio → Audiobookshelf**, choose the two options and select **Save options for this book**. The settings belong to that book and connection. Changing the server or API key uses the options for the new connection.

| Automatic uploads | Progress sync | Result |
| --- | --- | --- |
| Off | Off | Keep the book local. One-time exports and imports are still available. |
| Off | On | Exchange positions with a matching Audiobookshelf item without uploading files. |
| On | Off | Upload ready audio, the book, available cover and chapter metadata. Keep listening positions separate. |
| On | On | Upload and sync positions once Audiobookshelf indexes the recording. |

**Default** follows the corresponding switch in **Settings → Devices → Audiobookshelf**. Turning on a default applies to existing and future books that inherit it. Explicit **On** and **Off** choices take precedence. Disabling uploads cancels pending automatic uploads and unapproved automatic replacement offers. A transfer already uploading can finish. External files are never removed when you change a setting. **Export audio, book and cover once** leaves both choices unchanged. **Link recording and enable progress sync** explicitly turns on sync for that book.

### Folder destinations and storage

Under **Category destinations**, map a Langy folder, including **Uncategorized**, to an existing ABS library and folder. You can also set this in the Langy folder editor. A mapping chooses the destination for eligible books. Unmapped books wait for a mapping, or you can choose a one-time destination for a manual export. Pending exports recheck the current folder after edits and restarts. Changing the import browser does not affect export routing. Moving an opted-in book to another mapped folder can create another copy there. Existing ABS files are kept.

Langy transfers media through the Audiobookshelf API. The applications can use the same NAS with separate directories. Langy's internal narration directory mixes generated chapters, completed recordings, source files and working data. Do not register it as an ABS library. There is no shared-file mode. To avoid creating a second audio copy for a book already in ABS, turn on progress sync only and keep playback in ABS. Importing the recording for local playback creates a Langy copy.

Langy checks for duplicate titles in the destination before uploading. If a match has audio, **Process queue** asks for approval before replacing a local recording. Approved replacements download and align before removing only the named local recording. Rejecting the offer or a failed alignment keeps the local recording. Titles without usable audio block duplicate exports. Fresh uploads use a unique directory and filenames. **Check ABS upload** verifies the exact file after an interrupted upload without sending another copy. Imports accept up to 200 ordered tracks, 1 GiB and 72 hours per recording.

### Progress sync

With sync enabled, web and Android readers use exact timestamps for linked identical recordings. Other editions and reading-only books use approximate percentage when title and author match uniquely. A folder mapping narrows the match to that destination. Missing authors, different titles and ambiguous editions require an explicit choice. Ebook-only items exchange `ebookProgress`. An exact ebook page can still depend on edition-specific information. Different saved positions can be reviewed in **Choose where to continue**. Offline positions retry when connected. Disabling sync blocks position reads and writes, including for existing linked recordings.

Book recommendations include **Search Anna’s Archive**, opening a search for the recommended title and author on your configured mirror. You choose the edition and import it normally. Single and bulk Anna’s Archive downloads enter the background queue immediately. **Queue if unavailable** is enabled by default, retrying transient failures every six hours; individual requests can opt out, and the global Book sources setting can disable retries. Invalid credentials are not retried automatically. Free slow-download browser checks still require user interaction.

Open **Settings → Language → My reading languages** to save the languages you read. Import book and bulk downloads suggest only that list for primary/additional languages, while blank fields still use automatic detection and other valid language codes remain accepted. The list follows your reader account across browsers. Portuguese (`pt`, `pt-BR`, `pt-PT`) is supported by analysis, hover requests, language-aware narration and PDF OCR (`por`).

Open **Bookmarks** in the reader toolbar, or press **M** (customizable), to save the current EPUB/PDF position with a label and optional note. Saved bookmarks follow your library across browsers; opening one uses the same page/audio navigation and allows returning with the previous-location control. Repeatedly saving the same source position updates its note instead of adding duplicates. Demo bookmarks are private to each visitor.

To report a text error, select a passage and choose the flag. Save it for later under **Bookmarks → Text errors**, or send a suggestion to the owner of a shared book. Only the reporter and the owner can see it. In a PDF or its simplified EPUB, the owner can correct a unique match on one page. Review the surrounding text before applying a change. This updates the extracted text for reflow and future narration while preserving the original PDF. Native EPUBs support reports and suggested corrections. Reporting is available online outside the public demo and Safe Mode.

Choose **Bookmarks → Export bookmarks (.txt)** while connected to download your saved bookmarks for the open book in one UTF-8 text file. The export follows the list order and includes the title, author, locations, timestamps, saved passages and notes. Save any edits first. Shared books export only your own bookmarks. New selections keep up to 32,000 characters separately from the short label. Earlier selections retain only the label and notes Langy originally saved.

Select text and choose the bookmark icon or press **K** to save that passage. Type a note if you want one, then press **Enter** to save. **Shift+Enter** adds a line break in a note.

While reading, **[** rewinds audio ten seconds and **]** skips forward ten seconds, including with the toolbar hidden. Both shortcuts are customizable in Settings. Scroll over the playback speed control to change speed in **0.05×** steps between 0.5× and 2×; ordinary page scrolling is unchanged.

**Import book** and **Book details** include six selectable default covers: Terracotta, Forest, Ocean, Night sky, Parchment and Plum geometry. Previews show your title and author. The choice is saved with the book across browsers. **Original / automatic** restores the embedded image when available, or the existing generated cover; choosing a design never alters the EPUB/PDF or deletes the original cover.

On phones and tablets, **swipe left or right** or **tap a blank side margin** to turn pages. A single tap on a word opens word help. Double-tap a word to play audio from there. Double-tap blank center space to play or pause, or tap it once to toggle fullscreen. Swipe up to toggle the audio toolbar. Swipe down to close it or open sections when it’s already closed. Enable edge taps, double taps, and swipes under **Settings → Appearance → Reading controls**.

**Press and hold a word** to select it, then drag across the passage. After lifting your finger, use the handles to refine either end. Choose the bookmark or explain icon to act on the selection. Tap elsewhere to dismiss the selection and resume turning pages with gestures. In the Android app, EPUB and PDF passages use Langy’s handles alone. Notes and search fields still use the Android text controls.

**Spread or pinch two fingers** to change the reader’s text size in a reflowable EPUB or zoom the current PDF page. Use one finger to pan a zoomed PDF. Desktop trackpad pinches and Ctrl+mouse wheel over the book change the desktop reading size, which is saved separately from the phone/tablet size.

Page turns, layout changes and source jumps render sequentially; an explicit section/link jump replaces waiting page turns. Missing page-level audio matches interpolate between neighboring text anchors instead of seeking to the chapter beginning. An old audio reveal cannot override a new manual turn. A stalled render has a deadline and can restore the reader at the saved location.

**Analysis & audio** shows the size of the stored PDF or EPUB, excluding separate audio recordings. The saved analysis appears while chapter and audio details refresh. Langy reuses completed analysis until the text, selected languages or EPUB audiobook selection changes, or you choose **Analyze again**.

Each library card and **Analysis & audio** shows the book's **word count**, including repeated words, names and numbers. This counts surface word occurrences in readable text using Unicode word segmentation, independently of unique lemmas and vocabulary filters. Mandarin Han-character occurrences are shown separately. EPUB counts are extracted locally before lemma analysis and recover automatically for existing books even if the language service is unavailable. PDF text extraction still needs the language service. Illustrations and image-only sections are skipped without changing chapter positions; text stored only in images needs OCR and contributes no selectable words.

**Total words read** at the top of the library estimates reading volume from displayed passages and books marked read. Saved page-view history is included automatically. Overlapping views and layout changes within a reading session count once; reopening a book starts a new session, so rereading counts again. Marking a book read fills only the source positions not already tracked, and marking it unread removes that inferred contribution while retaining tracked reading. Mandarin characters have their own total. Pending completed books contribute when text counting finishes; lemma analysis can finish separately. Counting runs locally without AI API calls, and totals refresh when you return to the library.

Each library card has **Mark as read**, which adds a saved **Read** badge. Select **Mark as unread** to undo it, and use the **All books / Unread / Read** filter to browse by completion. Status is stored on the server and persists across browsers and restarts; demo visitors have their own temporary status, including for the shared sample book. Marking read preserves the reading position and contributes the analyzed book's vocabulary as one complete reading, including books already marked read before this update. If analysis is pending, the contribution appears when it finishes. Marking unread removes the inferred completion contribution and keeps actual tracked reading.

In the category editor, enable **L1 Folder** for books you read without comprehension assistance. This hides summaries, tap/hover definitions, synonyms and translations, phrase explanations, character guides and pinyin for existing books and books imported or moved into that folder. Reading, whole-book search, bookmarks and audio stay available. Turning it off restores your saved assistance preferences. Each account controls its own folders; sharing a book does not turn assistance off for other readers. The choice is saved with the folder and applies to downloaded books using that saved metadata.

In the category editor, optionally choose a **Folder language**. Saving assigns it to books already in the folder; imports and books moved there also inherit it as their primary language. Books using automatic detection become restricted to the folder language, while explicitly selected additional languages are preserved for mixed-language books. Changing a book's language queues fresh analysis without replacing the book file, audio or bookmark. Clearing the folder language stops automatic assignment and keeps the books' current language settings.

| Key | Action |
| --- | --- |
| Right arrow | Next page |
| Space | Play or pause when narration is enabled; next page when narration is off (default) |
| Left arrow | Previous page |
| F | Full screen |
| S | Open or close the current page summary |
| P | Play or pause narration |
| A | Show or hide the audio toolbar without pausing narration |
| Y | Show or hide inline pinyin |
| T | Show or hide the current sentence translation in a book with linked translations |
| B | Return to the location before following an internal book link |
| K, while text is selected | Bookmark the selected passage |
| E, while text is selected | Explain the selected passage |
| Down / Up, while a word popup is open | Cycle the active entry’s meanings |

Change assigned keys in **Settings → Hotkeys**. Space always controls playback while narration is enabled; when narration is off, its assigned action applies. **A** toggles the audio toolbar while playback and page following continue. Existing custom key assignments are preserved when new shortcuts are introduced; a conflicting new shortcut starts unassigned. Navigation and summary buttons also work on touchscreens. Hold Left or Right to continue turning pages at keyboard-repeat speed; only one page change runs at a time, with at most two pending turns. Toggle shortcuts ignore held-key repeats.

Following an internal EPUB or PDF hyperlink records the location you left. Use the visible **Back to text** button beside the page controls or **B** to return, including after paging through a footnote section. Nested links can be retraced one at a time. EPUB returns use stable text CFIs, and PDF returns retain the page and scroll position. Normal page turns, narration following and layout changes do not add return steps. Return history resets when the book closes. PDF link annotations are clickable; external PDF web links open in a separate tab.

Reading preferences, pinyin visibility, typography, theme, audio preferences and custom hotkeys are cached in this browser and synchronized with the signed-in reader account. Saving a partial preference update keeps the other saved settings. Offline changes synchronize when the connection returns; device names and progress-sync toggles stay local.

Open **Sections** in the reader to filter and jump to a chapter, book section or PDF bookmark. **Reading outline** in EPUBs builds a navigable list from headings, section breaks, and the opening words of passages. It opens automatically for books with fewer than two linked entries. Long stretches of uninterrupted text get approximate reading markers. The outline is built locally from the EPUB and works offline. PDFs also support a direct page-number jump. Section jumps join the reader’s back history.

**Appearance** controls EPUB font, size, line spacing and page width. Choose Paper, Sepia, Dark, Dusk or the near-black Midnight theme and a reader background. PDFs retain their page layout and have fit and zoom controls. Scanned PDFs display normally and need selectable text for summaries and word help.

**Language help** controls what happens when you hover or tap. Choose a translation, target-language definition, synonyms, or Off. Translation and summary languages default to English and accept language names or [BCP 47 codes](https://www.w3.org/International/articles/language-tags/), including Spanish. Definitions and synonyms use the language set on the book. EPUB metadata supplies a language when available. AI output quality varies with the language and model.

Move the pointer from a word into its definition to read or scroll. When several entries are available, use **↑** and **↓** on the keyboard or in the popup to cycle through them. Click the counter to choose from the list. Press **Esc** to dismiss the popup.

Under **Settings → Language help → Translation and summary defaults**, keep **Same defaults for all reading languages** or choose separate defaults for each language in **My reading languages**. Translation and summary outputs can differ: for example, Portuguese books can use English translations and Portuguese summaries while Chinese books use Spanish translations and English summaries. Blank overrides inherit the shared defaults. Word and selected-phrase translations use the detected passage language, including in mixed-language books; page summaries, deeper explanations and book questions use the primary book language’s summary default. These choices sync with the account and do not change the interface language, native language or vocabulary tracking. Switching back to shared defaults keeps the separate choices for later.

**Dictionary synonyms** look up words and recorded inflections in local WordNet and Wiktionary indexes. Each group shows its source and meaning. When a source has a definition for the word, Langy can show that meaning even when it has no synonym. The bundled reading notes cover selected regional and literary terms, including *tiliches* and *entilichada* in *Pedro Páramo*.

To fill uncovered entries, enable **Explain missing synonym entries with AI** under **Settings → Language help**. Langy asks for a simple equivalent that fits the sentence, using the surrounding text and any available grammatical clues. For both this fallback and AI definitions, Langy retries once when it detects a circular explanation or a copied passage. It leaves rejected answers out of the cache. The option is off initially. Dictionary lookups run offline.

The summary panel sits to the right of the book or below it on narrow screens. Leave it open to get a new summary as you turn pages. Page summaries stay within three short sentences. Select **Go deeper** for a fuller explanation or choose a suggested question about the page. Go deeper uses short, separate sections: **On this page** (up to two sentences), **What it means** (up to three), and optional **Useful context** (one sentence). It focuses on the current page's events, wording and implications, using earlier or historical context only to clarify a detail on that page. It requests original wording and avoids a whole-story synopsis, general biography or publication dates. If the response mostly copies the supplied text or omits the explanation, Langy retries once; a second unsuccessful response shows an error you can retry. Short supporting quotations remain allowed. The AI generates the questions from the reading context and answers them when selected. For longer books, Langy looks across the earlier pages for relevant passages.

## Connect an OPDS reader

Your self-hosted installation publishes an [OPDS 1.2](https://specs.opds.io/opds-1.2.html) catalog at **`http://YOUR_SERVER_IP:8088/opds`**. Open **Settings → Devices** to copy the address for your current installation. No extra container or model is needed.

On Xteink with [CrossPoint firmware](https://github.com/crosspoint-reader/crosspoint-reader/blob/develop/USER_GUIDE.md), open **Settings → Connectivity → OPDS Servers → Add Server**:

- Server name: `Langy`.
- Server URL: `http://YOUR_SERVER_IP:8088/opds`, or your installation's HTTPS hostname followed by `/opds`.
- Username/password: your own Langy account credentials when sign-in is enabled (the initial administrator uses the credentials configured in `.env` until changed). CrossPoint supports HTTP Basic authentication; it cannot complete an interactive Cloudflare Access login.

Browse **All EPUB books**, **Recently added**, or **Categories**, or search by title/author. Feeds contain at most 20 entries per page for small readers. Downloads keep the original EPUB and its table of contents. The separate **PDF books** catalog serves original PDFs for compatible readers; Langy does not convert them for Xteink. Other OPDS clients can also use `/opds/books?format=all`.

The Xteink must be able to reach that server address over Wi-Fi. `localhost` refers to the device itself. Use HTTPS for connections outside your trusted home network. The catalog, search, covers and downloads all use the same Langy sign-in; passwords are not included in catalog URLs. The demo OPDS catalog publishes only its three original immutable sample stories. Visitor uploads and categories are never included or downloadable through this endpoint.

OPDS supplies books to the device. Its firmware handles reading and dictionary lookup; Langy's AI summaries and audio synchronization remain in the browser. Reading position uses the separate sync connection below. Actual Xteink hardware has not been tested.

## Sync reading progress with CrossPoint or KOReader

Langy includes an account-specific **KOReader Sync (KOSync)** endpoint at **`http://YOUR_SERVER_IP:8088/kosync`**. No extra container, model, or paid service is needed. Your Xteink can keep CrossPoint firmware; KOReader Sync is the protocol used to exchange reading positions. Open **Settings → Devices** in Langy to copy your installation's sync URL and set a name for each browser.

On CrossPoint, open **Settings → Connectivity → CrossPoint Sync**:

| Setting | Value |
| --- | --- |
| Server type | **KoSync** |
| Server URL | Your Langy address followed by `/kosync` |
| Username | Your Langy account username |
| Password | Your current Langy account password |
| Document matching | **Binary/content**, if your version offers a choice |

Authenticate with that account. Account registration is disabled. For KOReader, choose the same custom server under **Progress sync**, use content-based document matching, and log in with these credentials. CrossPoint and KOReader versions may label their controls differently. On CrossPoint, open the reader menu and select **Sync Progress** before switching devices. **Sync On Sleep** is optional on versions that offer it; leave **Sync Clippings** off for this server. See the [CrossPoint sync guide](https://github.com/crosspoint-reader/crosspoint-reader/blob/develop/USER_GUIDE.md#367-koreader-sync-quick-setup).

**Download the original EPUB from Langy's OPDS catalog**, then open that same book in Langy. Matching uses the same sampled file checksum as KOReader and CrossPoint, so renaming a file is fine but editing or converting it can produce a different document ID. Use an address both devices can reach; use HTTPS when accessing it outside your home network. Interactive Cloudflare Access login pages cannot be completed by these sync clients.

Langy saves page changes after a short pause, checks on opening a book, when returning to the browser, and every 20 seconds while the reader is visible. Opening a book resumes its shared position automatically when this browser has no unsynced changes. An update arriving while you read, or a conflict with offline reading, offers **Resume there** and **Keep this position**. The browser uses version checks to avoid silently overwriting another device's newer position. Native KOSync clients use the protocol's last-write-wins behavior; sync before switching readers. Moving backward intentionally is supported.

EPUB progress is mapped through source text locations and Unicode offsets, rather than device-specific page numbers. If a reader emits a location Langy cannot resolve, it resumes approximately and tells you. Reflowed pages can start a little before the saved word. PDFs share fixed page positions with compatible readers. The sync button retries an unavailable connection; local browser progress remains saved offline. You can disable syncing for a browser in **Settings → Devices**. This transfers reading position only, not bookmarks, annotations, vocabulary, or audio time.

Device connections require a password. If the initial administrator prefers separate sync credentials, add `READER_SYNC_USER` and `READER_SYNC_PASSWORD` to `.env` and restart the reader service; blank values use that account's current Langy login. Other readers always use their own Langy username and password, with separate progress for the same document. Browser-to-browser sync also works on a trusted LAN installation without a password, but native device authentication stays disabled until a password is configured. The sync password or its derived key is never sent to the browser settings API. Progress is stored in `progress.sqlite` in Langy's data volume; include the volume in backups. The public demo disables shared progress sync entirely.

Protocol requests, position mapping, browser conflicts, and offline recovery have automated coverage. Physical CrossPoint/KOReader devices still need an end-to-end check after deployment.

## Available storage

The library shows the current account’s saved media usage and remaining allowance, constrained by the free space on the server’s data drive. Administrators set a **Saved library limit (GiB)** when creating or editing an account; blank means unlimited and zero blocks additional saved media. Owned EPUB/PDF files, original OCR backups, cover images, generated/uploaded/chapter audio, transcripts and imported fonts count toward the allowance. Shared database records, service models and temporary processing space are separate. Shared books count toward their owner’s allowance. An administrator lowering a quota does not delete existing files or prevent reading them. Concurrent imports reserve their space so they cannot independently exceed the same quota. Failed imports clean up partial files. Replacing a cover or OCR output conservatively requires enough room to save the new file while preserving the previous one.

The meter updates when the library refreshes and every minute while visible. **Refresh** checks immediately. Accounts with a limit see their saved library allowance. Unlimited accounts see the data drive’s actual capacity bar, including space occupied by other files or reserved by the filesystem, with their own saved library usage below it. If the server cannot report drive capacity, the saved library usage remains visible with an unavailable message. This is server storage, separate from a reader device’s SD card.

Demo visitors see only their personal upload allowance (four books, 20 MiB each); the demo does not expose the server's disk capacity. The shared demo storage cap still applies independently.

### Optional Ubuntu host maintenance

On a systemd host with a local Docker Engine, run the following from the checkout. This installs two timers for the whole host. It leaves all running containers in place.

```bash
sudo python3 -I scripts/host-maintenance.py install
```

- Every Sunday at 03:30 server time, Docker prunes unused build cache older than seven days across projects on its local builder. A missed run catches up when the timer starts again. Future builds may take longer. The job never runs image, container, network or volume pruning.
- Every 15 minutes the server checks the filesystem mounted at `/`. When usage reaches 80%, it writes a warning to the system journal. It repeats the warning daily until usage drops below 80%, then logs the recovery. Ubuntu also shows a current warning at login when the dynamic message of the day is enabled. Alerts stay on the server. Separate drives and NAS shares are outside the scope of this check.

The installed files are independent of the checkout. Run the installer again to update them. Use these commands to check the schedule and logs.

```bash
systemctl list-timers --all langy-build-cache.timer langy-disk-check.timer
sudo journalctl -u langy-disk-check.service -u langy-build-cache.service --since '7 days ago'
```

To disable both timers and remove the installed units and login message, run `sudo python3 -I scripts/host-maintenance.py remove`.

## Move an existing library to another drive

Prepare and mount the destination drive first, with a persistent mount configured in `/etc/fstab`. The migration helper does not format disks. For example, with your data drive already mounted at `/srv/langy`, run from the repository:

```bash
git pull --ff-only
sudo bash scripts/migrate-storage.sh /srv/langy --tunnel
```

Omit `--tunnel` if you do not use `compose.tunnel.yaml`. The helper requires a running personal reader using a named Docker volume and an existing `.env`. It refuses an unmounted destination or a nonempty destination `library` folder. It builds the reader and verifies its copy tools can run before downtime, stops it to copy all books, recordings, settings and SQLite databases, and compares every copied file before switching. The copy uses the reader's named image without downloading a helper image. Keep this terminal open until it completes.

The helper preserves permissions, retains the original volume and a private `.env.storage-before-*` backup, and sets `READER_DATA_SOURCE` and `READER_STORAGE_ID` in `.env`. Existing credentials, including literal dollar signs, are retained. The reader validates the destination's `.langy-storage-id` before opening any databases; an absent drive or wrong folder causes startup to fail instead of initializing a new library. A failed copy or startup restores the old settings and attempts to restart the original volume. Copies left by an incomplete migration require inspection before retrying.

Your usual Compose commands, including the tunnel override, continue to use the configured host folder through `.env`; no separate storage override is needed. Refresh the storage meter in **Settings → Devices** and verify books, recordings and reading progress after migration. The original volume remains a backup on the previous filesystem, so it continues using that disk's space until you choose to remove it. Do not remove it until the migrated installation has been checked. New installations can keep using the default named volume without these optional settings.

## Lemmas and reading demand

Books are analyzed automatically after import, including books already in the library when the updated app first opens. **Analysis & audio** shows whole-book and per-section vocabulary counts. Spanish, English and Portuguese use contextual spaCy models; other supported languages use lookup tables. Hover help also shows a detected lemma. If lemmatization is unavailable, the app labels its counts as word forms. Detected proper names are excluded from lemma totals.

Spanish future subjunctives such as **hubiere → haber**, **tuviere → tener** and **hiciere → hacer** use attested conjugation paradigms from the installed lookup dictionary, including compound forms such as *hubieres terminado*. Context preserves nouns such as *cantares* and *pesares*. Ambiguous forms show **Possible lemmas** on hover; an unresolved form contributes one provisional lemma, rather than counting every candidate. Existing Spanish and mixed-language books are queued for fresh analysis once after this update, and saved reading exposures are reindexed when it finishes. Book files, bookmarks and audio do not need to be replaced. See [the targeted validation](benchmarks/lemmas/SPANISH-FUTURE.md) for measured results and limits.

Spanish vocabulary normalization also separates attached pronouns: **achicarme / achicándome → achicar + yo**, **agregarlo → agregar + él**, and **aproximarse / aproximársele → aproximar**, with each pronoun tracked at its own source position. Combined model outputs such as “achicar yo” are no longer inventory entries. Attested preterites share their infinitive, including **oyó / oyeron → oír**. Adjective gender/number variants and dictionary-attested noun pairs such as **adulto / adulta / adultos / adultas** share a base word. Participles identified as verbal participles, including **almizclado / almizclada**, contribute to **almizclar**; lexical nouns such as *vestido*, *bolsa* and *música* retain their noun reading. This learner grouping can differ from strict dictionary/UD lemma conventions. Existing Spanish analyses and exposure histories refresh once after upgrade, without changing source words, audio timing or book files. See [the normalization checks](benchmarks/lemmas/SPANISH-FORMS.md) for scope and remaining errors.

Spanish now uses a local dictionary with **668,422 tagged grammatical readings** from [FreeLing's Spanish Resource Grammar data](https://github.com/TALP-UPC/FreeLing/tree/0bae6b7f6d1b405e67658895de54b59bfb3b6338/data/es/dictionary/entries), alongside contextual spaCy analysis. Noun/adjective paradigms and imperative forms come from those grammatical records, covering pairs such as **profesoras → profesor**, **escritoras → escritor**, **investigadoras → investigador** and **leonas → león**. The same clitic grammar applies to any supported verb, including up to three attached pronouns, accent restoration and imperative letter changes. Distinct nouns such as *manzano/manzana* stay separate. Ambiguous readings retain their alternatives on hover. Unknown entries use a conservative lookup fallback; contextual tagging can still be wrong.

The Docker build downloads checksum-pinned dictionary sources and builds the local index. Runtime analysis requires no download, LLM or paid API. The original lexical sources, LGPL-LR license and attribution accompany the derived index in `/opt/models/spanish-morphology/`. Existing Spanish books and exposure histories refresh once after this dictionary upgrade. See [the generalized-rule validation](benchmarks/lemmas/SPANISH-GENERALIZATION.md) for reproducible checks and benchmark limitations.

Mandarin uses **unique Han characters**, with a separate count of character occurrences. English, Portuguese and other languages keep their own lemma/word-form counts. The library and analysis table show separate language totals for mixed books; Mandarin characters are never added to a lemma total. Punctuation, English letters and pinyin annotations are excluded from Han counts. Simplified and traditional variants are distinct written characters. The Mandarin reading estimate receives the character inventory and character coverage within the book, together with sampled passages; it considers character familiarity, compound-word meanings and sentence demands. There are no fixed character-to-ACTFL/HSK score cutoffs.

Langy estimates the reading demand from passages sampled across the book with the configured language model. Its rubric follows the broad Novice, Intermediate, Advanced, Superior and Distinguished ranges in the ACTFL reading guidelines. It considers discourse, syntax, context, vocabulary and inference. The book panel shows a rationale, sample count and quotations verified against the sampled text. The library can filter by the estimated reading range. These provisional text estimates have not been calibrated against formal proficiency assessments. [ACTFL proficiency guidelines](https://www.actfl.org/proficiency-guidelines-overview)

Reading-demand estimation has its own queue, so narration, audiobook synchronization and rescans do not hold it up. Only one automatic estimate runs at a time. The analysis panel distinguishes queued and running requests, shows elapsed time and errors, and offers **Retry reading estimate** (or **Restart reading estimate** while pending) without repeating vocabulary analysis. A request has a hard 100-second deadline in addition to the AI connection's request timeout. Interrupted requests resume after a restart; missing estimates for analyzed books are queued automatically. An unavailable or slow model is reported as an error instead of leaving the estimate pending indefinitely.

The OPI assesses a person's speaking. Langy's reading estimate describes text demand. A reader's proficiency requires performance assessment. [ACTFL OPI](https://www.actfl.org/assessments/postsecondary-assessments/opi)

## Seen vocabulary and recommendations

Langy records vocabulary from the text visible on a page after it remains displayed briefly, independently of whether audio is enabled. Inflected words use the analyzed lemma; proper names are excluded in line with book analysis. Mandarin uses individual Han characters, and each other language keeps its own lemma or word-form inventory. **Vocabulary** in the library opens the saved catalogue, with language/search filters and dates. Records are shared by browsers using the personal installation; demo visitors keep separate, expiring catalogues. Previous reading and KOReader progress do not automatically mark vocabulary as seen. A bounded browser queue retries temporarily failed saves.

Vocabulary analysis treats a bound **anti-** prefix as part of its word, including joined and hyphenated forms. It does not add a separate `anti` lemma for `antihéroes` / `anti-héroes`; independently written `anti` and unrelated words such as `antiguo` retain their ordinary analysis. Tokens containing numerals, including Unicode digits and split forms such as `U2`, `4x4` and `COVID-19`, are excluded from lemma inventories. These filters do not remove text or reduce the independent surface word/read counts. Existing analyses refresh once after upgrading; saved reading ranges are retained and their vocabulary contributions are rebuilt.

**Vocabulary → Exposures before likely known** sets a threshold from 1 to 10,000, initially 20. The catalogue shows each item's exposure count and whether it reaches the threshold, with separate likely-known totals for every language and Mandarin characters. Book analysis shows likely-known counts alongside seen and not-yet-seen vocabulary. With the default threshold of 20, the **Words below threshold** list includes items with 0–19 exposures. An unseen item has zero exposures. This estimate uses tracked reading plus inferred exposures from books marked read; the catalogue separates those sources. The default is an adjustable heuristic, not a validated mastery cutoff. Changing the threshold recalculates the estimate immediately and keeps the reading history.

A read mark counts each analyzed lemma or character occurrence in a book once, adding only source positions not already encountered in tracked reading. A partially read book therefore fills its remaining gaps; a fully tracked first pass is not counted again. Additional tracked rereading sessions are retained. Repeated read marks and reanalysis do not inflate the tally. Marking unread removes the inferred contribution alone. The read mark is evidence supplied by you, not proof of attention, comprehension or mastery; saved progress and KOReader positions alone do not create it.

Each occurrence of a lemma or character counts once per reading session. Inflected forms contribute to the same lemma; overlapping pages, retries and font/layout changes do not count the same occurrence again. Reopening a book to reread it starts a new session. Earlier saved reading ranges are reused conservatively as a single legacy session per book because previous versions did not distinguish rereading sessions. Language corrections rebuild the occurrence catalogue from those saved ranges.

Open **Analysis & audio → Vocabulary** for a reading difficulty preview. Each bar shows the share of distinct base words, word forms or Mandarin Han characters in that section or PDF page that you have yet to encounter in Langy. Choose a language in a multilingual book. Tap the chart, drag or use the arrow keys to inspect a section and its counts. Gaps indicate missing data. The preview uses your reading history and the book’s analysis without requesting an AI estimate.

Library cards and **Analysis & audio** show how many unique items are **Not yet seen**, separately for each language. This is an exposure estimate, not proof that a word is unknown or mastered. **Fewest new words** sorts by `distinct unseen lemmas ÷ surface word count × 1,000`, lowest first. Book cards show the raw count and rate; for example, 300 unseen lemmas in 100,000 words is 3 per 1,000, ranking ahead of 100 in 10,000 words (10 per 1,000). The denominator includes repeated words, names and numbers, matching the book's word count. The numerator counts each unfamiliar lemma once regardless of its frequency; the rate is not a percentage of unknown word occurrences or a proficiency score.

Mandarin uses distinct unfamiliar Han characters per 1,000 Han-character occurrences. Mixed books calculate a separate rate for each language and use the mean of those rates for sorting, without adding lemma counts to character counts or letting familiar text in one language dilute another language's rate. Missing or zero-length text has no rate and sorts after measured books; a genuine rate of zero sorts first. Existing books gain these rates from their saved text automatically without reuploading or AI requests. When a book's language selection changes, its saved reading ranges are reanalyzed to correct the catalogue as well as its book statistics.

Select **Find books with similar vocabulary** in a book's analysis panel to see other analyzed books from your library, ranked by the average per-language Jaccard overlap of their vocabulary inventories, then by lower unfamiliar vocabulary density when similarity ties. Matches show shared vocabulary and the candidate's not-yet-seen counts and rates. Mandarin character overlap is compared separately from lemma overlap. Recommendation calculation is local, needs no AI call, and does not infer similarity of plot or genre.

### Discover books beyond your library

Open **Discover** in the header or **Discover books** in the library sidebar. Choose a book language (blank uses the most common primary language in your library), optionally describe what you want to read, and select **Find recommendations**. The model configured under **Settings → AI connection** examines library titles, authors, categories and read status, plans web searches, then selects up to six books from verified catalogue records. Each recommendation includes a brief connection to specific library books and source links. Bundled Ollama and your own local Ollama/OpenAI-compatible server are supported; no separate paid model or search API is required. A paid provider selected in AI connection retains that provider's normal billing.

Discovery uses a bundled, private [SearXNG](https://docs.searxng.org/admin/installation-docker.html) search service and the [Open Library Search API](https://openlibrary.org/dev/docs/api/search) for title/author records. Model-proposed titles are search leads until verified; the model can select only returned catalogue IDs. Books already in the library, duplicate titles, unsupported languages and unsafe source URLs are filtered out. Imported recommendations disappear from saved results. This verifies catalogue identity, not every literary interpretation; the explanation remains an AI suggestion. External books do not get estimated vocabulary overlap or reading difficulty until imported and analyzed.

The initial `docker compose up -d --build` starts search too. To add it to an existing installation without rebuilding language or Ollama:

```bash
docker compose --env-file .env -f compose.yaml -f compose.tunnel.yaml \
  up -d --build --no-deps search reader
```

Omit `-f compose.tunnel.yaml` if you do not use the repository's tunnel stack. Search exposes no host port and needs no public hostname. Its configuration and cache use `search_config` and `search_cache` volumes; the upstream startup script creates a random secret from the configuration template on first launch. To reuse an existing SearXNG instance, set `READER_SEARCH_URL` in `.env` to its base URL and enable its JSON search format. If general search fails, the app explicitly labels catalogue-only recommendations; if no candidate can be verified, it displays an error rather than unverified titles.

Discovery runs on request in a background queue with cancellation, time limits and explicit progress. Results persist across restarts, are reused for matching requests for up to 24 hours, and are marked stale when the library or selected model changes. Larger libraries are fully counted and sampled for bounded AI context. Search queries use titles, authors, language names and literary topics; full book text and vocabulary records are not sent to the web search services. Internet access is required for search and catalogue lookup. Demo results are scoped to each visitor and expire with that visitor. Open Library requests are cached, serialized and spaced to respect its default request limit.

Open **Analysis & audio → Vocabulary → Words below threshold** for a searchable, language-filtered list of that book's lemmas or Mandarin characters with fewer exposures than your saved likely-known threshold. Items are sorted by the fewest recorded exposures first; ties prioritize items occurring more often in that book. Each row shows its exposure count, frequency in the book, and an expandable example from the original text. Opening the list does not record reading exposures. Zero means no recorded encounters, not proven unfamiliarity; read-book contributions are included and the same written item in different languages stays separate.

The **Meanings** selector offers **English translation**, **Spanish synonyms / equivalents**, or **Spanish definition**. Meanings load progressively for ten items per page using the configured AI connection and the book's example passage. Spanish synonyms come from local dictionaries and are labelled as possible senses; when no synonyms are available, a labelled Spanish definition is generated instead. Other languages receive Spanish equivalents in synonyms mode. Generated meanings are labelled as AI output and do not alter lemma analysis or exposure counts. Successful meanings are cached with the book analysis, example passage, output mode and AI connection; changes to those inputs invalidate them. Errors can be retried per row. Demo AI rate limits apply, and every demo visitor has their own vocabulary threshold and exposure history.

## Benchmark lemma accuracy

A separate benchmark compares Langy's checked-out analyzer with Stanza using a supplied answer key. It includes pinned published Spanish, Portuguese and English annotations, an original challenge key, and separate Mandarin character checks. It writes a readable summary and a CSV of disagreements without accessing or changing your library or running reader. The first build downloads the public models/reference data; inference then runs locally without paid APIs.

```bash
cd ~/Langy-Reader &&
git pull --ff-only &&
bash scripts/benchmark-lemmas.sh
```

Results are saved under `benchmark-results/`. See [the benchmark instructions](benchmarks/lemmas/README.md) for the answer-key provenance, model versions, scoring conventions and options. Original challenge labels have not had independent human adjudication; published treebank and novel accuracy should be assessed separately.

## Mixed-language books, Mandarin and Portuguese

Books are monolingual by default, using their automatically detected or manually chosen primary language even when EPUB tags suggest other languages. In **Book details** (the pencil on a library card), enable **Multiple languages in this book**, add each language, and save. For a Mandarin–English book, select Chinese/Mandarin and English. Analysis, hover help, pinyin and narration are restricted to that selection, including when EPUB tags disagree. Excluding the primary language makes the first selection primary. Saving automatically queues fresh analysis of the existing file and removes stale totals while it runs; no reupload is needed. An empty extra-language field never requires another selection: Enter can save the book, and with no selections the primary language is used automatically. Turn this option off to return to the primary language only. The same choices are available during import. Existing unrestricted analyses are refreshed automatically; explicit multilingual selections are preserved.

When multiple languages are enabled, Langy uses EPUB `lang` / `xml:lang` tags and script/passage detection for word help, vocabulary analysis and narration. Mandarin, English and Portuguese passages can coexist in a book without sharing a vocabulary counter. Automatic identification of short, untagged passages can be ambiguous; correct language tags and the primary **Book language** help. Portuguese analysis supports `pt`, `pt-BR` and `pt-PT`; inflected forms are mapped to lemmas and known contractions are included in the vocabulary analysis.

Hover or tap Chinese text to see **the whole word's meaning, tone-marked pinyin, and the meanings/readings of each character**. Compound meanings are displayed separately from character meanings: a compound need not mean the literal combination of its characters. Simplified and traditional headwords come from the bundled [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) dictionary, with [Unicode Unihan](https://www.unicode.org/reports/tr38/) readings and definitions for additional characters. [pinyin-pro](https://github.com/zh-lx/pinyin-pro) supplies phrase-aware pronunciation; dictionary readings correct recognized compounds and alternatives remain visible for ambiguous readings. Unknown meanings/readings are explicitly unavailable. The normal English gloss lookup is local and needs no LLM/API request. Other hover modes still use their configured dictionaries or AI connection.

Mandarin dictionary popups show **one card at a time**, beginning with the whole word’s first dictionary definition and pinyin. **Down / Up** move through the word and its characters in order, for example **有意思 → 有 → 意 → 思**. The **▾** selector jumps to a card; **More meanings** expands that card’s other definitions. The compound and all character sections are never stacked on screen together. Other languages use the compact selector to cycle dictionary senses. **Escape** closes the popup (or an open alternatives list first). Closing resets the next lookup to the whole-word card, including cached lookups. A late AI translation preserves the selected card and appears only on the whole-word card.

For Mandarin books, use **Pinyin** in the lower reader toolbar, or enable **Settings → Language → Show pinyin above Chinese text**, to keep pronunciation visible while reading. The toolbar and **Y** shortcut share this setting. Turn it off to remove Langy's inline pronunciation; the setting follows your reader account and does not disable hover pronunciation. Pinyin is drawn above the original text (alongside vertical text), without changing EPUB/PDF text nodes, source word offsets or saved progress paths. It updates after page turns, resizing and font changes. Reflowable EPUBs reserve additional line spacing; fixed PDFs need selectable text and retain their original layout. Publisher-provided ruby annotations retain their source formatting. Noto Sans SC/TC font fallbacks are bundled for Chinese; very rare glyphs still depend on font coverage.

Under **Settings → Narration → Voices by language**, **Match Kokoro voices to passage languages** switches voices as the language changes, while preserving one continuous book recording. Standard Kokoro presets include Mandarin `zf_xiaobei`, Portuguese `pf_dora`, and English `af_heart`; your server must provide the selected voices. Set per-language overrides to use other voices, including a European Portuguese voice supplied by your TTS server. Kokoro's Portuguese presets use Brazilian Portuguese. Custom voice IDs without a recognized Kokoro language prefix retain your chosen voice unless an override is provided. Narration stays disconnected in the demo.

Uploaded mixed-language recordings use multilingual speech recognition instead of forcing the primary language. Alignment can match simplified recognized speech to traditional source text while leaving the book itself unchanged. Existing mixed-language recordings can be synced again or rescanned; changing narration voices requires generating new audio. Recognition quality still depends on the model and the recording, and estimates remain labelled.

CC-CEDICT data is distributed under CC BY-SA 4.0, Unihan under the Unicode license, pinyin-pro under MIT, and Noto fonts under the SIL Open Font License. Source links and notices are included with the dictionary and font packages. Dictionary definitions are indexed separately from application code.

## Kokoro narration

The top-right headphone button and the customizable **A** shortcut share the same audio-toolbar toggle. Either can show narration when it was disabled, then hide or show the toolbar without stopping playback. The button's pressed state indicates toolbar visibility; narration itself can still be disabled in Settings.

Open **Settings → Narration** on your personal installation. Under **Kokoro connection**, enter your API base URL (for example, `http://host.docker.internal:8880/v1`) and model (`kokoro`). Return to **Voice** to select a voice for the book's language, such as `ef_dora` or `em_alex` for Spanish. The optional API key stays on the server. **Save and find voices** tests the connection and accepts both voice IDs and objects returned by Kokoro. You can also initialize the connection with `READER_KOKORO_URL`, `READER_KOKORO_VOICE`, and `READER_KOKORO_API_KEY`.

Select **Audio** (the headphone button) in the reader to show audio controls. **Generate book audio**, available in the player and under **Analysis & audio**, creates one complete MP3 for the entire book. The same recording plays continuously across displayed pages and source sections. Its scrub bar has chapter ticks and a chapter menu, and the MP3 contains chapter metadata. EPUB markers use the table of contents and headings; unlabelled text uses section breaks or clearly labelled reading markers. PDFs use bookmarks when available, with page markers as a fallback.

The headphones button and **A** shortcut toggle the same audio toolbar while playback and page following continue. Space still plays and pauses; press the button or shortcut again to reveal the controls. Use full screen and **Appearance → Auto-hide docks in full screen** for a view with only the book text. The top and bottom toolbars hide after two seconds of inactivity. Tap either edge to show them again. Temporary audio controls use the same delay and stay open while you scrub.

## Upload your own audiobooks

On a self-hosted installation, open a book's **Analysis & audio → Audio → Upload audiobook**. Upload MP3, M4A, M4B, OGG/Opus, WAV, FLAC or AAC, give the recording a name, then select **Sync with book** when preparation finishes. Uploads do not require Kokoro. A reverse proxy may impose a smaller upload limit.

Select one complete audiobook or up to **200 chapter files**, totalling **1 GiB** and at most **72 hours per recording**. File names are sorted naturally (`1`, `2`, `10`); use **Move up / Move down** before uploading to set the chapter order. Background preparation normalizes and joins them into one continuous MP3, with file boundaries in the player's chapter menu and scrub bar. Alignment still uses the actual book text, so audio chapters can differ from EPUB sections or displayed pages. Preparation resumes after a server restart. Original chapter files remain individually downloadable, and **Download complete MP3** downloads the joined recording with embedded chapter metadata. Upload another set under a different name to keep multiple narrators or editions.

Syncing runs in the background using the local multilingual speech model. Transcript checkpoints survive a restart and can be reused for another sync. Unique phrase anchors align recognized speech to the book; the resulting match percentage is displayed. Abridged audio, introductions, OCR errors and different editions can reduce coverage. Recordings with too little matching speech are rejected. Unmatched positions within matched sections are estimated for page following, and estimated words are never highlighted. Sections absent from the recording are skipped during playback.

Upload and sync several recordings of the same book, then choose **Recording** in its reader to select a narrator or edition. Each book’s recording selection follows your reader account. Generated narration stays available as a separate choice. Original recordings can be downloaded or removed independently in **Your audiobooks**. The public demo includes a bundled, word-timed synthetic English recording of The Note in the Book and previews recording controls without accepting audio uploads.

Pages always follow playback and scrubbing, including jumps across chapters and repeated scrubs while paused. **Settings → Narration → Highlight spoken words** independently controls the visible word highlight. Font changes preserve playback position. Turning a page manually seeks to that page in the full recording; clicking a synchronized word or chapter marker also seeks while preserving play or pause state. PDFs stay linked to their fixed page numbers. Scanned pages need an OCR text layer to be narrated.

Select **Podcast mode** in the audio player for larger playback controls: rewind or fast-forward **10 seconds**, play/pause, previous/next audio chapter, and speed presets from **0.5× to 2×**. The chapter buttons use the same markers as the scrub bar. Skips and chapter jumps preserve play or pause state; page following stays active with highlighting on or off. Choose **Compact player** to return to the smaller controls. The podcast layout and playback speed are controlled in the player and saved with your account. Settings retains connection/generation options and optional word highlighting. Supported browsers also expose play/pause, 10-second seeking, and chapter actions to device media controls. Audio downloads remain available under **Analysis & audio → Audio → Download complete book MP3**.

In the Android app, pinch inward on the library to fit more books across or spread two fingers to enlarge the covers. The grid stops at three and eight columns and saves your choice when you lift your fingers. This gesture only changes the library layout.

**Audio remote** controls a book playing on another signed-in device. Start the recording on the listening device and keep its reader open. On your phone, open **Library → ⋯ → Audio remote**. On desktop, select your account name and then **Audio remote**. You can also open the remote from the reader's ⋯ menu. Choose the player if several are active. Play, pause and skip ten seconds either way without moving the audio stream. Both devices need a connection to the same Langy server and account. Closing the book disconnects the player. The demo, Safe mode and installations without sign-in do not offer cross-device control.

Headphone, Bluetooth and lock-screen play and pause controls work where the device exposes media controls to Langy. Next and previous media buttons skip ten seconds. The chapter buttons in the player still move by chapter.

With Android preview **1.5** and the matching server build, start book audio and use your headphones' media button. Press once to play or pause, twice quickly to jump forward **10 seconds**, or three times quickly to jump back **10 seconds**. A headset that sends separate next and previous media commands uses the same jumps. The audio toolbar can stay hidden.

The player's elapsed and total times and chapter-marker labels reflect the selected playback speed. At 2×, a one-hour recording shows 30 minutes. Hover over the time counter for remaining listening time and the original recording position. Changing speed updates these estimates immediately; seeking, chapter jumps, word timing and device media controls still use the original recording timestamps.

## Import iVoox audiobooks

Under **Analysis & audio → Audio → Your audiobooks → Import from iVoox**, paste a publicly downloadable **episode** link. For an audiobook split into episodes, paste one link per line in chapter order. Episode links from `ivoox.com`, localized iVoox hosts and supported iVoox short links are accepted; podcast series and playlist pages need individual episode links instead. The same 200-chapter, 1 GiB and 72-hour recording limits apply. Downloads and chapter preparation run in the background; choose **Sync with book** when the recording is ready.

The importer reads the episode's published download metadata without executing page scripts, then follows public HTTPS download redirects with private-network protection and streaming size checks. It checks each file with ffmpeg before publishing the joined recording. Login-only, paid and preview-only episodes without a public full download are rejected with a message. No iVoox account credentials are collected. Cancel an import from the audio panel. Downloads interrupted by a server restart need to be imported again; accepted chapter preparation and completed recordings persist. External importing is disabled in the public demo.

## Covers from image URLs

In **Import book** or **Edit book details**, paste a direct public HTTPS image URL. Importing a new book saves the cover with it. For an existing book, choose **Import cover from URL**, or save the edited details to import a pasted URL. When the cover transfer starts, book details close automatically; the import appears immediately in Process queue while you continue browsing or reading. Saving details first preserves your title, author and series edits before starting the cover transfer. A newly uploaded file is added before its optional cover transfer starts. Failures stay in the queue, including quick failures, and Details returns to the book editor. Langy downloads and decodes the image, stores a local PNG, and refreshes its cover revision so the device cover cache updates. The original EPUB/PDF and reading progress are unchanged. A failed download keeps the previous cover. Selecting a visual cover design still works; choose **Original / automatic** to display the stored image.

JPEG, PNG, WebP, GIF (first frame) and AVIF are accepted, up to 4 MiB and 25 million pixels. Images are resized within 1,600 × 2,400 pixels. The URL must return the image itself; HTML pages, SVG, embedded credentials and private/local network destinations are rejected, including through redirects. Only the book’s owner can replace its cover. Imported covers are included in offline packs when those packs are downloaded or refreshed.

## Your own reading fonts

Open **Settings → Appearance → Imported fonts**, choose a TTF, OTF, WOFF or WOFF2 file, optionally name it, and select **Import font**. The imported font is selected in the Font menu; choose **Save settings** to apply it to EPUB text. You can remove uploaded fonts there too. Fixed-layout PDF pages keep their original typography. Fonts without a character’s glyph use the reader’s usual fallback fonts.

Font files and their list are private to the account and stored on your server. Font selection follows the account across devices; each device downloads and caches the selected font. Offline packs also check that the selected imported font is saved locally. Retaining downloaded books when switching users keeps the account’s cached fonts without making them available to other accounts. Choose a built-in font if an imported font is unavailable. Each account can store up to 10 fonts, at most 32 MiB per file and 128 MiB total. Font collections and SVG fonts are unsupported. Demo font uploads expire with the visitor’s session.

## Cover image cache

The server saves a small WebP version of each cover the first time it appears on the shelf. Original artwork and full-size generated PNGs remain available for editing and export. **Settings → Appearance → Library → Cache cover images on this device** is on by default. Langy saves up to 300 cover thumbnails per account in browser storage and loads them as you scroll. Updating a book refreshes its saved cover. **Clear cached covers**, disabling the setting, or signing out removes this device’s cover cache. The setting follows your account; cached image bytes stay on each device. CacheStorage requires HTTPS or localhost in supporting browsers; ordinary image loading remains available when storage is unavailable or full. This setting is separate from downloaded offline book packs.

## Sort books by author

Open a category and choose **Author A–Z** or **Author Z–A** in the sort menu. On mobile, open **Filters** first. Langy uses the author name as displayed, groups each author’s books by title in ascending order and puts books without an author last. This also works in **All books**.

## Catalogue books in a series

In **Import book** or **Edit book details**, enter a **Series** name and an optional **Book number**. Existing series names appear as suggestions. Numbers may be fractional, including 0.5 for a prequel or 2.5 for a novella. Clear the series name to remove both fields. Series belong to books independently of their folders, and are included when the owner shares a book. Only the owner can edit them.

Use **All series** in the library filters to choose a series or **No series**. Choosing a series shows its books in numeric reading order across the current folder and other active filters; **Series order** also groups the full library. Entries without a book number follow numbered books. Series names are searchable and appear on book cards; hidden shared books do not contribute series suggestions. In ordinary library sorting, Currently Reading books retain their usual priority.

## Scan PDF books with OCR

PDFs successfully processed by OCR show **PDF · OCR** in the library and reader header, including earlier completed scans. The label follows the saved PDF, so a failed repeat scan does not remove it from an already searchable copy. **Process queue → Details** opens the OCR status dialog directly. Select **⋯ → PDF tools → Scan** on a PDF library card. Once the server accepts the scan, the dialog closes automatically and processing continues in Process queue. **Details** reopens the scan status; a rejected submission keeps the dialog open with its error. Choose the languages in the PDF, the OCR mode and optional orientation correction, then select **Update PDF**. The PDF and image import menus show the book’s languages and **My reading languages** first, followed by other installed models. Both engines support Spanish (`spa`) and Portuguese (`por`). Mandarin defaults distinguish simplified and traditional scripts, including Taiwan/Hong Kong language tags. Vertical models remain an explicit choice. Choose only languages actually present; recognition does not identify an unknown language automatically.

The default built-in engine is OCRmyPDF/Tesseract in the `language` service. Its Docker build installs all packaged languages and pinned `tessdata_best` models for simplified/traditional Chinese, their vertical variants, and English. Chinese scans use 400 DPI and a longer page timeout; other languages use 300 DPI. Rebuild `language` to install these upgraded models. **Replace existing OCR** replaces a detected hidden text layer while preserving visible digital text. **Only scan pages without text** retains existing text pages. Page rotation correction is available in either mode; skew correction is available in the latter because OCRmyPDF cannot combine it with lossless OCR replacement.

### Optional PaddleOCR PDF service

The optional CPU-based **Langy PaddleOCR PDF service** uses a pinned PP-OCRv5 Latin recognition model for Spanish and Portuguese, including combinations with English. It uses the multilingual server model for Chinese, pinyin, Japanese, English alone, and mixed East Asian and Latin scripts. Rebuild the `paddle-ocr` service to install the new model. It requires an AVX-capable Linux host with enough free memory for the server models and page images; a modern home server is preferable to a small board computer. The first build downloads and verifies model files from pinned official PaddlePaddle model repositories over HTTPS. Recognition uses those local files, with network connections disabled inside the recognition worker. No paid OCR API is required.

On the same host as Langy, start the additional service from the repository directory:

```sh
docker compose -f compose.yaml -f compose.ocr.yaml up -d --build paddle-ocr
```

Open **Settings → Devices → PDF OCR**, choose **PaddleOCR**, enter `http://paddle-ocr:8000`, and choose **Save and test OCR connection**. The reader reaches the service through the Compose network. Built-in OCR remains selectable; a failing external scan never silently switches engines or replaces the book.

To run OCR on another server, clone this repository there, copy `.env.example` to `.env`, and set `LANGY_OCR_BIND` to that server’s private LAN/VPN address. Set a long, private `LANGY_OCR_API_KEY`, then run:

```sh
docker compose -f compose.ocr.yaml up -d --build paddle-ocr
```

In Langy, enter `http://YOUR-OCR-SERVER:8093` and the same key. Keep this port on your trusted LAN/VPN; use an HTTPS reverse proxy when appropriate. Inside the reader container, `localhost` refers to the reader itself. This connector requires the supplied PDF gateway; a generic PaddleOCR JSON API, Ollama URL, or language/Whisper URL does not implement its searchable-PDF protocol. Only administrators can change the connection. Keys remain on the Langy server and are not exposed to other accounts; redirect responses never forward them to another endpoint.

### Rebuild the simplified EPUB from a PDF

Choose **⋯ → PDF tools** on a PDF’s cover. To search all editable PDFs by title or author, open **PDF tools** in the desktop sidebar or the library’s top **⋯** menu on a phone. You can also open `/#pdf-tools` on your server.

**Scan** controls OCR mode and languages. **Layout** controls rotation, page splitting, page numbers and heading spacing. **Cleanup** opens manual text review or AI cleanup. You can switch tabs without losing the current scan settings.

### Edit an EPUB after OCR

Once the text is indexed, open **⋯ → EPUB tools** on the book cover. This works for previously scanned PDFs, reviewed PDF text and EPUBs imported from images. Langy uses the saved text, so you can leave the OCR service offline. There is no need to reimport a book.

For a PDF, choose a page in the **Format** preview. **Edit page text** opens that source page in the review editor. Save your corrections there to update the simplified EPUB, vocabulary and future narration. The PDF stays intact. Blank and skipped pages keep their original page numbers and are omitted from the EPUB.

For heading spacing, check **Format → Space after headings** and choose **Save selection**. **Download formatted EPUB** also lets you try the current formatting before saving. Patterns remove matching text from the EPUB in every selected section. Skipping a section for audio leaves it readable. Manual passage exclusions and the numeral, Latin character and symbol filters apply to narration, translation and analysis.

### Adjust the PDF layout

For a PDF with selectable text, choose **Scan → Rebuild EPUB from PDF text** or **OCR mode → Use existing PDF text**. Adjust **Layout** and choose **Rebuild EPUB**. This mode reads the existing text positions locally. It skips recognition and leaves the PDF file unchanged. It is preselected for books Langy already knows have OCR. For mixed scans, choose **Only scan pages without text** to recognize missing pages as part of the update.

Use **Two-page spreads** to set the divider, reading order and single-page exceptions. Each side becomes a separate block of EPUB text. The source page number stays the same for bookmarks and text review. **Exclude printed page numbers** filters isolated margin numbers. Changes apply to the simplified reader, downloaded EPUB, analysis and future narration. Manually edited pages keep their reviewed text. Existing OCR mistakes can be corrected in text review. Rebuilding saves the formatted text for future use and leaves the previous version available if extraction fails.

Enable **Add a line break after detected chapter headings** for PDF reflow, fresh OCR or uploaded images. Langy looks for short standalone chapter titles before combining adjacent lines into paragraphs. For an existing PDF text layer, use **Use existing PDF text** with this option. A printed page number near the margin does not qualify as a chapter title by itself.

Enable **Detect section headings** to pick out several headings on a single page and join wrapped lines of a title. The EPUB uses a heading with a gap before the next paragraph. Detection uses the position, size and spacing of text, so it can miss titles in scans with poor positioning. It works independently of **Running headers** and does not require a repeated title. It also works when generating new OCR text.

Open **PDF tools → Layout → Preview and rotate PDF**. The left and right arrows turn the entire PDF or just the current page in 90° steps. Page changes combine with whole-book turns. **Reset rotations** clears pending changes. **Save rotation only** updates the file without running OCR and keeps reviewed text and selection boxes. **Update PDF** applies manual rotation before splitting spreads and recognizing text. Manual turns override automatic orientation for that scan.

**Running headers** defaults to **Off**. Choose **Keep with space below** to put each detected title in its own paragraph with a gap before the body in the simplified reader and downloaded EPUB. Choose **Remove headers** to omit those titles from extracted text, including narration. Both options detect short lines repeated at a similar height in the top 12% of at least three PDF pages, allowing for changing page numbers and alternating titles. The PDF image and searchable text layer stay intact. Check the result in text review, especially for books with repeated lines of verse or inconsistent OCR. Rebuild both `reader` and `language` to enable these PDF options with either OCR engine.

In **PDF tools → Layout**, enable **Two-page spreads**. Drag the line onto the book fold or use the slider. It starts at 50% and applies at the same percentage of each scan’s width. Use the preview arrows to mark a cover or other **single page**, or enter original scan numbers such as `1, 4–6, 21` in **Single-page exceptions**. These scans are read at full width. Langy reads the left side first unless **Read the right side first** is selected. Both halves stay on one PDF page, preserving page references. The divider is a preview guide and never appears in the saved PDF.

**Exclude printed page numbers** independently omits standalone Arabic numerals in the outer 10% at the top and bottom of newly recognized text. This heuristic may also omit other isolated margin numbers. It leaves the printed image, existing digital text and pages skipped by the OCR engine untouched. Choose **Replace existing OCR** to rescan pages that already have a text layer. Image-to-EPUB imports use the same settings, with exceptions counted in sorted upload order starting at 1. Select these options before uploading. After updating Langy, rebuild the reader and the selected OCR service (`language` for built-in OCR or `paddle-ocr` for PaddleOCR).

PaddleOCR renders one page at a time for recognition and adds invisible, positioned Unicode text to the original PDF. Cropping, page orientation, images, bookmarks and metadata are retained. **Replace existing OCR** removes ordinary invisible OCR text before recognition. In **Replace existing OCR**, mixed pages are scanned even when they contain selectable page numbers or headings. Retained digital glyphs are masked only in the recognition image to avoid duplicate text; the saved visible PDF is unchanged. **Only scan pages without text** still skips pages with existing selectable text. The OCR dialog reports newly recognized characters and scanned/skipped page counts separately from the number of pages containing any text. Service logs show counts for each page without printing book text. Its orientation option corrects detected text-line orientation rather than rotating the visible page. The selected vertical option orders detected Chinese columns from right to left. Recognition quality still depends on scan quality and typography; inspect a representative result before scanning a large collection.

Both engines update the **same book entry**, preserving its ID, title, author, folder, cover, bookmarks and reading status. The selected OCR languages correct its language metadata where needed. The original upload stays as a server-side backup; the searchable PDF becomes the active file. Text analysis refreshes while existing recordings stay stored and can be synced again if text timing changes. Refresh saved offline packs to download the updated PDF. Up to ten documents can wait in the queue, with one scan processed at a time; jobs survive restarts. If the OCR service is still busy (for example after a reader restart or cancellation), waiting scans remain queued and retry sequentially. Failed scans can be retried from Process queue using the currently selected OCR connection. Input/output limits are 120 MiB, 2,000 pages and one hour per document. OCR is available on personal installations.

The reader waits up to 61 minutes for the OCR response, allowing the service's one-hour processing window plus transfer time. This includes waiting for response headers, which arrive only after the searchable PDF is ready; scans longer than five minutes keep their connection open. Connection failures log a diagnostic code in the reader service and expose `errorCode` in the OCR job status, without logging service keys or PDF text. Language/connection checks keep their separate 15-second limit and remain available during a scan. Cancelling stops the reader's transfer; the OCR worker may finish its current document before accepting another.

## Rescan missed audio words

Alignment recovery is automatic. After complete book generation or audiobook synchronization, Langy queues a fresh local recognition pass when word positions are missing, estimated or flagged for review. Existing compatible recordings are checked after upgrading too. Each pass keeps good anchors, processes bounded audio windows, and records its final alignment signature so it does not continually rescan its own results. This uses the local language service, without manual word/time anchors or paid APIs. Recognition cannot recover speech absent from the recording or guarantee exact timing; source and voice quality still matter.

Nearby gaps share bounded recognition clips rather than repeatedly recognizing the same surrounding speech. The worker caches one repair’s source and accepted matches, checks database revisions between clips, and retains conservative anchor and segment checks. Existing jobs keep completed checkpoints and batch only the remaining windows after upgrading. This reduces repeated file extraction, recognition and whole-book reads without generating new narration. Progress percentages describe completed repair windows, not timing accuracy; a 99% accuracy claim would require an independently verified timing benchmark.

For an uploaded audiobook, **Analysis & audio → Audio → Your audiobooks → Sync again** realigns the recording to the text using the saved transcript when compatible. This preserves valid manual timing points. Use **Restore automatic timing** inside the EPUB timing editor to clear a section’s manual corrections.

Choose **Rescan missed words** beside a synced uploaded recording, chapter-file audiobook, iVoox import or completed generated narration. This uses the existing audio and the bundled local speech recognizer; it does not regenerate narration, contact Kokoro, or incur AI API fees. Langy extracts short clips around unconfirmed text spans and recognizes them again with a fresh decoding pass, including gaps across previously unmatched sections. Existing recognized word positions are preserved, and candidates must fit the neighbouring matches and recording boundaries. Recognition confidence and non-silent audio checks reject weak candidates; words are not forced onto omitted or different text.

The panel shows whether repair is queued or running, its queue position, completed passages, newly found matches and remaining unconfirmed words. A repair can yield between recognition windows when another ready task has higher priority. Running and queued repairs support **Raise priority**, **Top priority** and **Lowest priority**. Retry an existing failed repair after updating; its error and completed checkpoints are retained. Results are applied atomically when the pass completes. Playback remains available using its existing alignment while work is pending; retry resumes completed clip checkpoints after an error or restart. **Cancel rescan** discards the pending pass and keeps the current alignment. The active reader refreshes its timing cache without restarting the audio. The audio file and its embedded metadata stay unchanged; the player's timing and markers are refreshed. A rescan can still leave gaps, and retained recognition matches may themselves contain errors. Estimated positions continue to support page following and are never highlighted as recognized words. Rescanning is available on self-hosted installations.

## Generated narration and timing

The persistent queue reuses compatible recordings, then assembles the complete book. Internal processing runs in sections and resumes interrupted work after a restart. The final file is published only after every readable section finishes. Choose **Replace existing recordings** to regenerate, or **Cancel queued audio** to cancel the book job; an active internal section may finish and remain cached. Completed books have one **Download complete book MP3** link. Empty pages are skipped.

On a self-hosted instance, open a PDF's **PDF tools → Cleanup → Review PDF text**. Use **←** and **→** to turn pages when focus is outside an input field. Enter page numbers or ranges to skip front matter. Choose **Draw boxes** and drag around the passages on a page. You can draw up to 16 boxes per page and arrange them in reading order. **Extract boxes to editor** combines their text in that order. Press **Enter** in the PDF preview to extract by keyboard. Image-only boxes use the configured OCR service and the book’s languages. Use **Run OCR on all boxes** to rescan an area whose existing text needs correction. You can also use **Use selected PDF text** or edit the transcription directly. **Save reviewed text** remembers the boxes and applies your edited text to vocabulary analysis and audiobook generation.

If audio work blocks **Save reviewed text**, choose **Open audio queue**. You can wait or cancel a task for that PDF. Choose **Back to PDF editor**, then save again. Keep the editor open to preserve unsaved changes.

**Remove Latin characters** strips Latin-script letters and their attached accents from the current page’s transcript. **Remove all numerals** strips number symbols, including full-width and circled digits. **Remove symbols** strips parentheses, brackets and other symbols while preserving common sentence punctuation. Press **R** outside the text fields to run all three cleanup actions in one edit. Use **Undo** or **Redo** for typing, cleanup and extraction. The keyboard shortcuts are **Ctrl+Z** and **Ctrl+Shift+Z**, or **Cmd+Z** and **Cmd+Shift+Z** on a Mac. Each page keeps its own undo history until the editor closes.

In **Review PDF text → AI cleanup**, select the current page, a range or all included pages. **Fix split words** runs locally on your server and suggests repairs to words like `co- mienza` and `po- demos`. It works on existing text without repeating OCR. Check the suggestions for unusual compounds. Ordinary hyphens without a space are left alone.

**Start cleanup** includes the same repairs and uses AI to correct OCR errors and broken lines. The model may restore a damaged phrase when the surviving letters and context support a clear reading. It can suggest removing unrecoverable scan debris. Background jobs include short excerpts from immediately adjacent selected pages for context. Removing running headers, footers and page numbers is optional. This option sends the selected text to the AI connection configured for your account, including unsaved edits. Skipped pages are omitted. Choose **Start cleanup** and then **Run in background** to close the editor. Langy saves progress after each page and resumes unfinished jobs after a server restart. Open **Process queue → Review changes** or reopen **Review PDF text** to compare the suggestions. Closing the tab does not stop the job. **Stop cleanup** keeps finished suggestions available for review. Compare each suggestion with the original, edit it or skip it, then apply individual pages or all remaining changes. **Undo** works separately on each page. **Save reviewed text** updates the simplified EPUB and the text used for vocabulary and future narration. The source PDF stays intact. When an unfinished sentence continues on the next scan, the simplified EPUB can flow across both pages. Each source page still has its own entry in the contents.

If OCR leaves a blank line inside a phrase such as “la basura es el concepto”, reopen the simplified EPUB. Langy joins clear continuations after articles in Spanish, Portuguese and English while preserving marked headings. This layout repair uses the saved text. If a gap persists within a scan, open **Review PDF text**, replace the stray blank line with one space and choose **Save reviewed text**. A previously downloaded EPUB needs a fresh download.

Press **Ctrl+F** (**⌘F** on Mac) in the library to search by title, author or series. While reading, the same shortcut searches the open book.

Click or tap a book’s cover or title to open it at your saved position. For PDFs with indexed OCR or revised text, use **Switch to EPUB** or **Switch to PDF** in the top bar. Langy remembers the last format you read for each book on this device. Langy builds a reflowable text EPUB from the included pages, using your saved edits in place of the OCR wherever available. Switching formats keeps your place in the recording. The EPUB highlights aligned spoken words when narration highlighting is enabled. The PDF follows the saved page start times.

On the book cover, choose **⋯ → EPUB tools**. Use the arrows or the menu above the preview to move between included sections. The preview shows one section at a time. **Save selection** applies your settings in Langy and returns to the library. **Analysis & audio → Audio → Choose audiobook text** opens the same editor on **Audio** and returns there when you save.

**Sections** shows how many sections are included in pattern cleanup, narration, translation and analysis. New books start with all sections included. Open the list to search by title and check or uncheck sections. **Shift-click** extends a selection across visible rows. **Select all sections** always applies to the whole book, even during a search. Choose **Done** to return to the tools. Langy uses the table of contents, headings or document titles to name sections. Unnamed sections get a number. Several chapter links in a single EPUB file share one selectable section.

- **Format** applies across the book. **Space after headings** separates titles from the next paragraph. **Remove all hyperlinks** turns links on reading pages into plain text, including footnotes and visible contents pages. All printed words and web addresses remain visible. The reader’s **Sections** menu keeps working. Narration, translation and analysis skip web addresses when this option is on.
- **Patterns** removes matches in every selected section. Choose a number rule or open **Custom patterns** to enter formulas. The preview shows sample matches and the resulting text.
- **Audio** previews the text for narration. Turn on **Chapter markers** for pauses and markers at detected titles such as “Capítulo IV” or “第十二章”. Expand **Headings in this section** to check them. Use **Exclude passages** to select text, then **Exclude selection** to skip it. You can restore each passage. The numeral, Latin character and symbol filters affect narration, translation and analysis. Symbol cleanup keeps basic punctuation.

When a chapter number and title are split incorrectly, open **Format → Set chapter title**. Select the exact words in the source or tap just after the title to use everything from the start of the section. For example, in “1 我是猫 我是猫。” tap after the first 猫. Check that the title reads “1 我是猫”, then choose **Use as title → Save selection**. Langy enables spacing and remembers one title per section. **Restore automatic title** removes that correction. With **Audio → Chapter markers** enabled, the next recording uses the same title. Existing audio stays unchanged.

**Download EPUB** makes a separate copy with the current spacing, link and pattern settings, even before you save. Passages excluded from audio stay in the copy. Langy keeps the original file intact. **Reset** selects all sections and clears the edits in the form.

**Save selection** updates the book’s word count and queues vocabulary analysis for the chosen text. Choose **Generate book audio** once analysis is ready. Narration highlights the spoken words at their original EPUB positions.

In both **EPUB tools → Patterns** and **Review PDF text → Find and delete**, the boxes and the formula list stay in sync.

| Formula | What it deletes |
| --- | --- |
| `(number)` | Parenthesized numbers such as `(12)` |
| `[number]` | Bracketed numbers such as `[12]`, `［12］` and `【12】` |
| `outside(number)` | Ordinary numbers such as `12` and `3.5` outside paired brackets and parentheses |
| `Page number of number` | A matching phrase such as `Page 3 of 42` |
| `[number–number]` | A range such as `[4–6]` |

Use one formula per line, up to 20. Within a formula, `number` matches a run of decimal digits. Other words and punctuation match literally. A line containing only `number` matches digits everywhere. Selecting a number option turns off the separate **Remove all numerals** filter. Review the first few matches and the cleaned preview before saving. In **EPUB tools**, the preview shows one section. Choose **Select all sections** to clean the whole book, then **Save selection** and reopen it. Matches disappear from the selected sections in the reader, search, downloads, vocabulary analysis and future narration. Clear a rule and save to restore its matches. This also works on saved OCR editions without scanning the pages again. Regenerate existing audio to hear changes.

To correct an EPUB’s word timing, open **Audio → Adjust EPUB audio sync** while reading or use **Analysis & audio**. Langy checks for recordings that match the current text. Choose a recording if you have several. If you only have an unsynced upload, select **Sync with book** to align it first.

Press **Play** and tap the word as you hear it. Playback pauses at the tap. The filled word is your selection and the outline follows the existing timing. Use **±0.1 s** for fine adjustments or **±5 s** for larger jumps. **Preview** plays the audio around your chosen time and returns there. Tap **Sync here** to save and adjust the surrounding words. Times are relative to the current section. Tap the selected word’s time to jump to its saved position. **Undo** reverses changes made during this visit to the section. Open **Sync points** to revisit or remove individual corrections or restore automatic timing. Corrections affect the selected recording’s highlighting and page following.

While reading, open **Audio → Adjust PDF audio sync**. You can also find it near the top of the book’s **Analysis & audio** dialog. The editor works with generated or uploaded recordings that have at least two synced PDF pages. Select a page, listen and scrub to its first spoken words, then choose **Set start at playhead**. The quarter-second buttons let you fine-tune the playhead. **Save page timing** applies the adjustments to PDF page turns. **Restore original page starts** recovers the automatic timings.

The demo includes synchronized neural narration for all chapters of the three built-in stories (Spanish and English via Supertonic 3, Mandarin via Piper Huayan with approximate word cues) and saved bilingual sentence translations for the original English and Spanish stories. Visitor-owned EPUBs can use EPUB tools, including bulk EPUB settings; public OCR, external services, and new audio/translation generation remain disabled. Discover displays clearly labeled curated sample recommendations without contacting external catalogues. The demo defaults to disconnected audio preview (`READER_DEMO_AUDIO_PREVIEW=1`). Saved sample playback, highlighting, headphones controls and podcast layout remain usable, while generation is disabled and no Kokoro requests are made. Personal installations are unaffected. An owner explicitly enabling narration on another demo can set `READER_DEMO_AUDIO_PREVIEW=0` and configure that demo's Kokoro connection.

EPUB narration preserves heading and paragraph boundaries without modifying the original reading text or offsets. Standalone chapter counters are spoken as labels (for example `1` becomes `第1章` in Mandarin), titles are separate utterances, and explicit silence separates them from the body. Existing books recover this structural metadata automatically without reuploading. PDF text extraction cannot supply equivalent heading structure reliably.

Mandarin body chunks are limited to about 180 source characters and prefer sentence/clause boundaries and intact compound words. This bounds alignment work instead of recognizing 1,800 characters at once. Whole-book audio remains one downloadable file, and pauses are included in its timestamps and chapter markers. This narration version has a new cache signature: generate or retry book audio to adopt it; previous recordings remain available.

Word timestamps come from local speech recognition matched to the source words. Recognition retries low-coverage chunks as well as empty ones, including short headings that can be mistaken for silence. Complementary matches are merged only when they fit unchanged neighbouring timestamps. Mandarin prompts preserve natural text, matching handles simplified/traditional characters, and denser phrase anchors tolerate recognition errors in long recordings. Recognition confidence is retained for review. When words still cannot be matched, Langy estimates their positions between matched timestamps or the boundaries of the generated audio chunk. Page following stays active, approximate sections are labelled, and estimated words are never shown as synchronized highlights. These estimates cannot guarantee exact page or word timing. Numeric headings are included; decorative sections without letters or numbers are skipped. Joining decoded audio by its sample count prevents encoder padding from accumulating into chapter timing drift. Playback speed can be changed independently of generation speed. Kokoro and voice support determine narration languages. The demo owner configures its Kokoro connection through environment variables. Demo sections remain limited to 20,000 characters for narration.

After a synchronization error, choose **Retry book audio** without **Replace existing recordings**. Langy rebuilds sections whose cached recordings have no usable timestamps while reusing valid sections.

To update an existing demo after applying the feature patch, build and start both services:

```bash
sudo docker compose --env-file .env.demo -p langy-demo \
  -f compose.yaml -f compose.tunnel.yaml up -d --build --no-deps language reader
```

For the personal stack, use `sudo docker compose up -d --build --no-deps language reader`.

## Choose an AI provider and model

Open **Settings → AI connection** on your personal instance. The setting applies to that entire instance.

| Provider | Example | Model selection |
| --- | --- | --- |
| Bundled Ollama | Installed by Compose | Qwen3 4B Instruct by default |
| Existing Ollama server | `http://host.docker.internal:11434` | Find available models or enter a tag |
| OpenAI-compatible API | `http://host.docker.internal:8000/v1` | Find available models or enter a model ID |

If the chatbot server is on a different machine, use an address reachable from the reader container. For a service running on the same Docker host, `host.docker.internal` points to that host. Configure the upstream service to listen on an interface the container can reach. Enter an API key if the server requires one. The key is stored in the server’s data volume and stays out of browser responses.

For a smaller bundled model, set `READER_MODEL=qwen3:1.7b` and run `docker compose up -d --build` again. If you saved a model in the connection screen, select the newly installed tag there too. To use an existing API from the start, run `docker compose up -d --build --no-deps language reader`, then configure it in Settings.

## Z-Library search

On a self-hosted installation, go to **Settings → Book sources → Z-Library** and enter the HTTPS homepage you trust. The address is saved in this browser. Leave it blank to disable the links. Only enter the site origin, without a login link or token.

Use **Search Z-Library** on a recommendation or enter a title or author in **Import book → Upload files or folder**. Searches open the site's `/s/<query>` page in a new tab. Sign in on that site if needed and download a book you have permission to use. Return to Langy and choose the downloaded EPUB or PDF. Langy does not store your Z-Library credentials or download from a signed-in session.

## Anna’s Archive imports

On your self-hosted installation, open **Settings → Book sources**. Choose one of the listed official mirrors, enter your own membership key, and save. The instance-wide key is stored in a private file in the data volume, is not returned by settings or job responses, and is not placed in browser storage. Saving does not consume a download; membership eligibility and allowance are checked when you import.

**Automatic** download mode offers a **free slow download** when the fast API reports an exhausted allowance. This fallback is enabled initially and can be disabled in Book sources; **Fast download only** retains the quota error. Choose **Free slow download** to use that path directly without a membership key. A wrong or expired membership key still reports its authentication error.

Slow downloads open the edition's public book page, where you choose a slow partner server and complete any wait and browser verification. Langy keeps the requested edition, category, language and cover. Afterward, either paste the final file link to download on the server or upload the downloaded EPUB/PDF into the pending import. Both paths verify the same MD5 and 120 MiB cap before importing. The library's **Continue slow download** button reopens a pending import after closing the dialog. Browser challenges, waiting pages and HTML error pages are not imported as books. No membership key is sent to a slow partner, and final signed file URLs are not returned in job responses. Pending imports are stored in the data volume and can be continued after restarting. Anna’s Archive documents its [slow-download browser verification and waitlists](https://annas-archive.gl/faq#slow), so this path may require a browser step rather than an unattended server download.

In **Import book**, select **Anna’s Archive**, paste the edition's book link or MD5, and choose a category. EPUB metadata is used when available; title, author and language can also be entered. Downloads run in the background with progress, are capped at **120 MiB**, verified against the requested MD5, and pass the same EPUB/PDF validation as manual uploads. Unsupported formats are rejected. Queued jobs survive restarts; interrupted transfers restart from the beginning and completed imports are not added twice. Only one Anna’s Archive file downloads at a time. Membership fees and download quotas belong to Anna’s Archive; Langy does not provide a shared key or integrated catalogue search. See the [official API FAQ](https://annas-archive.gl/faq#api).

In Anna’s Archive import, enable **Download multiple books** for up to **50 rows**, each with its own edition link/MD5, title and author. Primary/additional languages, category, cover and download method are shared by the batch. Enable **All books use the author entered below** to override every row with one author. Blank per-book metadata falls back to the downloaded file. Rows are validated before queuing, duplicate editions within a batch are rejected, and downloads run sequentially. The library’s **Book downloads** list shows each result, slow-download continuation and retry/cancel actions.

Successful entries show **Imported** for five seconds, then leave Book downloads automatically. Their saved completion times keep them dismissed after refreshing or restarting; the books remain in your library. Waiting downloads and errors remain available for action. The condensed Process queue button rests at 50% opacity and returns to full opacity when expanded by hover or keyboard focus.

**Retry unavailable downloads every 6 hours** is enabled initially in Book sources. Connection failures, temporarily unavailable servers and fast-only quota errors receive a saved next-attempt time. The server checks due jobs in the background, requests a fresh member URL for each retry and preserves the queue across restarts. Authentication errors, invalid files and size-limit failures require fixing their cause. Slow downloads still respect browser verification; a final signed link is never saved for reuse six hours later. Turn retries off in Book sources or cancel a waiting job to stop its automatic attempts.

The public demo shows where to configure a personal installation and does not accept membership keys or external book downloads. Include `archive-settings.json` in private data-volume backups, keep it out of Git, and use **Remove saved membership key** to disconnect.

## Publish the demo at langy.srtw.win

On the server, start a separate Compose project. The demo has its own volume and uses the bundled model with zero AI API fees. It includes three original sample EPUBs: **El café de la esquina** in Spanish, **蓝色的伞** in Mandarin, and **The Note in the Book** in English, with matching language folders. The English and Mandarin samples are added automatically to existing demo volumes after upgrading; personal installations do not receive these extra demo stories. Visitors can read the shared samples and keep their own progress without changing the public stories or folders. Samples do not count toward the four private upload slots.

Visitors can import up to four EPUB or PDF books, up to **20 MiB each**. Uploads and personal categories are private to the visitor’s browser session and expire after 24 hours.

```bash
cp .env.demo.example .env.demo
docker compose --env-file .env.demo -p langy-demo up -d --build
curl -fsS http://127.0.0.1:8089/healthz
```

In [Cloudflare Tunnels](https://one.dash.cloudflare.com/), add a [published application route](https://developers.cloudflare.com/tunnel/get-started/) for `langy.srtw.win`. If the existing tunnel runs on the same host as the demo, set its HTTP service URL to `http://127.0.0.1:8089`.

For a Docker connector, use a **separate Cloudflare tunnel** for the demo. Point its published hostname to `http://reader:8080` inside the demo project network. If both projects use the same token, Cloudflare can route your private hostname to either reader. Reserve `.secrets/tunnel-token` for the personal project.

In [Cloudflare Tunnels](https://dash.cloudflare.com/), select the demo tunnel and confirm its published hostname. Copy the tunnel ID or the first eight characters. With the demo reader running, run the following command from the repository directory, substituting the demo ID. Paste the tunnel token only at the hidden prompt.

```bash
sudo python3 scripts/setup-demo-tunnel.py DEMO_TUNNEL_ID
```

This checks the token against the supplied ID, sets `CLOUDFLARE_TOKEN_FILE=./.secrets/demo-tunnel-token` in `.env.demo` and recreates only the demo connector. It also works for existing installations that used the shared default. Afterward, check `/api/account` on each hostname without signing in. The demo should return `"demo":true` and your personal reader should return `"demo":false`. A successful `/healthz` response alone cannot distinguish the two.

### Update the tunnel-only public demo

After the dedicated connector is running, use this command for the first upgrade and subsequent updates. It expects the existing `langy-demo_library` volume, a separate demo model and Docker Engine 28 or newer. Supply the demo tunnel ID or its first eight digits. Keep the token in the dedicated secret file.

```bash
git pull --ff-only origin main &&
sudo python3 scripts/update-demo.py DEMO_TUNNEL_ID
```

For reader-only changes, add `--reader-only` to reuse the installed demo language image. If both isolated images are already installed and the switch stopped, fix the reported problem and use `--resume` to finish with the existing images. This only resumes that deployment. Pulling newer source still requires a reader build for the changes to take effect.

The updater checks available space for the non-root database user before switching containers. It budgets 2 GiB of free space for runtime plus 4 GiB for a reader build and 10 GiB for a fresh language build. Actual build sizes can vary. It never prunes Docker or deletes library files.

The updater builds from the committed source and reuses the demo's local model. It checks the demo volume and connector before switching services. It runs the reader and language services on internal bridges. Only the connector joins the outbound network. It publishes no ports, including the former loopback port 8089. Check the demo at `https://langy.srtw.win/healthz`. Use the updater for future upgrades to keep the isolated network configuration.

Visitors can use the bundled books, limited uploads, generated covers, reading profiles and local language tools. The demo runs one AI generation at a time. A visitor gets up to three AI requests per minute, with eight total across visitors. The same limits apply to actual model calls in a rolling minute, including retries and multi-part summaries. Narration is a preview. External searches, cover URLs, online font catalogues, and personal integrations stay off.

Once the tunnel is healthy, open [langy.srtw.win](https://langy.srtw.win), open the sample book and press **S**. The first answer can take longer while the model loads.

## Troubleshooting

```bash
docker compose ps
docker compose logs --tail=80 reader ollama
```

If the library loads while AI is starting, you can browse and read immediately. Check the AI status button in the library and verify the selected model is installed. A second Compose project serving the demo uses its own model process and memory. Stop an unused instance or budget RAM for both if you run them on the same machine.

## Thesaurus sources

The Docker build indexes [Princeton WordNet 3.0](https://wordnet.princeton.edu/), the human-built dictionaries in [Open Multilingual Wordnet 1.4](https://omwn.org/omw1.html), and selected senses and forms from the [Spanish Wiktionary contributors](https://es.wiktionary.org/) via [Kaikki’s Wiktextract export](https://kaikki.org/eswiktionary/rawdata.html). The Wiktionary index, including abbreviated glosses, is distributed separately under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

In **Settings → Language help → Dictionaries and pinyin**, administrators can click **Download all missing** to install all missing resources in sequence, or download or refresh Wiktionary, CC-CEDICT/Unihan and the multilingual WordNet thesaurus individually. The server builds a replacement index in persistent reader storage and switches after validating it; all readers share the installation, and the old data remains usable during downloading. Allow 2 GB of free disk space for indexing and access to the published dictionary sources. The public demo uses its bundled dictionaries; public visitors cannot start global downloads.

Source licenses and citations are retained under `server/thesaurus-data/licenses/`. The reading notes carry their sources in `server/reading-lexicon.js`. For a build outside Docker, run `npm run build:thesaurus` to download and index the same dictionaries.

In **Import book**, optionally enable **Automatically generate an audiobook if none exists** and choose a delay of 1–10,080 minutes (10 initially). The choice applies to that import or each book in an Anna’s Archive batch. The timer starts after the book reaches the library and survives server restarts. The process queue shows whether the book is waiting for analysis, Kokoro configuration or an available slot. If analysis failed or was cancelled, choose **Analyze again** on the scheduled audiobook. The original request proceeds after analysis succeeds. An existing uploaded recording or generation attempt prevents a duplicate; failed jobs require a manual retry. Cancel a waiting schedule in the book’s Audio tools. Finished recordings can then export automatically to the explicitly mapped Audiobookshelf category.

Saved API keys in Settings have **Remove saved API key** buttons. Each button asks for confirmation before removing only that service’s stored key; other settings are retained. The Anna’s Archive membership key uses the same confirmation flow.

### Reader workflow updates

Open **Process queue → Recently finished** for successful background tasks from the last 30 minutes, newest first. Server completions survive a refresh or restart, even when the queue was closed. Only administrators see other people’s tasks. Offline downloads appear on the device that saved them. Auto-dismiss affects the queue cards only.

The **Process queue** at the bottom left brings server downloads, analysis, reading estimates, OCR, narration, alignment repair and Audiobookshelf transfers together with device book-pack downloads. Open a job’s Details to continue in its book tools; Anna’s Archive jobs retain their retry and slow-download controls. Slow browser requests appear while they run. In the queue, choose **Auto-dismiss completed tasks after (minutes)**. The default **0** clears completed/cancelled tasks immediately; a positive delay keeps them visible for that many minutes after completion. The preference syncs with the reader’s account. Errors and audio replacement approvals stay available until acted on. Downloaded books remain in the library. You can browse and read while work continues. Device downloads still need Langy open; server jobs run independently.

Anna’s Archive download entries use a supplied title, structured metadata when the existing key has permission, the public edition heading, or a readable download filename. Metadata requests never call the fast-download endpoint or consume download allowance. The optional key is sent only to the selected AA mirror's metadata endpoint, with redirects disabled; it is not sent to public-page or file hosts for title lookup. AA can block public pages with DDoS-Guard, and ordinary download membership does not necessarily grant metadata API access. Failed lookups retry with backoff, preserve their retry time across restarts, and report a safe reason without exposing keys or signed URLs. **Retry title lookup** retries metadata independently of the download. **Set title** names an existing queued import without cancelling it, using another fast-download allowance or changing its queue position. Discovered and manually supplied names survive restarts. The slow-download notice and continuation action remain with the corresponding book, without a duplicate notice above **Book downloads**.

Server background workers share one slot across all users: downloads, text extraction, vocabulary analysis, reading estimates, OCR, narration, audiobook synchronization, alignment repair, book discovery and Audiobookshelf transfers run one task at a time. Priority changes switch work at the next safe stopping point. The queue shows **Switching after the current step** while the active job reaches that point, then **Paused for higher-priority work** while it waits to continue. Reading, playback, settings and interactive word/page explanations remain available.

Analysis and narration pause between passages and retain completed work during the live session. Partial web and Anna’s Archive downloads restart when their turn returns; temporary downloads are discarded before another transfer starts. iVoox yields between episodes, and discovery yields between stages. Remote OCR requests, Audiobookshelf uploads and final file publication finish their current atomic operation before switching.

Library books show **Audio synced** when a complete generated or imported recording has finished alignment against the current book text. The label also appears in the quiet library and covers-only views. Uploaded files that still need synchronization do not receive the label. Existing saved alignments are recognized after upgrading or restarting, and the label clears when no compatible synced recording remains. Some word positions may still be estimated; the label indicates the recording is ready for synchronized reading. The desktop Process queue launcher rests as a square icon with its status badge and expands on hover or keyboard focus.

Ready Anna’s Archive downloads start ahead of other server tasks by default, marked **Anna’s Archive priority**. Manual priority controls override that default, including existing overrides saved before an update or restart. Downloads waiting for their retry time or user action do not block work that is ready to run.

Drag a task card with the mouse or use its grip on a touchscreen. Drop it on a neighboring task to swap places, or use the line above or below a farther task to choose the new position. Use **Raise priority** to move a task ahead of the running task while preserving work already ranked above it, **Top priority** to move ahead of all other tasks, or **Lowest priority** to move behind them. These controls also work on scheduled audiobooks. Their order determines which eligible books get the next generation slots and carries over to narration. Priority changes preserve import delays, analysis requirements, approvals and quotas. With no active task, Raise priority moves to the top. Queue positions include the running task, so the requested order remains visible while a switch is pending. Manual queue order survives server restarts, and required text extraction runs before a promoted task that needs it. Prerequisites inherit that priority unless explicitly set to **Lowest priority**, which also delays the tasks that depend on them. A task waiting for a connection, retry time or approval still needs that condition resolved. Shared-book recipients cannot reorder the owner’s work.

Android book-pack downloads have their own single-device queue with the same three priority controls. Switching safely stops the current transfer and returns it to the queue; it restarts when its turn returns. A completed offline pack remains available until a complete replacement is saved. Device queue order survives closing the app, and device transfers can run while the server processes a book.

Pinch EPUB text with a desktop trackpad to change the desktop font size; phone/tablet size remains separate. Plain arrow keys turn pages; **Ctrl+Left / Ctrl+Right** jump between sections. Select a phrase and choose the explain icon or press **E** for its meaning in context, in your translation language. Long explanations scroll inside the popup. **Search the web** appears in the explanation and queries the configured search service using up to 220 characters of the selection. The model uses the surrounding passage and relevant search excerpts, with links to the cited sources. If the search fails or finds no helpful sources, the first explanation remains visible. On an existing Compose installation, start the bundled provider with `sudo docker compose up -d --build --no-deps search`. If you use a different SearXNG instance, check `READER_SEARCH_URL` and enable JSON in its search formats. Explanations from the passage alone follow your **Save and reuse AI answers** preference.

Mandarin pinyin passages are saved with each book in the persistent data directory and reused across sessions and devices. Exact surrounding text and pronunciation-data revisions identify reusable results. The cache fills as you read; changed text or updated pronunciation data gets fresh readings. Offline packs also save locally generated pinyin on the device. Pinyin is dictionary based and uses no LLM tokens.

Choose **View** in the library for automatic sizing, three through eight columns, or a list. Press `[` for smaller covers or `]` for larger ones. Sizes wrap at the first and last columns. The shortcuts pause while typing or using a dialog. **Covers only** hides text beneath covers; the normal view shows an EPUB/PDF label beneath each cover. These choices sync per account. Mandarin help opens with the word, pinyin and first meaning. Use **↑** or **↓** to reveal details and cycle through meanings. On touch devices, tap the definition popup’s text to cycle available dictionary meanings or Mandarin word/character cards.

Open **Switch user** in the account menu or **Settings → Account** to add a sign-in or choose a different reader. **Log out** ends just the active session. Use **Log out all accounts on this device** before handing the device to someone else. These actions require a server connection.


## Free book sources and web imports

Choose **Import book → Web link / free book catalogues**. Paste a direct public HTTPS EPUB or PDF download link, or search Project Gutenberg by title/author and select **Use this EPUB**. Review the folder, language and optional delayed audiobook generation before importing. Catalogue metadata comes from [Gutendex](https://github.com/garethbjohnson/gutendex); acquisitions come from Gutenberg and are filtered to works listed as public domain in the US. The prompt also links to [Standard Ebooks](https://standardebooks.org/ebooks) and [OAPEN](https://library.oapen.org/) for choosing downloads. Website pages, login-protected/DRM downloads, private-network URLs and oversized files are rejected. You can always download a file yourself and use **Upload file**.

Web downloads persist in Processes through server restarts, belong to the requesting account, and use the same folder assignment and storage limits as file uploads. Cancel pending downloads with their **×**; retry a failed download from Processes. A completed file’s final save cannot be cancelled. The queue does not bulk scrape catalogues.

## Automatic cover search

**Import book** and **Book details** have **Find covers automatically**, which searches the entered title and author. The default **Automatic · no key required** combines [Open Library](https://openlibrary.org/dev/docs/api/search) and Google Books, and keeps available results if one source fails. Each result links to its source edition. You can choose either provider directly. Choose **Use this cover**, then save the book; Open Library and Google covers work with Langy’s cover cache and offline packs. Existing covers are preserved until a replacement succeeds.

A [Google Books API key](https://developers.google.com/books/docs/v1/using#APIKey) in **Settings → Book sources → Cover search** is optional. If supplied, Langy uses it for Google searches. Restrict it to the Books API and the server’s public outbound IP; website-referrer restrictions do not match these server requests. Anonymous Google requests can be quota-limited. Repeated identical searches are cached per account for ten minutes and do not consume another search slot. Ten new searches per account per minute remain allowed, with provider cooldowns after quota responses. Cover searches and library recommendations share Open Library’s conservative request pacing. No shared project key or paid cover service is bundled.

The optional Amazon search uses the current [Creators API](https://affiliate-program.amazon.com/creatorsapi/docs/en-us/onboarding/register-for-creators-api), not the retired PA-API. It requires an approved Associates account, client ID/secret, credential version, marketplace and Partner Tag. Credentials stay on the server in a private file; OAuth tokens are reused until expiry. Amazon results are temporary previews linked to their source edition, rather than permanently saved/offline API images. Use Open Library, Google Books or an independently supplied image URL for stored covers. Search previews are account-scoped and expire after ten minutes. Provider failures do not change the book’s cover.

## Downloading free fonts

In **Settings → Appearance → Imported fonts → Download a free font**, search Google Fonts via [Fontsource](https://fontsource.org/), choose a family, language subset, weight and style, and download it. Save settings to apply it. A subset contains only its listed characters; missing scripts use Langy’s built-in fallback. Segmented CJK variants may require importing a complete TTF/OTF from the official source instead. Alternatively, paste a direct font-file link from Google Fonts’ `fonts.gstatic.com`, Fontsource’s jsDelivr packages, or the official `google/fonts` / `notofonts/noto-cjk` repositories. Every redirect must stay on an allowed source. ZIPs are not accepted. Format checks, account privacy, storage limits and offline font caching are the same as uploaded fonts; source information is retained with the font.

## Cancelling processes

Active Processes cards and device downloads have a small **×**. Cancellation stops queued work and aborts running network requests when supported. The source book and existing saved audio remain. Cancelled OCR cannot replace the original PDF, and a cancelled analysis/alignment cannot publish a late response over current data. Recipients cannot cancel an owner’s shared-book work. An interrupted ABS upload is held for review because ABS may already have received files; it is not automatically uploaded again. An approved local-audio replacement keeps its existing confirmation step.

## Web and Android controls

Shared reading, audio, pinyin, book tools, imports, folder mappings, account settings and process controls use the same application in web browsers and Android. Every book has a Book options menu on desktop as well as mobile, including the covers-only layout. Offline book packs, their download queue and the option to remove downloaded packs when switching users are available only after the Android app’s native connection is established. A mobile browser or installed web shortcut is still the web version. Standard book and MP3 file downloads remain available in browsers. Existing cached books are preserved when controls change.

Process queue consolidates superseded failures for the same book and operation. Dismissed failures stay dismissed on that browser after reloading; a new failure or retry remains visible. Active tasks and replacement approvals are retained. Completed task timing continues to follow the selected auto-dismiss preference.
