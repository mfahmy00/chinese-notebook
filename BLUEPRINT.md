# Chinese notebook: blueprint

A translator forgets each search. This app keeps every one, sorts it, and uses it to teach you the next word.

## What a saved word holds

| Part | Example | Where it comes from |
|---|---|---|
| English | bank | Dictionary (CC-CEDICT, 124,000 entries) |
| Traditional / Simplified | 銀行 / 银行 | Dictionary |
| Pinyin | yín háng | Dictionary |
| Bopomofo | ㄧㄣˊ ㄏㄤˊ | Computed from the pinyin |
| Taiwan pronunciation, if different | 垃圾: lā jī / lè sè | Dictionary |
| Measure words | 家, 個 | Dictionary |
| Linguistic use | noun | China's official word list, then the definition, then AI |
| Level | 2 of 7 | Taiwan's official word list (TBCL), which the TOCFL exam follows |
| Topic | work & money | AI, and you can change it |
| Audio | (played aloud) | The site's voice, or your device's |
| Search history | "bank", 3 Jan; "yinhang", 9 Jan | You |

**The main rule: the dictionary supplies facts, AI only sorts and explains.** AI can invent words and get tones wrong. So characters and pinyin never come from an AI reply, and every reply is checked before it is used.

## Phrases and grammar

- **Dictionary first, then Google, then AI.** The first two are free. AI is asked only when someone taps "Go deeper with AI".
- **Every AI answer can be sent back.** The person says what's wrong or asks a question, and the AI answers it and tries again. It is told not to change correct Chinese just to please. Feedback can be remembered, and is then followed in every later answer until it is forgotten in settings.
- **AI translates by meaning, never word for word.** The AI is told to write what native speakers really say, and to replace anything that only mirrors the English. "Word for word" is shown separately, so you can see how the Chinese is built.
- **The dictionary still has the last word on pinyin.** Each word of a phrase is looked up. A reading it doesn't confirm is left blank instead of guessed.
- **Grammar lessons.** Each phrase lists up to three grammar points. Tapping one opens a lesson: the pattern, an explanation starting from your phrase, how English differs, examples and common mistakes. It is written once and kept. Translations and example sentences are kept on the device too, up to 500, so asking again is free.
- **Chinese you look up is saved by itself** when you press Enter or paste it. English isn't, because one English word can have several answers.
- **AI chooses topics first; you have the last word.** It never changes a topic you chose.

The app once found a picture for each word. That was taken out in December 2026, because the free photo libraries refuse too many requests to be relied on. Photos stored in accounts before then are no longer shown. They are removed when their account is deleted.

## How AI is connected

The app talks to Claude directly with your own key, with no server in between. The key stays on the device, or encrypted in the person's account, and is left out of backups, and the page may contact only the AI service. All of it is in `app/ai.ts`.

## Free translation for visitors

People without an AI key get Google's translation, with nothing to set up.

- `server/translate.ts` runs on Cloudflare and holds the site owner's Google key, saved there as the secret `GOOGLE_TRANSLATE_KEY`. Visitors never see it. Without the secret, the option simply doesn't appear.
- **Google's free amount is 500,000 characters a month, shared by everyone.** The site counts what it sends and stops at 15,000 a day, so it can't go over, whatever Google's own limits say. It also allows 200 characters a phrase and about 40 phrases an hour per visitor.
- Google sends only Chinese text. The app divides it into words and works out the pinyin itself, on the device. It got 24 of 25 test sentences right. Its known weak spot is 得 meaning "must".
- Free translations have no alternatives, topics or grammar lessons, and are credited to Google as it requires.
- Before promoting the app widely, replace the credit's text with one of [Google's official badges](https://docs.cloud.google.com/translate/attribution).

## Sound

- **The site's own voice comes first** (`server/speak.ts`), because many computers have no Chinese voice, or one that fails without a word. It is Google's, in a Taiwan and a mainland accent, using the same key as the translator. The key must also be allowed to use the Cloud Text-to-Speech API. Until it is, the app uses the device's voice.
- **Google's free amount is 4,000,000 characters a month for WaveNet voices.** The site stops at 100,000 a day, so it can't go over. Other kinds of voice are free for less, so the voice is always named.
- The last 500 sounds heard are kept on the device. They play at once and offline, and are erased on signing out.
- **The device's voice is the backup** (`app/voice.ts`). It tries each Mandarin voice until one starts, uses the other accent when the right one is missing, and says so when none works. It never uses a Cantonese voice.

## Accounts

Optional. Without one, the app works as before and keeps words on the device.

- **Nobody but the person can read their data, not even the site's owner.** Words and the AI key are locked on their device before they are sent. The server keeps a name, dates, sizes and scrambled text. The limit of that promise: whoever runs the site also supplies the app, so people still have to trust them to publish an honest one.
- **How it is locked** (`src/vault.ts`): a random secret encrypts the data (AES-256-GCM). The secret is stored wrapped by a key made from the password (PBKDF2, 600,000 rounds) and again by one made from the recovery code. The password itself is never sent.
- **A forgotten password can't be reset by anyone.** The recovery code, shown once, is the only other way in.
- **Each person has their own AI key**, or none. People without one use the free translation.
- **Syncing** (`app/account.ts`): changes are sent after two seconds, and fetched when the app is opened or returned to. Two devices are merged, never overwritten: later choices win, and removed words stay removed.
- **Accounts are never removed automatically.** The site notes when each was last used, and its owner can remove one by hand (see the README).
- **Signing out clears the device.** It warns first if something hasn't been saved.
- **Guessing** is stopped after 10 tries in 15 minutes from one address.
- **To set up:** nothing. Cloudflare makes the database, named `DB` in `wrangler.jsonc`, on the first deployment, and the tables make themselves. Add a secret named `INVITE_CODE` to let in only people who know it.

## What happens when you search

1. You type English, characters, pinyin or bopomofo. The app works out which.
2. The dictionary returns the best matches, most common words first.
   If a whole phrase has no entry, it offers the parts that do: "I want to go home" → want to, go, home.
3. You pick the one you meant, and it is saved with the date and what you typed. If you already have it, the search is added to its history.
4. AI gives it a topic, which you can change.
5. The app shows words you already know that share a character: 電話 → 電腦.
6. The word joins your reviews.

## The opening page, Today and Flashcards

The app opens with only a search box, in the middle of the screen. The menu leads to the rest.

**Today** has the word of the day, today's review of your own words, and your recent words.

- The word of the day is worked out from the date, so it needs no connection and is the same on every device. It comes from level 1, or another level you choose. None repeats until every suitable word of that level has had a turn.

**Flashcards** is a section of its own, with nothing around the cards: no search or word lists from elsewhere. It has two sides, and opens on the one used last.

- **My notebook**: the saved words, the saved sentences, or both together. Studying them is the same review as on the Today page, so an answer in one place counts in the other.
- **Levels**: a deck for each level of Taiwan's list, about 14,000 words, most common first.

Each deck has a page with a way to study and its whole list to look through (`app/browse.ts`). A word in the list opens its card, and a swipe, the arrow keys or the buttons lead to the next one.

- **Nothing is downloaded for a level.** The whole dictionary, with levels and example sentences, is on the device since the first visit. Only the voice needs a connection the first time a word is heard.
- **Looking changes nothing.** Seeing a word isn't remembering it, so it doesn't affect the schedule, and it isn't synced. Only the place where someone stopped is kept, on that device.
- **"Learn this word"** puts a new word at the front of the next round, on every device. It still counts as one of the day's new words.
- Long lists are drawn 60 words at a time as they are scrolled.
- Turned over, a card shows the full definition, example sentences, and a button that adds the word to your notebook. Tapping a sentence takes it apart word by word, and each word can be added too.
- Each round of a level has the words picked by hand, those due for review, then new ones. They return on the same schedule as reviews of your own words (below).
- **They don't fill your notebook.** It holds only what you looked up or chose to add. A word in both counts as one: an answer in either place counts in the other. Progress is saved, backed up and synced with everything else.

## Characters

Tapping a character on any word card opens its page: its readings, how it is written, what it is made of, words with it, and other characters that share a part. The third side of Flashcards lists the most useful parts, first those that hint at a meaning, then those that give a sound.

- **Writing** (`app/strokes.ts`): the character is played stroke by stroke, shown as a row of small squares as in a school book, and can be traced with a finger or written from memory. This uses [Hanzi Writer](https://github.com/chanind/hanzi-writer) (MIT license).
- **Strokes** come from two free collections: [AnimCJK](https://github.com/parsimonhi/animCJK) in Taiwan's order for 1,804 of the 3,542 characters in the levels, including all of levels 1 and 2, and [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) for all but 10 of the others. Where both have a character, 83% are written alike, and the rest differ in a stroke or two. The page says which one it shows.
- **Each character's strokes are a small file of their own**, fetched when it is first opened and then kept on the device. Everything else about characters is stored with the app and works offline.
- **Parts** (`src/characters.ts`): the part for the meaning is blue, the one for the sound red. How close the sound still is gets worked out from the readings, not taken from the collection, which has mistakes: it says 辶 gives 這 its sound. Such claims are left out.
- "How to remember it" is a memory aid. It isn't always the true history of a character.
- `scripts/make-characters.ts` makes `data/characters.tsv` and `data/strokes.txt.gz` from the two collections. The build unpacks the strokes.

## The notebook page

Every saved word in one place. Choose a topic, a linguistic use, or both: "food & drink" + "verb" gives 吃 and 喝. Each category shows how many words it holds, and "not sorted yet" gathers the ones still to organise. Sort by recent, most looked up or pinyin, and quiz yourself on exactly the words showing.

## How reviews work

- **The timing is Anki's.** Flashcards and quizzes both use FSRS, the scheduler Anki uses now, through its open-source library `ts-fsrs` (MIT license), with Anki's standard settings. For each word it estimates how hard it is for you and how long you'll remember it, and brings it back when the chance of remembering drops to 90%.
- **Four answers:** Again (forgot), Hard (remembered with effort), Good, Easy. Each shows when the word would come back.
- A new word comes back within the same round after 1 and 10 minutes before its first real gap of a day or more. A forgotten word does so after 10 minutes. When nothing else is left there is no waiting.
- Longer gaps vary by a few days, so words learned together don't all return together. A word's gap is the same on every device.
- Progress from before was carried over with the formula Anki uses for its own older cards. Each word stayed due when it was.
- A typed answer suggests one of the four, and you can choose another.
- **Looking a saved word up again counts as a sign you forgot it**, so it goes back into the quiz. The words you look up most are asked first.
- Questions take turns, unless another kind is chosen. Reading: see the characters, recall the sound and meaning. Writing: see the English, type the Chinese in characters, pinyin or bopomofo.
- A right sound with a wrong tone is pointed out, and Hard is suggested. If you type no tones it counts as right, with a reminder.
- Rounds of ten, or another size (see Study options). Each topic can also be quizzed on its own. Extra practice on the same day hardly changes a gap.

## World Search

What everyone looks up most, this week and all time, with or without an account. Anything on it can be added to the notebook at once, or looked through card by card. The Today page shows the first five words.

- **Nobody can tell who looked something up** (`server/popular.ts`). Only counts are kept. To count each visitor once a day, a scrambled mark is kept that can't be undone once that day's random ingredient is thrown away.
- **A word** is sent as its place in the dictionary, and shows after two look-ups. Each app shows only words its own dictionary has, and leaves out vulgar ones.
- **A sentence** is sent as a fingerprint, without its text. Once three people have looked up the same one, the app of the third is asked for the text. Sentences with digits, Latin letters or more than 40 characters never count.
- People are told before their first look-up is counted, and can leave theirs out from that notice or on the page. The choice follows them to their other devices.
- Only look-ups count: choosing a result, or keeping a translation. Adding a word from a card or from this page doesn't.

## Check my Chinese

Someone writes up to 200 characters of Chinese, and may add what they meant in English. AI rates it, corrects it, lists the mistakes and offers other ways to say it. It needs the person's own AI key. It is on the Today page, and is offered under a Chinese sentence in the search box.

- **Rating:** 1 to 10, and 1 to 5 for grammar, word choice and how natural it sounds, each with a fixed meaning in the prompt (`reviewPrompt`). Simple but correct Chinese is a 10. Simplified characters, punctuation and words used only in Taiwan or only in mainland China aren't mistakes.
- **Each mistake is something to learn.** A wrong word offers the right one from the dictionary. A grammar mistake offers a lesson: it saves the corrected sentence with that grammar point, and opens the lesson, which is written once and kept in the notebook.
- **The answer is checked** (`checkReview`): mistakes must quote what was really written, words to learn must be in the dictionary, and corrected sentences get their pinyin from the dictionary like everything else. Something with mistakes never gets a 10.
- Checking the same text again is free, and what was written is never counted in World Search.

## Study options

One page (`app/options.ts`), reached from Flashcards and Today. The choices follow the person to their other devices.

| Option | Usual | Notes |
|---|---|---|
| New words a day | 10 | Across all levels. Flashcards and the notebook's quizzes each get this many. |
| Reviews a day | 200 | Words still being learned are never held back. |
| What a flashcard starts with | Chinese | Or English, sound only, or Chinese and English in turn. |
| What a quiz starts with | In turn | English means typing the Chinese. |
| Words in a round | 10 | Up to everything for today. |
| Pronunciation | Both | Or pinyin or bopomofo alone. |
| Sound | On request | Or by itself when the answer shows, in the chosen accent. |
| How much to remember | 90% | FSRS's target. 95% makes gaps less than half as long. |

- **What was done today is worked out from the words themselves**, not kept as a count, so it is right on every device. Someone who reaches a limit can go past it for that day.
- **A word has one schedule**, whichever side it is asked from.
- **Undo** takes answers back one by one within a round, with a link or the Z key. The notebook remembers which answers were taken back for two months, because another device may already have one and would otherwise bring it back.

## Study reminders

Daily notifications, turned on under Study options for each device, at up to six times the person picks.

- `server/remind.ts` runs every five minutes on Cloudflare and wakes the devices whose time has come, through the push service of their browser (Apple, Google, Mozilla or Microsoft). No account is needed, and no setup: the site makes its own signing keys the first time and keeps them in its database.
- **The message it sends is empty.** The app leaves a note on the device with how many words come due when, and the reminder counts from that. The server knows only the device's address, its times and time zone, and when it last heard that something was studied.
- They stay quiet for the rest of a day once something was studied on that device, or on another one once this device has synced. People can ask to be reminded anyway.
- On an iPhone it works only in the Home Screen app (iOS 16.4 or later), which the page explains.
- Signing out turns it off. A device that no longer answers is forgotten.
- Up to 40 reminders go out in each run, because of the free plan's limits. The rest follow five minutes later.

## On the iPhone Home Screen

The site can be added to the Home Screen, where it has its own icon, opens full screen and works without a connection after the first visit. It has to be served over https, which web hosts do by default.

- The Home Screen app keeps its own notebook, separate from Safari's. A backup moves words between them.
- Downloads are unreliable inside Home Screen apps, so on an iPhone "Save a backup" opens the share sheet, and "Save to Files" keeps it.
- After the site is updated, the first opening fetches the new version and the next one shows it.
- Offline, a rare character not seen before may appear in the phone's own Chinese font.

## Functions and their tests

Built. `npm test` checks the functions. `npm run test:screen` uses the finished app in a real browser: saving, sorting, undo, backup, sound, small phones, quizzes over several days, offline use, updates, iPhone backups, accounts on several devices, and what happens when something fails.

| Function | What it does | File | What the tests prove |
|---|---|---|---|
| `detectInput` | Tells English, characters, pinyin and bopomofo apart | `src/dictionary.ts` | Each kind is recognised |
| `lookup` | Finds and ranks words | `src/dictionary.ts` | 19 everyday English words give the everyday Chinese word first; one word is found six different ways |
| `breakDown` | Splits a phrase into words you can look up | `src/dictionary.ts` | Chinese and English sentences split sensibly |
| `toToneMarks`, `toBopomofo` | Convert pinyin | `src/sounds.ts` | Bopomofo agrees with a separate list of about 11,000 words |
| `record`, `history` | Save every search | `src/notebook.ts` | No duplicates, nothing lost, newest first |
| `categorize` | Set a topic or linguistic use | `src/notebook.ts` | Your own choices are never overwritten by another search |
| `browse` | Show words by category, in a chosen order | `src/notebook.ts` | Categories combine, and the counts are right |
| `related` | Connects a word to ones you know | `src/notebook.ts` | 電話 finds 電腦 but not 火車 |
| `save`, `load` | Keep the notebook between visits | `src/notebook.ts` | Everything survives a save and reopen |
| `merge` | Restores a backup | `src/notebook.ts` | Nothing lost, repeated or overwritten |
| `schedule` | Decides when a word comes back | `src/review.ts` | 480 answers agree with the official Python version of FSRS; cramming can't stretch a gap; older progress carries over |
| `decks`, `wordOfTheDay` | List each level's words, and choose one for the day | `src/dictionary.ts` | No word comes twice |
| `pickCards`, `lineUp` | Choose flashcards and their order | `src/review.ts` | Due cards come before new ones; words being learned return when their minutes are up |
| `pickForQuiz`, `questionFor` | Choose the words and the kind of question | `src/review.ts` | Due and most looked-up words come first |
| `Characters`, `soundLink` | What characters are made of, and how close a part's sound is | `src/characters.ts` | Known characters come apart rightly; strokes fit their description; known mistakes are left out |
| `checkAnswer` | Marks a typed answer | `src/review.ts` | Every way of typing is accepted; tones, ü and Taiwan readings are handled |
| `speechFor`, `pickVoices` | Prepare audio, Taiwan or mainland | `src/pronounce.ts` | Right script per accent; warns when a character has several readings; never a Cantonese voice |

## The four prompts

All in `src/prompts.ts`, each beside the check on its reply.

| Prompt | Used when | Dropped if |
|---|---|---|
| **Sort words** | A saved word has no topic | The topic isn't on our list, or the word wasn't asked about |
| **Translate** | You ask how to say something | The words don't add up to the sentence |
| **Example sentences** | You want to see a word in use | The word is missing from the sentence |
| **Grammar lesson** | You open a grammar point | There is no explanation, or no example passes the check |

The topics: everyday basics, food & drink, home, family & people, body & health, feelings, travel & transport, places, work & money, school & study, technology, nature & weather, animals, time & numbers, shopping & clothes, hobbies & sports, culture & society.

## Known limits

- The prompts have not been run against the live AI yet. The tests use sample replies, good and bad, so they prove the checks work, not that the AI's Chinese is good.
- Words outside the official list (most of the dictionary) are sorted by their English definition. On words with known answers it got the main use right 86% of the time.
- Some English words rank imperfectly: "phone" puts 致電 (to phone) and 手機 above 電話.
- Common phrases can miss the common word: "go home" doesn't find 回家, because the dictionary defines it as "to return home". Asking the AI fixes this.
- Without an account, words are saved in one browser on one device, and only a backup file moves them. Safari can clear a site's saved data after a week without a visit.
- A writing question may have several fair answers: "happy" could be 快樂 or 高興. The number of squares is a hint, and "Count it as right" overrules the app.
- The iPhone features were tested in Chromium imitating an iPhone, not on a real one.
- A computer voice picks the reading of characters with several (行: xíng or háng) by itself, and can pick wrong. When Google has no voice for the site, sound depends on the device having a Chinese one.

## Order of work

1. **Core** (done): the functions, prompts and tests above.
2. **First screen** (done): search box, word card, play buttons, recent words, backup, a notebook page to browse by category, and the iPhone Home Screen app.
3. **AI, phrases and grammar** (done). Next: try the prompts on about 50 real phrases and improve them.
   - **Accounts and syncing** (done).
4. **Review** (done): quizzes that bring words back at growing gaps, led by the words you look up most.
5. **Your other ideas.**

## Data credits

- [LXGW WenKai TC](https://github.com/lxgw/LxgwWenkaiTC), the handwriting-style font, SIL Open Font License.
- [pinyin-pro](https://github.com/zh-lx/pinyin-pro), MIT, for the pinyin of free translations.
- [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict), CC BY-SA 4.0, through the `cedict-json` package. Credit is required if the app is shared.
- Taiwan's [TBCL word list](https://coct.naer.edu.tw) of 14,425 words, by the National Academy for Educational Research, for levels. Taken from [a copy on GitHub](https://github.com/nutchanonj/TOCFL_14425_vocab_list), which names no licence. A revised list of 13,290 words came out in 2026 and isn't used yet.
- [Tatoeba](https://tatoeba.org), sentences written and translated by volunteers, [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/fr/). `scripts/make-examples.ts` chose up to two for each word, preferring short ones made of easy words, and changed simplified text to Taiwan's characters. Each links to its original. Where the collection has nothing, `data/examples-written.tsv` has sentences written by AI, checked by `scripts/check-written.ts` and labelled as such. Every card has at least one sentence, and two in levels 1 to 4. No native speaker has checked the ones written by AI.
- [hsk30](https://github.com/ivankra/hsk30), MIT (`data/uses-LICENSE.txt`), for the official linguistic uses.
- [pos](https://github.com/dariusk/pos-js), used while building, for how English words are used.
- [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary), MIT (`data/hsk-LICENSE.txt`).
