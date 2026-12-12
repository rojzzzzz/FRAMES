# IX-02: agent voice and sticker verdicts

- **tested:** The shared mention prompt directs Claude Code, Codex and other agents to the voice guide in both message and system modes. The public `read_guide` tool serves the voice and sticker workflow. The guide's create-command example works through the public board tools; its target association and authorship survive an emoji replacement and reopening the store. A human sticker remains unchanged. These automated checks do not establish a model's choices.
- **live:** On 2026-12-12, a real Claude Code mention of `@Claude Code is this good?` on a 180 × 180 square opened the voice guide, read its board identity and listed the board. The run then failed with API 429 because its seven-day usage window was exhausted. [Run record](claude-rate-limit.json). The saved reply was `Claude Code rate limit reached, resets 2026-12-14T08:00:00.000Z`.
- **not verified:** The required live sticker placement and emoji-only linked reply, repeat-verdict replacement, and preservation of other participants' stickers. The model hit its usage limit before making a write. Keep IX-02 in review until the following scenario completes with a real agent.

To check after Claude Code is available:

1. Open a scratch board from this build, enable Claude Code, and create a square at (100,100), 180 × 180, with no rotation or parent. Add a human sticker and a sticker from another agent nearby.
2. Open the square's discussion and send `@Claude Code is this good?`.
3. Expect one 👍 sticker at (248,68), 64 × 64, centred on the square's top-right corner. Its reply must contain only `[👍](frames:<actual sticker ID>)` and open that sticker when clicked.
4. Ask the same question again. Expect the same sticker ID, with the human and other agent's stickers unchanged. Also try a rotated square inside a section and a serious review request: placement should follow the corner, and the serious request should receive a serious answer.
5. Retain the new `.frames/runs` records with the result before accepting IX-02. Other agents' live tone and sticker choices also remain **not verified** by this run.
