# Shadowing

Daily English shadowing practice in the browser, on a phone or a PC. Each day is a guided session of seven steps: understand the script, shadow it without reading, fix the hardest sentences, record yourself, compare, and talk in your own words. The app shows which words were understood.

- **Lessons** are files in `lessons/`, with their MP3s in `audio/`.
- **The speaking check** runs on your device with [tinyasr](https://github.com/dkaraush/tinyasr). Your voice is never uploaded. The first check downloads 34 MB.
- **Progress** is saved in the browser of each device.

There is no server and no build step.

## Run it on your PC

    python3 -m http.server 8000

Open http://localhost:8000. The microphone needs `localhost` or https, so on a phone use the hosted version.

## Host it on GitHub Pages

Settings > Pages > Deploy from a branch > `main`, folder `/ (root)`.

## Add a lesson

1. Put the MP3 in `audio/`. It should contain the script at normal speed, then slowly, then at normal speed. For an MP3 with one reading, add `"takes": ["normal"]` in step 2.
2. Create `lessons/day-21.json`:

       {
        "day": 21,
        "title": "Checking in at a hotel",
        "topic": "travel",
        "talk": "Describe the best hotel you have stayed in.",
        "names": ["Hanoi"],
        "audio": "audio/day-21-hotel.mp3",
        "text": "Good evening. I have a reservation for two nights."
       }

   `names` lists words that should not be checked, such as Vietnamese names. `topic` is `travel` or `work`.
3. Run `npm run align lessons/day-21.json` (needs Node 22 and ffmpeg). It finds the time of each sentence and word, and marks words the checker cannot judge.
4. Commit and push.

## Add a video or page to a day

Edit `lessons/resources.json`. The key is the day number, and `id` is the part after `v=` in a YouTube link:

    "21": [
     {"type": "video", "id": "y47b6-CvG1w", "title": "Video title", "by": "Channel name"},
     {"type": "page", "url": "https://example.com/article", "title": "Article title", "by": "Site name"}
    ]

## What the check can and cannot do

It compares what the recognizer heard with the script, so it finds words a listener would misunderstand. It does not score accent, stress or intonation. It can also guess a word from its context, which is why the Sounds page uses “The word is …”.

## Tests

    npm test

## Licenses

`vendor/tinyasr/` holds the WebAssembly build and English model of tinyasr, Apache 2.0 (see `vendor/tinyasr/LICENSE`), and Silero VAD, MIT. The voices were made with Kokoro.
