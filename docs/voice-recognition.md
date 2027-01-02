# How to tell if Opensky heard you

“Stop” ends a session. “Type stop” puts four letters in a text field. “Stop the video” asks for something else again. A single missing word can turn one request into another.

Start with the [English voice cases](../scripts/voice-cases.js). Score the words, the action Opensky would choose and the details that action needs. Count a missed command and a wrong action separately. A transcript can have every word right and still lead to the wrong action.

## Results on Apple silicon

On 27 December 2026, an Apple M3 Max with 48 GB of memory running macOS 27.2.1 and Node 24 ran the original code at [75ce63b](https://github.com/saadkamal/opensky/tree/75ce63bf75be938fd9c676ad996db527574e093e) and the revised code. Both used [whisper.cpp v1.9.6](https://github.com/ggml-org/whisper.cpp/tree/96ec4d9823e9d0211944172da35f9f29134af990), four threads, Metal and Automatic. [The aggregate reports](benchmarks/voice-commands.jsonl) include the hashes, word counts and scores by noise level and category.

| English test | Original word errors | Revised word errors | Original exact | Revised exact |
| --- | ---: | ---: | ---: | ---: |
| 80 requests used during development, five synthetic voices, three noise levels | 16.46% | 11.58% | 719/1,200 | 809/1,200 |
| 36 separate requests, two synthetic voices, three noise levels | 20.99% | 13.33% | 117/216 | 153/216 |
| 70 public recordings, one person | 27.62% | 18.83% | 37/70 | 41/70 |

The 1,200 clips have the same audio hash for the baseline (`original`) and the latest run (`guard`). The first revision (`revised`) and the next revision (`final`) preceded the changes to Automatic below. The 216 separate clips use the `validation` subset of the [agreement test](#can-two-recognizers-agree-and-still-be-wrong), with identical audio for Base and the latest Small. The earlier alternating trial used a different synthesis of the same requests. The 70 public recordings and vocabulary trials were measured on the first revision. The separate requests were kept out of initial tuning and used Tara, a new voice, and Samantha, a voice from the first set. The public test used all 70 recordings from the `takes` test split of [Voice Command Sentences by Daniel Rosehill](https://huggingface.co/datasets/DanielRosehill/Voice-Command-Sentences/tree/08478df724b6aaa0fcbab58f07f9f38d7ea63e08), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It includes 68 outdoor recordings and two indoors. We converted 48 kHz FLAC to 16 kHz mono PCM with `afconvert`, kept the full clips and compared them with their scripts. The results cover one person reading desktop requests. No human audio or transcripts are included here.

### Additional human speech tests

The first 64 single-word clips exposed long delays in the first revision of Small. In a separate run it returned 56 exact words with a 95th percentile of 2,306 ms. Turning off retries alone produced hundreds of extra words. Instead, the final version skips timestamps for English clips from 0.8 through 1 second, where Small uses a shorter audio window. A trial without timestamps or retries at all lengths lost a synthetic “Stop”. Small keeps ordinary timing for shorter and longer clips.

We chose a second set of speakers and phrases before running the timing fix. Each row below compares the original code with that revision on identical PCM. The original used the signed helper from Opensky 0.9.17 with the same Base weight hash as the original 0.9.18 benchmark. The last two columns show warm recognition time. The original result comes first in every pair.

| English speech | Exact words throughout | Word errors | Median | 95th percentile |
| --- | ---: | ---: | ---: | ---: |
| Single words, development | 50 → 59 of 64 | 25.00% → 7.81% | 56 → 33 ms | 71 → 49 ms |
| Single words, 64 new speaker IDs | 56 → 60 of 64 | 12.50% → 10.94% | 52 → 33 ms | 63 → 71 ms |
| Home requests, development | 3 → 8 of 32 | 37.08% → 30.71% | 63 → 60 ms | 82 → 123 ms |
| Home requests, 32 new phrases | 8 → 6 of 32 | 33.33% → 24.89% | 62 → 56 ms | 109 → 140 ms |

Across both single-word sets the local Stop parser recognized 15 of 16 examples originally and 16 of 16 after the timing fix. Neither version interpreted any of the other 112 words as Stop. This small test cannot guarantee reliable stopping. The new Home phrases had fewer word errors overall but two fewer perfect transcripts. They also took longer at the 95th percentile. These tests measured recognition, without executing the words.

- [Mini Speech Commands](https://www.tensorflow.org/tutorials/audio/simple_audio) by Pete Warden and the TensorFlow team, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We took the first eight eligible files per word from the [ZIP](https://storage.googleapis.com/download.tensorflow.org/data/mini_speech_commands.zip) in directory order, then the next eight. Each speaker ID appears once across both sets. The words were down, go, left, no, right, stop, up and yes. The original 16 kHz mono PCM was unchanged.
- [Home voice commands](https://huggingface.co/datasets/domdomegg/home-voice-commands/tree/57e2e217768c2f80cb70a2f377d4cd41bbe1578c) by Adam Jones, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We selected 25 live and seven guided requests per set using the references and the best microphone for each phrase. We used different phrases from the same speaker and converted 48 kHz sources to 16 kHz mono PCM with `afconvert`. Development used test rows `0,1,2,3,5,6,7,20,28,36,55,58,59,77,89,105,106,137,151,170,176,184,197,212,213,246,263,268,334,339,457,550`. The separate check used validation rows `0,2,4,5,6,7,20,27,30,33,35,38,39,46,52,65,76,80,84,104,114,120,134,136,140,150,155,171,182,247,348,371`. Both are zero-based.

### What reached the command parser

On the first set, 292 of 360 shortcuts matched the expected action, up from 267. The text after `type` matched exactly 60 out of 90 times, up from 43. Both builds recognized 29 of 30 requests to stop. In total, 381 out of 480 local commands and Stop requests matched exactly, up from 339. Four matches came from recognizing “open my download folder” as the existing Downloads shortcut, even though the missing “s” still counts as a word error. The revised code kept the critical details of 924 out of 1,200 requests, up from 828. For names the count rose from 31 to 55 of 120. For numbers it rose from 83 to 102 of 120.

On the separate set, the exact action matched 78 of 96 times, up from 56. **Literal typing remains risky.** Wrong payloads decreased from 27 to 26 on the first set and from seven to six on the separate set. Some differed only in case or quotation marks. Others changed words. No other wrong local action was observed on those sets. A missed shortcut might still reach the AI. These counts do not measure the AI’s actions or task success.

| Initial comparison of warm recognition time | Original median | Revised median | Original 95th percentile | Revised 95th percentile |
| --- | ---: | ---: | ---: | ---: |
| First set | 57 ms | 50.1 ms | 68.2 ms | 74.2 ms |
| Separate set | 54.7 ms | 47.4 ms | 63 ms | 60 ms |
| Public recordings | 54.6 ms | 45.3 ms | 69.2 ms | 71.5 ms |

These first timings compare the original and the first revision. Typical requests finished sooner. The 95th percentile got worse on two of the three sets. On the separate set it was 76.3 ms in a previous run before adding the noise check. These are single sequential runs on a working Mac. Startup varied from 170 ms to 3.6 seconds and is excluded from the table. Timing can change with load. The app still waits for a pause, and no measurements here cover a live microphone.

In a later sequential run before the changes to Automatic the first set took 92.4 ms at the median and 152.2 ms at the 95th percentile. The first 120 clips had a median of 44 ms. Several later blocks exceeded 120 ms at the median. Two noisy requests took over 3.5 seconds during a language switch. The separate set took 49.9 ms at the median and 80.9 ms at the 95th percentile. Only one machine was tested. The speedup varied with load.

**Alternating comparison.** To reduce the effect of changing load, we kept both helpers warm and alternated which one went first on each of the 216 separate clips. Both used the same regenerated audio. Its hash differs from the first run of those phrases, in which the original build scored 55 of 96. Compare results within each pair. The alternating trial preceded the changes to Automatic.

| Same 216 clips | Original | Final |
| --- | ---: | ---: |
| Median recognition | 55.0 ms | 46.9 ms |
| 95th percentile | 63.3 ms | 61.8 ms |
| Slowest | 122 ms | 168 ms |
| Exact action including literal text | 56/96 | 78/96 |
| Wrong action or payload | 7 | 6 |
| Expected action missed | 33 | 12 |

In that trial Small was faster on 203 clips. It got 27 previously missed or wrong actions right and lost five previously correct ones. The alternating run used the same original helper as the additional human tests.

**Visible effect.** We adapted the [offscreen scroll test](../scripts/check-scroll.js) to use each bundled helper on Automatic. We replayed the same two synthetic clips, alternating directions, with one warm-up and ten measured trials per build. Both moved the hidden document correctly ten times. The median from the last voiced block to changed pixels was 263.85 ms originally and 264.15 ms after the changes. Faster recognition still fits inside the same 260 ms pause. The [hidden editor test](../scripts/desktop-bench-window.js) also passed with the packaged helper, including spoken workflow replay, refusal and Stop. These checks used simulated documents without real desktop input.

When speech continued after a preview guessed the wrong language, Automatic used to read the final command twice. Only a completed, nonempty transcript now updates the language guess. In [the regression test](../test/early-transcription.test.js) the same final English command needs one read. A real change of language still takes effect.

### Why this build

- The original model was multilingual Base Q5_1. The revised Apple silicon build uses multilingual Small Q5_1 from [the same pinned collection](https://huggingface.co/ggerganov/whisper.cpp/tree/5359861c739e955e79d9a303bcbc70fb988958b1). Its weights add 130 MB. On other machines we lack measurements to justify increasing the model size.
- With Base unchanged, reusing the encoder output for language detection produced identical text on all 1,200 clips. The reuse ends with the request and is skipped if a later audio window replaced the first. The same optimization applies to the bundled Windows and Intel Mac servers, pending tests there.
- With the original hints and full context, Small had 10.62% word errors on the first set but produced 40 wrong typing payloads. Parakeet TDT 0.6B v3 INT8 with sherpa-onnx 2.0.4 on CPU had 9.26% and 31 wrong payloads. That run used a separate offline runner with the same PCM and text scoring. We also screened Base English, Small English, large-v3-turbo, beam search and two noise filters. One filter changed a requested P to B. The revised build keeps local multilingual recognition, adjusts silence padding and uses plain English hints for Small.
- A small check of [12 languages](../scripts/check-languages.js), one synthetic command per language, went from eight correct actions to ten. We used `afconvert` with 130 ms of lead-in and 350 ms of trailing silence. Fixed language and two Automatic runs gave the same totals. French still missed and Turkish regressed. This is too little evidence for a language-wide claim.
- In a separate check of the local [spoken answer parser](../app/controls/answer.js), neither build interpreted any of 180 negative or uncertain synthetic clips as approval. Before the two-reading approval safeguard, the revised build recognized six of 15 “Allow” clips, up from five. This exercise classified pre-cut speech without opening an approval window or approving anything.

### Other models and decoding options

A smaller screening run compared the first 80 requests with Samantha and Daniel, in quiet and at the middle noise level. These 320 clips exclude the loudest noise and three voices. Compare the entries within this table only. All used the original English hints, the same patched server and the command parser from before this change.

| Whisper weights | Word errors | Exact local actions including Stop | Wrong local actions |
| --- | ---: | ---: | ---: |
| Base Q5_1 | 11.66% | 102/128 | 7 |
| Base English Q5_1 | 10.14% | 110/128 | 6 |
| Small Q5_1 | 8.90% | 110/128 | 10 |
| Small English Q5_1 | 8.95% | 100/128 | 15 |
| Large v3 Turbo Q5_0 | 7.55% | 110/128 | 7 |

Turbo was the most accurate by word count in that run. It used 574 MB of weights and took about 300 ms per typical request, compared with about 95 ms for Small in the same screening setup. On Base, forcing English matched Automatic. A beam of three brought word errors down slightly to 11.49% but correct local actions fell to 94. We kept greedy decoding and the normal fallback settings.

### Can two recognizers agree and still be wrong?

Yes. On the same audio, [NVIDIA Parakeet](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), [Whisper Turbo](https://huggingface.co/openai/whisper-large-v3-turbo) and Small all heard “type stock” when the script said “type stop”. Keeping only unanimous actions still let that error through. About half the intended actions would have needed another way to proceed.

This comparison deliberately stresses literal typing. We replayed **648 English clips** including 234 dictation requests, 120 other shortcuts, 30 standalone Stop commands and 264 requests that should trigger none of those local actions. The first three groups give 384 opportunities to choose the correct action. A wrong action on the other 264 counts separately. Every model received the same PCM and the same macOS action scorer, including Automatic’s multilingual shortcuts. We simulated the decision without acting on any transcript. “Please stop” was one of the 264 then, with six clips. It’s the same as Stop now, so a replay counts 36 Stop commands, 390 opportunities and 258 other requests.

| Recognizer | Word errors | Exact transcripts / 648 | Correct actions / 384 | Wrong / 384 | Missed / 384 | False actions / 264 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original Base | 21.77% | 371 | 194 | 75 | 115 | 4 |
| Revised Small | 13.44% | 447 | 266 | 74 | 44 | 3 |
| Parakeet TDT 0.6B v3 INT8 | 10.14% | 466 | 255 | 53 | 76 | 0 |
| Large v3 Turbo Q5_0 | 10.94% | 462 | 259 | 50 | 75 | 0 |

On the 312 new clips alone, Turbo matched 106 of 168 actions, Small 99, Parakeet 98 and Base 66. Parakeet and Turbo made fewer wrong typing decisions than Small. Small typed exactly what the reference specified on 139 of 234 attempts, Turbo on 124 and Parakeet on 122. Exact transcripts ignore case and punctuation. Typing checks both. A missing capital letter and a changed word both count as a wrong payload.

| Require identical actions | Correct | Wrong | Withheld / 384 | Correct among accepted | At least one correct / 384 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Parakeet + Turbo | 216 | 14 | 154 | 93.9% | 298 |
| Small + Parakeet | 214 | 4 | 166 | 98.2% | 307 |
| Small + Turbo | 216 | 9 | 159 | 96.0% | 309 |
| All three | 192 | 1 | 191 | 99.5% | 326 |

No pair agreed on a false action in the 264 controls. The last column uses the reference to pick the right result whenever possible. Even this hypothetical choice missed 86 actions with Parakeet and Turbo. They agreed on nine wrong payloads that differed only in case and five with changed words. Agreement on the 30 Stop requests would have retained only 28 with those two models and 27 with all three. **Never make Stop wait for a vote.** The app uses a single local recognizer. Agreement is a benchmark, with no new model or service bundled.

In these separate runs the median time after supplying a clip was 45 ms for revised Small, 71 ms for Base, 105 ms for Parakeet and 253 ms for Turbo. Some runs overlapped other work. Whisper used Metal and loopback HTTP. Parakeet used four CPU threads, greedy decoding and in-process PCM conversion with [sherpa-onnx 2.0.4](https://pypi.org/project/sherpa-onnx/2.0.4/) and ONNX Runtime 1.28.2. We verified the [converted weights](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2) and pinned Whisper weights against the hashes in the [report](benchmarks/voice-commands.jsonl). These are observations on one machine. The model comparisons exclude recording, endpoint detection and task execution.

### What changed during testing

- **Speech onset.** A room calibration could trim a quiet “do not” from “do not scroll down”. The [simulated driver test](../test/early-transcription.test.js) used to scroll. It now retains the complete phrase and sends no input. Speech below the initial detection threshold can still be lost.
- **Spoken approval.** A [simulated language switch](../test/approval.test.js) could replace “No” with “Allow”. A refusal now takes effect immediately. When two readings are needed, only agreement can approve. An unclear reply leaves the question open. This check cannot detect a mistake in a single reading.
- **Language changes.** We played the first Stop, down, up, browser and calculator phrases from the [phrasebook](../app/phrases.json) with each of the eleven non-English voices from the [language fixture](../scripts/check-languages.js), in quiet and with noise at 500 and 900. Each clip began in Automatic on an English computer. Of 165 requests, correct actions rose from 77 to 88, including 15 to 16 of 33 Stops. Median recognition time rose from 103 to 140 ms. Higher confidence switches out of English now use full padding for the second reading. This restored a Korean Stop. Some switches still took several seconds.
- **Uncertain typing.** A Turkish request to open the browser became “Type in the last”. Small chose English with just 27% of the reported language probability. The new guard withheld that false action, the only one on the 165 clips. It also withheld one wrong English payload on the 648 clips, losing one case-insensitive transcript match. It cannot catch a confident mistake. A trial that checked the word “type” again without English hints would have blocked 39 correct commands too.
- **Rejected alternative.** Doubling the weight of English on close decisions could have recovered an English request that took six seconds after a mistaken switch to Latin. It would also have changed another Turkish browser request into “Type in your password” and lost correct Hindi and Korean shortcuts. We kept the original language weights. Main has since given English three times the weight on every computer, and this branch has that now. [What it changed here](#with-mains-changes) is below.

### Speech boundaries and noise

Before the room calibration fix, the [streaming test](../scripts/check-voice.js) played 16 requests with Samantha and Daniel through the speech detector at speaking speed. It counts a transcript as exact only if a single request contains all the right words. The delay runs from the end of the audio to the transcript.

We now generate the speech before starting the server and use a separate seeded noise generator for each clip. This keeps the noise identical even when one of four concurrent requests finishes early. We verified matching hashes of the streamed audio in these runs. Both builds produced one nonempty request for each clip, with no server errors.

| Synthetic room | Original exact | Final exact | Original median | Final median |
| --- | ---: | ---: | ---: | ---: |
| Quiet | 26/32 | 29/32 | 908 ms | 909 ms |
| Loud fan | 19/32 | 18/32 | 702 ms | 702 ms |

The noisy run lost one exact match even though average errors per request fell from 15.5% to 13.9%. The streaming test averages the fraction wrong per request, capped at 100% per request. The separate word error rates above count every edit across the whole set. Our earlier streaming test shared a noise generator across concurrent requests. Its audio varied with playback order, so we replaced those figures with the matched runs.

We also bypassed the speech detector and sent 64 clips without speech directly to local recognition. We tested silence, white noise, a 120 Hz hum and repeated noise bursts, each at eight durations from 360 ms to six seconds and two seeds. Base returned no text. Small initially invented words for seven white noise clips and two burst clips. Two transcripts resembled instructions to click. None matched a local command or approval, but such words could still reach an AI.

On Apple silicon, the revised code checks each 40 ms window for correlation between adjacent samples. It skips Small only if the absolute product sum never exceeds 30% of the energy. All 64 clips then returned no words. In a separate test with the “Stop listening” fixture at four volume levels, even 1% volume was recognized in quiet. Mixing in noise still caused misses. Two very faint examples under hiss were filtered out and were also missed when passed directly to Small. Test with real microphones before relying on this outside the tested conditions.

### When a fan changes speed

On 2 January 2027 we replayed the [daily report](../test/fixtures/daily-report.pcm) computer voice after 4.6 seconds of a 200 Hz hum at 900 RMS. The hum continued through the request. With a constant level, 0.9.22 and the updated detector both submitted the request 1.02 seconds after the last audio block. When the hum began pulsing between 900 and 3,600 RMS once per second, 0.9.22 took 118.32 seconds and the updated detector took 1.02 seconds. This measures how long it takes to find the end of speech. It excludes transcription and the time the AI takes to answer.

We also tried five synthetic backgrounds (a tone, broadband noise, two tones together, a motor with a repeating change of pitch and a tone mixed with noise), three pulse periods (0.5, 1 and 1.5 seconds) and eight starting phases. Each case ran with direct audio and with a local transcription stub that waits for a complete pause. Of these 240 simulations, none submitted within 20 seconds on 0.9.22. All submitted within 1.08 seconds with the change. [The regression tests](../test/room-noise.test.js) cover a subset, including a pause in the middle of a request and starting up with the fan already running.

We separately streamed the same 64 clips through the complete 0.9.22 and updated pipelines with Small on Apple silicon. We used the Samantha computer voice and verified the audio hashes in all four rooms. Both builds got 52 transcripts exactly right (16 in quiet, 11 with a fan, 10 with a loud fan and 15 with a hum), kept working through all 15 background sounds and stopped for all 16 corrections. Neither run had a server error. These results leave room for better recognition, especially with a loud fan. They do not predict results with music, conversations or real microphones.

### When the noise has no pattern

Music, a TV and other people change all the time, so the detector can’t learn them. Since 2 January 2027 a request also ends once the sound has stayed below a third of the loudness of the voice for 1.2 seconds. The voice is the loudest 0.4 seconds of the clip.

We mixed 14 recordings of a person’s requests with 140 room sounds at three levels: eight made ones, such as a hum and a simple tune, and everyday recordings from [ESC-50](https://github.com/karolpiczak/ESC-50). Each room sound played for 4.6 seconds before the request and 6 seconds after it. The 11,788 mixes went through the detectors of 0.9.22 and of this version, half as direct audio and half with a local transcription stub. This measures where a request starts and ends, not how well the words are recognized.

| Of 11,788 mixes | 0.9.22 | Now |
| --- | --- | --- |
| The whole request in one clip | 8,484 | 10,191 |
| Also sent within 1.5 seconds | 5,207 | 6,703 |
| Not sent within 6 seconds | 2,873 | 1,170 |

34 mixes got worse: 14 were split in two, 13 lost a soft start and 7 weren’t sent in time. A sound nearly as loud as the voice still keeps a request open. In a quiet room nothing changed for the same recordings, also when the second half of a request was up to 18 dB softer than the first or a bang came before it. All of this is mixed audio. We haven’t tested a real microphone next to a loudspeaker.

[The packaged speech check](../scripts/check-whisper.js) also runs a short Arabic request, “افتح التقويم”, with the Arabic language selected. [The fixture](../test/fixtures/calendar-ar.pcm) is the Majed computer voice at 16 kHz, mono, signed 16-bit PCM. The check looks for the word for calendar and verifies that the server is still running. A single phrase cannot establish Arabic recognition accuracy or reproduce a fault on a particular PC.

### A second reading, and staying in English

Small reads a short English request in a shorter window, which answers a built-in command sooner and now and then costs a word. Two changes on 27 December 2026 use what the full window knows without making anybody wait.

- **A second reading.** Words that aren’t Stop, a built-in command or a numbered button go to an AI after the longer pause. In that time Small reads the same clip once more with the full window. A built-in command that only the full window hears is taken. Other words are replaced only if Small was surer of the second reading, measured as the mean log probability of the pieces it wrote. The second reading never becomes text to type and never empties a request. It has 0.3 seconds, and a computer that needs longer reads once, as before.
- **Staying in English.** In the shorter window Small named another language for one English request in forty, mostly with an accent or a noise, and Opensky then read the request in Malay or Hindi. English words now stay English unless the other language is clear: with a fifth of the probability for English, or when the full window hears English. A command or Stop in the other language is still taken at once, and so is a language the computer is set to.

Each row compares the branch before these changes with the branch after them on identical audio, through the app’s own `transcribe()` on Automatic, on an English computer, one run at a time on the Mac above. Main’s changes came [later](#with-mains-changes).

| Test | Right built-in commands | Wrong words | Word for word | Read as another language |
| --- | ---: | ---: | ---: | ---: |
| 4,464 clips from seven English sets | 1,491 → 1,551 of 2,109 | 11.96% → 10.58% | 3,209 → 3,340 | 83 → 20 |
| 1,200 held-out clips | 343 → 395 of 600 | 29.34% → 25.14% | 643 → 707 | 84 → 25 |
| 70 public recordings of one person | 4 → 4 of 4 | 18.83% → 14.64% | 41 → 44 | 1 → 0 |
| 672 requests in 26 other languages | 125 → 125 of 390 | | 214 → 214 | |

The 4,464 clips are the seven English sets used in this document: 1,200 commands, 216 separate requests, 468 challenge phrases, 432 and 672 typing clips, 990 phrases chosen to sound like a command without being one, and 486 further requests. The 1,200 held-out clips use voices and sentences that nothing was tuned on. They are five voices that no test here had used (Kathy, Fred, Reed, Shelley and Sandy) saying 40 built-in commands and 40 ordinary requests at the three noise levels. The recordings are [the 70 above](#results-on-apple-silicon). The other languages are the two phrasebook sets [above](#what-changed-during-testing) and 94 free sentences in 13 languages.

What it costs:

- **Commands nobody asked for.** 36 → 46 of the 4,464 clips. Most are among the 990 phrases chosen to sound like a command, where the second reading hears the command too. Wrong commands stayed at 296.
- **Time.** A built-in command comes after 42 ms as before (44 ms), and 95 of 100 within 114 ms (75 ms), because a command that only the second reading hears comes later. Other words take 130 ms (50 ms), and 95 of 100 within 166 ms (95 ms). They wait 1.2 seconds for the end of the sentence anyway. A request in another language on an English computer takes 242 ms (153 ms), and 95 of 100 within 660 ms (311 ms), in the same pause.
- **A fast Mac.** The second reading runs only where a full reading fits into 0.3 seconds, and every number here is from one M3 Max. When that Mac ran two other speech servers at the same time, 58 of the 1,200 held-out clips got no second reading and right commands were 382 instead of 395. A slower Mac gains less, down to the staying in English alone. We haven’t measured one.
- **Four typing requests are withheld** that used to be read in another language: they stay English now, and a “type” command with less than half the language probability [isn’t typed](#what-changed-during-testing).

What we tried and left out:

- **Always taking the second reading.** On 3,360 clips with both readings on record, the full window made 180 requests better and 94 worse. Taking it for a built-in command, or when Small was surer, made 137 better and 38 worse, and found the same 44 commands.
- **A vote between three readings.** It needs a third reading for 303 of those clips and came out behind: 134 better and 52 worse.
- **The comma list as the main list.** It stops Small from carrying on after a sound, [as below](#sounds-that-arent-speech), and brings back quotation marks and capitals in text to type: right typing commands fell from 215 to 149 of 324.
- **Reading without Whisper’s retries.** When Whisper is unsure of a reading it reads again with more randomness, up to five times. That is where the longest waits come from: 1 in 100 held-out requests took over four seconds on a busy Mac, against 0.9 seconds without retries. Without them 14 commands were repaired and 4 lost on the held-out set, three fewer public recordings were word for word, and on the challenge set 11 more requests came back empty. Too mixed to change here.

### Sounds that aren’t speech

For a knock, a hum or an alert sound, Whisper writes a label such as “[BEEP]” or “(thumping)”, and Opensky hears no words. The branch with Small didn’t always. We made 68 sounds that aren’t speech: tones, hums, bursts, clicks and slides between two pitches, each loud enough to start a recording. Small wrote words for 38 of them, and for 8 a built-in command: “click”, which clicks.

**The cause is the list.** Small gets a list of computer terms before each English clip, [without commas](#why-this-build), because commas bring quotation marks into text to type. A list without punctuation reads like the start of a sentence, and for a sound Small carries on with it: “click”, “button”, “Google Docs”, “click on the icon to select the page”. The same 68 sounds, read directly:

| List before the clip | Sounds that became words | A built-in command |
| --- | ---: | ---: |
| Plain list, shorter window, as on the branch | 38 | 8 |
| Plain list, full window | 28 | 0 |
| Plain list with a full stop | 22 | 0 |
| The same terms with commas and a full stop | 0 | 0 |
| The list of 0.9.18, with commas | 0 | 0 |
| No list | 0 | 0 |

**The guard.** With each reading Whisper reports how likely it found it that nobody spoke. For English speech read after the plain list that figure was under 5% in 98 of 100 requests, and in 95 of 100 with the held-out voices. For every sound that became words it was above: the lowest was 7.4%. So from 5% on, Small reads the same clip once more, in the same window, after the same terms with commas and a full stop. If that reading has no words, the clip wasn’t a request. Otherwise the words stay exactly as first heard. Neither sign alone is enough. The figure alone would lose Stop in other languages, which comes with 13 to 20%. A reading without any list calls real speech “[speaking in foreign language]”.

In the final runs 116 of 5,734 English clips were read once more, and 3 lost their words. None of the three had been right: all were the synthetic voice Sandy saying “Zoom in” or “Zoom out”, heard as “boom boom” or “Google Docs”. We compared what to check against on 5,227 clips in English and other languages: this check dropped those 3, a check against the list of 0.9.18 dropped 6, one of them right, and a check without a list 11, three of them right. Stop is never checked, an answer to “Allow?” keeps its own rules, and the words shown while somebody speaks leave out anything in doubt without the extra reading.

**Real sounds.** We then played sounds that the tests weren’t built on: the 14 alert sounds of macOS at two levels, and 132 everyday recordings from [ESC-50](https://github.com/karolpiczak/ESC-50) by Karol J. Piczak ([CC BY-NC 3.0](https://creativecommons.org/licenses/by-nc/3.0/), so they aren’t in this repository): four clips each of 33 kinds, among them rain, wind, knocks, keyboards, mouse clicks, coughs, sneezes, laughing, dogs, cats and babies. Each went through the app’s own speech detector, which never started for 5, 13 and 8 of the sounds. The rest are what Whisper gets to read.

| Clips from the detector | Branch before | Now | Still words |
| --- | ---: | ---: | --- |
| 23 from alert sounds | 4 | 0 | |
| 119 from everyday sounds | 27, one a built-in command | 3 | A baby (“Oh”), a dog (“Woo”) and a cat (“Bye”, in Korean) |
| 60 from the made sounds | 2 | 0 | |

**A sound in another language.** Most of what was left after the guard came from Automatic. A sound has no language, but Whisper has to name one, often Korean or Norwegian, and Opensky then read the clip in that language, where Small wrote “네”, “감사합니다” or “오늘은 오늘의 주인공입니다”. The English reading tells the two apart. For somebody who speaks another language, Small’s English reading has words of some kind (“scroll below”, “open browser”, “the walk”): of 950 such requests two had none, and one of those was Stop. For a sound it is a label, or words that the guard above takes away. So words in another language now count only if the English reading shows speech. Stop in any language is taken at once, which kept the one Stop.

Base, on Windows and Intel Macs, needs another rule. Its English reading is a label such as “[Speaking in Spanish]” or “[Music]” for one request in ten that is spoken in another language. There a label counts as a sound only when Base is also at least 90% sure that nobody spoke: no request came that high without being Stop, and 14 of the 18 sounds that became words did. We measured Base on the Mac above with the same server build, not on Windows.

| 1,032 requests in 36 languages | Right command | Word for word | No longer heard |
| --- | ---: | ---: | ---: |
| Small, before → now | 180 → 180 | 273 → 273 | 8, none right before, one close |
| Base, before → now | 101 → 101 | 115 → 116 | 0 |

| Sounds read as another language | Small before → now | Base before → now |
| --- | ---: | ---: |
| 23 clips from alert sounds | 4 → 0 | 10 → 0 |
| 119 clips from everyday sounds | 15 → 3 | 5 → 3 |
| 60 clips from the made sounds | 1 → 0 | 3 → 1 |

Small’s “before” here already has the guard. The counts differ a little between runs, because Whisper’s retries are random.

**The figure came from the wrong clip.** whisper.cpp v1.9.6 reads the probability that nobody spoke from the first row of the model’s output for a prompt, and keeps only the last row. So each request reported what the request before it had left there. After a hum, real speech came back with the hum’s figure: 92.6% for “Stop listening”, which by itself has 5.6%. Whisper drops a clip above 60% when it is also unsure of the words, so a request spoken just after a noise could vanish: after a low thump, 4 of 216 requests came back empty and built-in commands fell from 76 to 72 of 96. [Our patch](../packaging/servers/whisper-first-window.patch) keeps the right row, for every platform’s server. `npm run test:whisper` reads the same speech after speech and after a hum and fails on a server without the patch.

Opensky also switches Whisper’s own silence rule off. With the right figure it would still drop real words: on Base it lost 4 of the Stops that were heard correctly in the 1,032 requests above, because a short word in a noisy room can look like silence. What the figure means is decided by the rules above, which never apply to Stop.

**The whole pipeline.** The [streaming test](../scripts/check-voice.js) plays requests at speaking speed through the detector, the previews and the final reading. Same audio before and after:

| Synthetic room | Exact before | Exact now | Word errors before | Now | Median before | Now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Quiet | 29/32 | 30/32 | 3.0% | 1.5% | 910 ms | 901 ms |
| Fan | 22/32 | 21/32 | 6.2% | 7.6% | 761 ms | 762 ms |
| Loud fan | 18/32 | 19/32 | 13.9% | 13.5% | 701 ms | 703 ms |
| Hum | 27/32 | 27/32 | 2.6% | 2.6% | 711 ms | 710 ms |

Every request arrived as one request in both. None of the 15 doors, coughs and keyboards interrupted work in either, and all 32 spoken corrections did, 1.5 seconds before the speaker had finished.

Last, all 228 sounds went through the same pipeline one after another, at the speed of a microphone. The detector started listening for 23 of the 28 alert sounds, 66 of the 68 made sounds and 126 of the 132 everyday sounds. No words came out of the alert sounds and the made sounds, and no reading failed. Three everyday sounds still became words: a dog (a swear word), a cat (“안녕~” and “Bye”) and a crying baby, where Small carried on from its list (“click on the icon to select the text address bar”), because a baby’s voice is a voice to Whisper. None was a built-in command. After most sounds the answer was there before the sound had ended. The longest wait was 6.5 seconds.

What this doesn’t cover:

- A voice that isn’t a request: a baby, a pet, a television or another person. Those are speech to Whisper, and words from them can still reach an AI.
- A computer set to another language, and the clip after a request in another language. Opensky reads those in that language first, and a sound is read as before.
- Time. A sound can keep Whisper busy for a few seconds, as before, because of its retries, and a request spoken right after it waits that long.
- Windows and Intel Macs. The guard is for Small. Base has the rule for another language and the corrected figure, and both were measured on the Mac above only.
- Real microphones. Every sound here is a recording or was made by a program.

### With main’s changes

Everything above was measured before this branch took in what main changed on the same days. Main counts English three times as much as other foreign languages on every computer, because an accent can make it sound like Hindi or Malay. French and Chinese have computer terms of their own. In Japanese, Korean, Chinese, Hindi and Arabic, a sound without a voice in it has to be heard twice. [The voice guide](fast-voice.md#which-language-you-speak) has main’s own results, with Base.

The same clips went through three versions on the Mac above, one run at a time, on 28 December 2026: main at [7bfe09b](https://github.com/saadkamal/opensky/tree/7bfe09b35393c87039d642e795716a629b893dd4) with the speech program and Base of 0.9.18, the branch before the merge, and the two together.

| Same clips | Main, Base | Branch, Small | Merged, Small |
| --- | ---: | ---: | ---: |
| 4,464 English clips: right built-in commands of 2,109 | 1,134 | 1,551 | 1,553 |
| Wrong words | 15.84% | 10.58% | 10.45% |
| Word for word | 2,760 | 3,340 | 3,346 |
| Commands nobody asked for | 30 | 46 | 48 |
| Read as another language | 33 | 20 | 7 |
| No words | 8 | 67 | 67 |
| 1,200 held-out clips: right built-in commands of 600 | 267 | 395 | 404 |
| Wrong words | 44.79% | 25.14% | 24.57% |
| Word for word | 461 | 707 | 711 |
| Read as another language | 26 | 25 | 13 |
| 70 public recordings: wrong words | 27.62% | 14.64% | 14.64% |
| 1,032 requests in 36 other languages: right commands of 660 | 99 | 180 | 179 |
| Word for word | 115 | 273 | 257 |
| Read in English | 142 | 127 | 214 |
| 202 clips of sounds: became words | 0 | 3 | 3 |

- **English.** Main’s weighting and the branch’s second look both keep English words English, and together fewer clips leave it: 7 instead of 20, and 13 instead of 25 of the held-out ones.
- **No words.** 66 of the 67 are requests to type that Opensky held back because Small was in doubt, [as above](#what-changed-during-testing). For 59 of them the first reading had the wrong text, and for 7 the right one. The person has to say it again. Of the 1,044 requests to type in these sets, 627 were typed exactly, up from 383 on main. The merge changed none of this.
- **Other languages on an English computer.** With the weighting, Small reads 214 of the 1,032 requests in English, up from 127, and 16 fewer come out word for word. Right commands stayed, and no version made a command that nobody asked for. Main’s guide reports the same cost for Hindi with Base, and that adding the language to the computer’s languages or choosing it in Settings avoids it. We measured neither with Small.
- **Time.** The merge adds one reading, for a clip without a voice in it that came out in one of those five languages. A request in another language took 241 ms at the median (243 ms on the branch), and 95 of 100 came within 804 ms (843 ms).
- **Base, as on Windows and Intel Macs.** Read with Base on the same Mac, the merged code hears speech as main does: as many commands were right in every set, none of the 1,032 requests in other languages came out differently, and 8 of the 5,734 English clips did. Sounds are the difference. This branch switches Whisper’s own silence rule off, and main’s check for noise leans on that rule. One of the 202 clips of sounds became words: wind, read as a web address. Without [the rule for Base](#sounds-that-arent-speech) three did, and on main none.

After the merge was committed, the held-out clips, the recordings and the sounds went through it once more: 406 right commands of 600, 24.20% wrong words, the recordings as before and the same three sounds. Whisper’s retries are random, so counts move by a few between runs of the same code.

Main has since made “Please stop” the same as Stop. Nine of the 4,464 clips are that sentence, and every number in this document counts them as a request for an AI. Scored as Stop, each version has eight more right commands, of 2,118: 1,142, 1,559 and 1,561. No other reading is scored differently, and no sound became a Stop.

### Taking a request back

On 31 December 2026 we tested what happens when somebody says “Fill that in. Stop!” in one breath. Six macOS voices said 149 sentences in a quiet room and with two levels of noise, which makes 2,682 clips for each model. Both ran on the Mac above. Until then, none of the first four rows ended anything.

| Said | Counts as Stop, Base | Small |
| --- | ---: | ---: |
| A request, then “stop” or “no, stop” | 566 of 774 | 623 of 774 |
| A request, then “never mind” | 450 of 522 | 458 of 522 |
| “Wait, stop”, “No, stop” and the like | 155 of 180 | 169 of 180 |
| “Never mind”, “Cancel that”, “Forget it” alone | 119 of 144 | 127 of 144 |
| “If you find an error, stop” and other conditions, which are requests | 11 of 432 | 8 of 432 |
| “Go to the bus stop”, “Click stop” and other requests | 3 of 630 | 4 of 630 |

- **What tells them apart is the pause.** Whisper marks it with a comma or a full stop. It never put one into “Go to the bus stop” or “Click stop”. A rule for a separate last sentence alone missed three of four with Small.
- **Small leaves the comma out** after its plain list of names. So a request that ends with “stop” or “never mind” is read once more after the list with commas. This took 40 ms at the median, and applies to 126 of the 73,242 readings that we kept from earlier tests.
- **What’s missed** was said without any pause, or misheard: “Fill that in, stock”. Saying “Stop” again always works.
- **In those 73,242 readings,** six more now count as Stop: “Type stop”, heard as “Talk, stop”, and “Type please stop”, heard as “Talk, please. Stop”.

## What other voice apps do

### Wispr Flow

[Wispr Flow](https://wisprflow.ai/canto-2) tests how often a dictionary helps it hear a name and how often it inserts a name nobody said. [The team also tracks](https://wisprflow.ai/canto-1-results) how often people edit the result and how often they wait over a second.

We tried that approach on the first revision. Each list applied to all eight name requests, across five voices and three noise levels. The helpful list contained all the intended terms. The misleading one contained similar sounds, such as “Simon” for “Szymon”.

| Extra vocabulary | All key details present | Exact transcripts | Competing term heard |
| --- | ---: | ---: | ---: |
| None | 55/120 | 54/120 | 9/120 |
| Helpful | 98/120 | 91/120 | 6/120 |
| Misleading | 42/120 | 41/120 | 37/120 |

That first improvement is an optimistic estimate. A real dictionary rarely contains every intended name. Test a small, explicitly supplied vocabulary with unrelated and conflicting names before considering personalization. Never infer a recipient or silently replace a dictated word. These extra lists exist only in the benchmark.

```sh
for mode in plain helpful misleading; do
  OPENSKY_VOICE_CONTEXT="$mode" npm run bench:voice -- vendor/whisper/mac-arm64
done
```

### Aqua Voice

[Aqua Voice](https://aquavoice.com/blog/building-avalon-2) checks for invented words in silence, nearby conversations and a model answering a question it was asked to transcribe. Include all three. Check that cleaning up a sentence preserves “don’t”, numbers and quoted text.

### Apple Voice Control

[Voice Control](https://support.apple.com/guide/mac-help/mh40719/mac) separates commands, dictation and spelling. Test each kind of request, especially when the words to type sound like a command.

### Google Voice Access

[Voice Access](https://support.google.com/accessibility/android/answer/6151854?hl=en) can number targets and show labels. Test whether a short numbered reply resolves an ambiguous request. A changed window or moved target must invalidate the previous choices. This can improve task accuracy even when the original words were transcribed correctly.

### Handy

[Handy](https://github.com/cjpais/Handy) uses Silero to detect speech and offers Whisper and Parakeet locally. Releasing a key can tell Handy when to stop. Opensky also has to tell a pause from the end of a request.

## What to try on the computer

Change one thing at a time. First give each recognizer the same complete clips. Then replay them at speaking speed through [Opensky’s speech detector](../app/speech.js). If only the second test drops the first or last word, check where the detector cut the audio.

| Candidate | Question to test |
| --- | --- |
| [Whisper](https://github.com/openai/whisper) and [whisper.cpp](https://github.com/ggml-org/whisper.cpp/blob/v1.9.6/LICENSE), both MIT | How does the [bundled model](../app/whisper.js) compare with multilingual `small` and `large-v3-turbo`? For English, include `base.en` and `small.en`. Keep the model fixed when testing language selection or a short list of computer terms. |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.4/LICENSE), Apache 2.0, with NVIDIA Parakeet TDT 0.6B, CC BY 4.0 | Compare English [v2](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2) and multilingual [v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) on short commands and long requests. V3 covers 25 languages. Check memory use alongside Opensky’s local vision model. |
| [WhisperKit](https://github.com/argmaxinc/argmax-oss-swift), MIT | On Apple silicon, does the Swift implementation of Whisper reduce energy use or latency when vision is running too? Include the cost of loading the models. |
| [FluidAudio](https://github.com/FluidInference/FluidAudio), [Apache 2.0](https://github.com/FluidInference/FluidAudio/blob/main/LICENSE) | Does its English streaming Parakeet model with end-of-utterance detection improve the wait after a pause? Test mid-sentence hesitation and interrupted commands. |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper), [MIT](https://github.com/SYSTRAN/faster-whisper/blob/master/LICENSE) | Test CTranslate2 on Windows and Linux CPUs and CUDA, one short clip at a time. Batch throughput on long audio says little about a single “Stop”. |
| [Silero VAD](https://github.com/snakers4/silero-vad), MIT | Does it help find speech near a fan without losing a quiet “stop”? A speech detector can also pick up someone talking nearby. |
| [Moonshine](https://github.com/moonshine-ai/moonshine), [MIT for English streaming models](https://github.com/moonshine-ai/moonshine/blob/main/LICENSE) | How much work can it finish while you speak? Check whether a late correction changes a number, name or direction in the final text. |
| [Qwen3-ASR 0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B), Apache 2.0 | Can it keep app names intact when the rest of a request changes language? Check its language guesses on one or two words and measure the cost of loading it. |

Before distributing a model, check the exact files, their licenses and attribution, including any changes made when converting the weights.

## Priorities for the next comparison

1. **Review the errors that could change an action.** In this run “type stop” sometimes became “type stock”. Never autocorrect that pair. Both are valid. Test asking for clarification when two independent readings disagree on the literal text, a name, a number or a negative. Count needless interruptions and missed Stop requests too.
2. **Measure when speech actually ends.** Compare the current pause detector with a streaming endpoint model on the same timed speech and interruptions. Preserve the existing cancellation and approval behavior. Never send input on a partial result.
3. **Check generalization.** With permission, compare the same de-identified requests from many speakers and devices. Reserve speakers and tasks for validation. Repeat the same action checks in each language, with locally written examples and mixed-language app names.

### What carries over to other languages

Reusing the encoder, ignoring discarded guesses and keeping the full spoken audio apply across languages. English vocabulary, number formats, negation, keyboard names and evidence for skipping timestamps are language specific. For each locale, record the intended action separately from the words, reserve new speakers, and include a switch into and out of English for app names. Compare both Automatic and a fixed language. If a change helps English but loses a local Stop or introduces a wrong action in a second language, investigate that case before expanding the change. The French and Turkish misses above are the first cases to repeat with native speakers.

## What would justify a change?

1. **Fewer wrong actions.** Use a simulated desktop. Check the action, target, direction, number, key combination and exact text to type. For requests that need an AI, score what reaches it separately from whether it finishes the task. Count requests to repeat too.
2. **Less waiting.** From the last spoken sound, measure time to the final transcript and time to the first correct action. Report the median and 95th percentile. Keep first use separate from runs with the model already loaded.
3. **Results that hold up.** Reserve speakers and phrases for a final check. Include different accents, microphones, background voices, pauses and corrections. Synthetic clips make regressions repeatable. They can’t establish how often Opensky understands a particular person.
4. **Language choice still works.** Test each language with native speakers. Check both a fixed language and **Automatic**, including a language switch between requests. English results alone can’t predict those outcomes.

## Who stays in control?

Follow the [voice rules](../PRODUCT.md#voice) and [privacy choices](../SECURITY.md#what-leaves-your-computer) in every experiment. For local transcription, keep the audio on the computer, never save anyone’s voice and stop if recognition fails. Keep built-in commands local. Use invented vocabulary for tests and leave private screen text out.

On the local voice path, only a final transcript from the current request can start an action. If the target is unclear, ask again. A vocabulary hint can never authorize a step or bypass a review. **Stop** and Esc always take priority.

## Replay the English commands

Build the helper with Node.js 24 on a Mac. This example uses Apple silicon. For an Intel build, change `mac-arm64` to `mac-x64`.

```sh
npm run whisper
npm run bench:voice -- vendor/whisper/mac-arm64
OPENSKY_VOICE_VALIDATION=1 npm run bench:voice -- vendor/whisper/mac-arm64
```

For a paired comparison set `OPENSKY_VOICE_CACHE` to the same empty temporary directory before the first run and reuse that directory for the second. Speech synthesis can produce different bytes on a later run, even for the same voice and phrase. Compare the `audioHash` fields for each suite. The cache holds synthetic speech only. Run each build with its own helper and command parser.

The [benchmark](../scripts/bench-voice.js) uses macOS speech synthesis and a private local server. It generates the speech before connecting so that slow synthesis cannot leave a connection idle between requests. It never opens a microphone, captures the screen, talks to an AI provider or runs a command it hears. It tests macOS shortcuts. The default voices are Samantha, Daniel, Karen, Rishi and Moira. The validation command runs the separate 36 requests with Tara and Samantha. Set `OPENSKY_VOICES` to a comma-separated list to change them. The default language is Automatic on an English computer. Set `OPENSKY_LANGUAGE=en` to test fixed English.

- Each voice reads the same requests within a set. Replay each clip in quiet and with two levels of synthetic broadband noise. Scale the speech to RMS 3,000 in signed 16-bit units and add seeded noise at RMS 500 or 900. This tests hiss. A nearby speaker or a real fan can sound quite different.
- Cut on the clean reference before adding noise. Include 200 ms of lead-in and 120 or 260 ms of trailing audio. Reset the language guess for every request. Use the same machine, voices and model files when repeating a run. Check the audio hash before comparing scores.
- A second argument after the server folder selects a local model file for the benchmark. Use reviewed server builds and verified weights. The report includes the model hash, server startup time and warm 50th and 95th percentiles, measured from the start of local transcription until the text returns. These times exclude waiting for a pause and desktop work. [Test the full listening path](fast-voice.md#how-well-it-hears) separately.
- Word error rate counts substitutions, insertions and deletions over all reference words, including empty answers. The exact count ignores case and punctuation. Writing “15” for “fifteen” counts as a word error. The separate critical detail check accepts listed equivalents in order, including numbers and units. It can miss an extra word that changes the meaning.
- The action check compares each shortcut and all its arguments, including case and punctuation in text to type, or a standalone request to stop. A different local action or payload counts as wrong. An expected action with no match counts as missed. A match does not establish that a desktop task succeeded.

### Replay the agreement test

[The scorer](../scripts/voice-agreement.js) starts with the eight dictation and Stop phrases and the five original voices. Next come the 36 separate requests with Tara and Samantha. Finally it plays the 52 new challenge phrases with Tara, Daniel and Karen, omitting the middle noise level for these last 312 clips. It checks the sequence and SHA-256 of every clip before accepting a comparison.

Use a temporary directory for synthetic audio. For the second run below, set `TURBO` to the path of the verified [Turbo Q5_0 weights](https://huggingface.co/ggerganov/whisper.cpp/tree/5359861c739e955e79d9a303bcbc70fb988958b1). This mode always uses generated speech.

```sh
export OPENSKY_VOICE_CACHE="$(mktemp -d)"
node scripts/voice-agreement.js --whisper vendor/whisper/mac-arm64 > "$OPENSKY_VOICE_CACHE/small.jsonl"
node scripts/voice-agreement.js --whisper vendor/whisper/mac-arm64 "${TURBO:?Set TURBO to the verified local weights}" > "$OPENSKY_VOICE_CACHE/turbo.jsonl"
node scripts/voice-agreement.js "$OPENSKY_VOICE_CACHE/small.jsonl" "$OPENSKY_VOICE_CACHE/turbo.jsonl"
```

A third transcript file tests unanimity. For an independent recognizer, iterate over `paired()` from that script. Pass each `data` buffer as mono 16 kHz signed PCM16 little-endian, without the reference. Return one JSON object per line with zero-based `id`, hexadecimal SHA-256 `hash` of the PCM, recognition time `ms` and `text`. For the Parakeet comparison we replaced runs of whitespace with one space and used `cleanTranscript(text, "auto")` from [the command parser](../app/commands.js). In the aggregate report, `small` precedes the language and typing changes and `tuned` includes them. The model summaries include false actions in `wrong`. The agreement tables break them out as `falseActions`. No audio, per-clip transcripts or additional model weights are stored in the repository.

### Test separate recordings

Keep recordings and references outside the checkout. The optional `OPENSKY_VOICE_SAMPLES` directory holds a `manifest.json` array such as `[{"id":"take-1","say":"Scroll down"}]` and a `pcm/take-1.pcm` file. Give each entry a unique ID using letters, digits, underscores or hyphens. Use raw signed 16-bit little-endian mono PCM at 16 kHz, up to two minutes per file. Only use recordings you have permission to test.

```sh
OPENSKY_VOICE_SAMPLES=/path/to/samples npm run bench:voice -- vendor/whisper/mac-arm64
```

This mode uses the supplied audio unchanged. It prints aggregate word scores, timings and hashes. It never prints the reference or recognized words, even with `OPENSKY_SHOW=1`. The synthetic test can use that flag to print each case or `OPENSKY_VOICE_CACHE` to reuse generated clips from an existing directory.
