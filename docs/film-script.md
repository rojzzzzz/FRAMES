# FRAMES / Admit One

**1:45 · 16:9 · 30 fps · English**

A developer gets two emails for one booking. Across campus, the film club has the opposite problem. More people than seats.

## The cut

Timecodes are minutes and seconds. Read the dialogue over screen captures. The students are on a call recorded separately. The two agent voices are readings of their board posts for the film.

### 00:00–00:32 · One booking

| Time | Picture and action | Voice and sound |
| --- | --- | --- |
| 00:00–00:04 | A test email lands. `Film Night · Seat B12`. An identical one pushes it down. Hold both subject lines. | **Two dings**, half a second apart. **Jo** “One seat. Why two emails?” |
| 00:04–00:09 | In the ticketing repo on Windows, Jo types `frames`. Enter. The board opens. Keep the FRAMES mark in shot. | **Jo** “I open FRAMES, our shared whiteboard, right in the project.” Enter kicks off a dry percussion beat. |
| 00:09–00:14 | Discussion. Hold the completed request for four seconds. `@Claude Read this repo. Diagram every path from booking to email.` Send. | **Jo** “Claude, show me who’s sending these.” |
| 00:14–00:21 | Cut from Claude’s `Drawing a diagram…` status to its editable diagram. Frame `Booking API → Mailer` first. Cut wider to reveal `Booking API → Queue → Worker → Mailer`. Same Mailer shape. | **Jo** “Here’s the API sending one. And… the worker sends one too.” A ding at each arrowhead. |
| 00:21–00:27 | Jo drags Mailer right. Both connectors follow. Loop the two paths in Discussion. Send `@Codex Which send should go? Check the retry test.` | **Jo** “I need one email. But if it fails, I still need retries.” |
| 00:27–00:32 | Hold Codex’s reply identifying the worker’s retry test. Cut to Jo removing the direct call in the code editor. The passing test reads `1 email`. | **Jo** “The worker handles retries. Bye, direct send.” Backspace cuts the beat. |

### 00:32–00:59 · Forty people standing

| Time | Picture and action | Voice and sound |
| --- | --- | --- |
| 00:32–00:37 | Match the test’s `1` to the first digit of a mint note, `120 signups`. Cut wider on the Film Club board. A lilac note reads `80 seats`. | **Maya** “A hundred and twenty people signed up!” **Leo** “We have eighty chairs.” |
| 00:37–00:42 | Maya clicks Share. Leo opens the link and picks an icon. Nia joins on her phone. Their icons appear on Maya’s board. | **Nia** “I’m not bringing forty chairs.” A chair scrapes. Beat resumes. |
| 00:42–00:48 | Leo pastes the club’s YouTube link into the `Quad` section. **Open live**. A sprinkler sweeps the lawn. Cut to Nia circling it with the pen on a matching photo. | **Leo** “What about the lawn?” Sprinkler sputter. **Nia** “Front row gets a shower.” |
| 00:48–00:54 | On Maya’s laptop, flash Claude’s **Connectors → Choose** with Google Drive selected. Cut to the linked venue brief. Hold Maya’s request on the card. `@Claude Read this Drive doc. Compare the venues in a table.` | **Maya** “Claude, what did we actually book?” Leave room to read. |
| 00:54–00:59 | Claude’s table shows `Hall · 80 · 6 pm & 8 pm` and `Quad · 150 · 7 pm`. Nia’s comment appears on it. `@Leo We have the hall twice!` | **Nia** “Leo. We have the hall *twice*.” Two taps on the two times. |

### 00:59–01:18 · Give the agents the floor

| Time | Picture and action | Voice and sound |
| --- | --- | --- |
| 00:59–01:04 | Maya sends `@Claude debate @Codex One outdoor screening or two in the hall? Use the table.` Cut to the two debate columns. | **Maya** “Claude, Codex. Make your cases.” Pencil taps, left then right. |
| 01:04–01:12 | Alternate tight shots of attributed posts. Keep each speaker’s icon in frame. Jump through the middle turns. If a post cites the venue table, click its source to bring the numbers back. | **Claude** “One screen. Everyone together. Nobody has to choose a time.” **Codex** “Two shows. Forty spare seats. And a roof.” |
| 01:12–01:18 | Leo votes outside. Nia votes inside. Hold the tie for one second. Maya picks the hall and clicks **End vote**. Hold the winning side and all three icons. | **Leo** “Maya?” Beat drops. A tiny sprinkler hiss. **Maya** “I’m wearing suede.” Click. |

### 01:18–01:45 · Doors open

| Time | Picture and action | Voice and sound |
| --- | --- | --- |
| 01:18–01:24 | Nia asks on `Run of show.md`, `@Claude Add both shows. Doors open 15 minutes before each.` Cut to the revised Markdown on Maya’s laptop. | **Nia** “Two shows it is. Claude, update the plan.” Beat returns at double time. |
| 01:24–01:29 | Leo double-clicks the document, adds his name to `5:45 pm · Doors` and clicks away. Match cut to the rendered line on Nia’s phone. | **Leo** “I’ll take first shift.” **Nia** “Now we have that in writing.” |
| 01:29–01:37 | Maya sends `@Codex Build a shared HTML door counter. Two shows, 80 seats each.` Cut to both laptops pressing **Run** on the card. Jump to doors opening. Leo clicks **+1**. Both early counts flip from 59 to 60. | **Maya** “Codex, make us a door counter.” Lobby chatter comes in. **Leo** “Sixty here.” **Maya** “Same here.” |
| 01:37–01:42 | Back to Jo’s test inbox. One new `Film Night · 8 pm · Seat B12` arrives. Hold for two full seconds. Cut to Jo settling into B12. | **One ding.** Silence where the second should be. **Jo**, whispering, “Perfect.” |
| 01:42–01:45 | Match two diagonally offset board sections to the approved horizontal FRAMES logo on white. Hold the complete lockup for two seconds. | Projector clicks on. Cut to silence. |

## Shoot notes

- **People.** Jo maintains the booking app. Maya hosts the film club board, Leo handles the door, Nia runs the schedule. Play the call as friends interrupting each other. Give the agents distinct, matter-of-fact readings. Let the sprinkler sound land before Maya answers.
- **Picture.** Capture the real UI at 4K for a 1080p edit. Keep the two floating top bars, bottom dock and quiet grid. Cut between a full board and a fixed detail. Match the position of the object across cuts. Use mint for actions and lilac for the alternative. Keep Segoe UI on the board and Consolas in the terminal. Follow [DESIGN.md](../DESIGN.md) and use the [original logo](brand/frames-logo.png) with clear space of at least a quarter of the symbol height. No title cards or feature captions.
- **Rhythm.** Cut on Enter, a connector landing, a vote or a sound from the next scene. Let the audience read the result before moving on. Compress real waits with cuts. Caption speech and significant sounds on a separate track.
- **Agent takes.** Use the host’s configured Claude Code and Codex, named `Claude` and `Codex`. Record their actual output first. The agent lines above are target reads. Aim for 150 words per minute during the exchange. Pick short excerpts from the take and match the voice track to the visible words. If the sides swap, swap the reads and vote for the hall. Keep “Fair point” and source chips only when they actually appear.
- **Developer setup.** Use a demo repo with one direct send and one queued send, a worker retry test and an integration test that drains the queue and counts messages. Confirm the duplicate before recording and the single delivery after Jo’s edit. Use a test inbox. Allow the agents to read the demo repo. Jo makes the code change.
- **Student setup.** Use a second Windows project with sharing configured and three trusted participants. Keep the host running. Use only demo data. Hide the Share URL and account details. Record a short silent sprinkler clip owned by the crew and use its embeddable YouTube link. Stage the matching photo, a linked Google Doc with the two venue rows, and a Markdown plan. Put the hall times in the plan’s source notes so Claude can use them. Give the host’s Claude access to the demo document through its Drive connector. Leave guest connectors off. Check the embed and connector before shooting.
- **Counter pickup.** Use two current supported desktop browsers. Ask Codex to use the card’s shared store with separate counts and a manual increment button per show. Run the card in each view. Stage 59 early arrivals before the pickup. This count is entered by the door team, independent of the booking app.
