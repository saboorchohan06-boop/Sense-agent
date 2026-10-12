# SenseAgent — Module 2 Evaluation Set (`testset.json`)

50 English voice-assistant commands with a gold ("correct") answer for each.
Every LLM is run on the same 50 commands, on the same phone, and scored against these answers.

## Output format every model must produce
```json
{ "intent": "<one of 8 intents>", "slots": { "<name>": "<value>" } }
```

| Intent | Slots |
|---|---|
| call_contact | contact |
| send_message | contact, app (whatsapp \| sms), message |
| set_reminder | title, time, date (today \| tomorrow) |
| set_alarm | time |
| navigate_to | destination |
| open_app | app |
| get_time | — |
| unknown | — |

## Labelling rules (how the gold answers were written)
1. **Label the text the model receives, not what the speaker meant.** The LLM only sees the Whisper transcript. Free-text slots are copied from the text, even if Whisper misheard (T19: "addition", not "medicine"). Catching those is the job of the spoken confirmation step (FE-2.8 / FE-2.9).
2. **Exception, the intent:** if the action is still clearly recoverable despite an ASR error, the gold intent is that action (T06 "Karl Dr. Rana" → call_contact; T29 "Set a lamp" → set_alarm).
3. **contact:** as said, without "my" ("son", "Dr. Rana"). Resolving "son" to a real person is Module 5's job.
4. **time:** 24-hour `HH:MM` ("9 p.m." → "21:00").
5. **date:** only if said ("tomorrow"); otherwise omitted.
6. **app (send_message):** only if said ("whatsapp" / "sms"); otherwise omitted. "Text" alone does not set app.
7. **app (open_app):** canonical lowercase name from a closed list ("what's app" → "whatsapp").
8. **message:** only the content to send, without "saying" / "that".
9. **Missing required detail:** keep the intent, leave the slot out (T08 "Call." → call_contact, no contact). The app will then ask "Who should I call?".
10. **Out of scope** (weather, flashlight, music, cab, general questions, filler) → `unknown`.

## Composition
| Category | Count | Purpose |
|---|---|---|
| clean | 17 | normal, clearly worded commands |
| paraphrase | 13 | same intents, different wording |
| asr_noise | 9 | realistic Whisper mistakes (4 are real errors from recordings on the test phone) |
| tricky | 2 | contain a misleading word (e.g. "call" inside a reminder) |
| missing_slot | 3 | required detail not given |
| out_of_scope | 6 | must be classified `unknown` |

Per intent: call 8 · send_message 9 · set_reminder 8 · set_alarm 5 · navigate_to 5 · open_app 5 · get_time 4 · unknown 6.
`source: "recorded"` (9 items) = exact text Whisper produced from real speech on the Infinix Hot 40i (11–12 Oct 2026).

## Scoring (implemented in the harness)
- **Valid-JSON rate:** output parses and has `intent` + `slots`.
- **Intent accuracy** and **macro intent F1** (over the 8 intents).
- **Slot F1:** per (slot name, value) pair. Values are normalised: lowercase, punctuation removed, extra spaces collapsed. Free-text slots (`message`, `title`, `destination`) count as correct when token-level F1 ≥ 0.5 after removing filler words (my, the, a, an, to, for, that, me).
- **Exact match:** intent correct **and** every gold slot correct **and** no extra slots.
- **Latency** (ms per command, release build) and **peak RAM** (Android Studio Profiler).

Metric choice follows standard intent/slot benchmarks (MASSIVE, FitzGerald et al., 2022: intent accuracy, slot F1, exact match).
