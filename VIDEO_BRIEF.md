# Brief: curate optional YouTube videos for Semantic Academy lessons

The lessons already teach everything; videos are an OPTIONAL second explanation. Output one file per bank:
`academy/videos/<bank id>.json` = {"<lesson id>": [ {"id", "kind": "video"|"playlist", "title", "channel",
"minutes", "why"} ]}. Read each lesson (title, key_terms, body) from
`training-ground/banks/<bank>.json` before choosing.

Rules
- 1 to 3 picks per lesson. Prefer ONE excellent pick over three average ones. Zero is fine if nothing fits.
- Short and focused: single videos of 3 to 25 minutes that teach exactly what the lesson teaches. If the best
  material is long, use a playlist of short parts (kind "playlist") instead of one long video.
- Quality sources: official channels (Google, AWS, Microsoft, OWASP, Anthropic, PortSwigger, Fireship,
  3Blue1Brown, StatQuest, Hussein Nasser, ByteByteGo, NetworkChuck, LiveOverflow, Computerphile, freeCodeCamp
  playlists, conference talks, Blender Guru, Ali Abdaal for creator business, etc.). Recent where tech changes
  fast. English, clear audio. No clickbait, no paid-course ads as the main content.
- Find real videos with WebSearch (for example `site:youtube.com <topic>`) and the web-fetch agent. NEVER
  write a video id from memory without verifying it.
- "why": one sentence on exactly what this video adds to the lesson (a visual, a live demo, a walkthrough).
- After writing the file run: `python3 tools/verify_videos.py videos/<bank>.json --fix`. It confirms each video
  exists, records the real title, channel and length, and drops anything missing or over 25 minutes. Then
  re-read the real titles: if a real title does not match the lesson topic, replace the pick and re-run.
- Write only your own videos/<bank>.json files. Scratch: training-ground/drafts/videos_<you>/ (durable; save progress per bank as you go so an interruption loses nothing).
- Reply with per-bank counts: lessons covered, picks verified, picks dropped.
