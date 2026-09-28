// src/lib/site-rules/capture/accumulator.ts
//
// Phase 07.1 — the PERSISTENT, INJECTION-SCOPED turn accumulator.
//
// WHAT CHANGED AND WHY (see `.planning/debug/aichat-app-page-clip-broken.md`):
//   D-45's accumulator lives INSIDE one `runScrollCapture()` call: it clones
//   turns the sweep reveals, then dies with the sweep. That works while
//   scrolling mounts turns. On 2026-08-21 chatgpt.com started server-paginating
//   its app pages, and the full kill chain measured on the live page shows why
//   the sweep can no longer reveal anything there:
//
//     scrollTop= / scrollBy / scrollIntoView / synthetic WheelEvent
//         → offset moves, ZERO new turns mount (trusted-input gate)
//     react-fiber walk for the conversation text
//         → 0 hits: older turns are not client-side at all
//     passive fetch interception
//         → the initial /backend-api/conversation payload is the tail window
//
//   Only REAL user input mounts older turns. claude.ai is the same gate with
//   worse retention: a ~5-turn window that EVICTS while it mounts.
//
//   So completeness cannot come from sweeping. It has to come from KEEPING
//   everything that ever mounts, for as long as the content script lives — the
//   user's own scrolling is the trusted input (D-07.1-5), and this module is
//   what turns "was on screen for a moment" into "is in the clip".
//
// IDENTITY (the part that has to be right, or the clip is silently wrong):
//   Resolution order per mounted element, cheapest and most decisive first —
//     (a) WeakMap element identity. An element we have already tagged IS its
//         entry, whatever its text has since become. This is what keeps a
//         STREAMING assistant turn from forking into an entry per token, and it
//         is the DoS fast path (T-07.1-01): no hashing on the common case.
//     (b) Content key (`turnIdentity.turnContentKey`). No matching entry → a
//         genuinely new turn.
//     (c) Content key matches existing entries → re-mount or genuine duplicate?
//         - Any candidate entry already CLAIMED by a different element that is
//           STILL IN THE DOCUMENT is eliminated outright: two live elements
//           cannot be one turn. That alone settles two identical turns mounted
//           side by side. "Still in the document" is load-bearing since the
//           record path arrived (LIVE-09) — inside one mutation batch a turn is
//           routinely mounted, evicted and mounted again, and excluding a
//           candidate a DEAD element had claimed forks it. Measured: it turned
//           a 24-turn fast scroll into 29 entries.
//         - Otherwise weigh mounted-neighbor context against the accumulated
//           order, under ONE rule applied everywhere (`disambiguate`):
//             CONFIRMED    a mounted neighbour's key matches an accumulated
//                          entry within ADJACENCY_WINDOW of the candidate, on
//                          the matching side → re-mount of that candidate;
//             CONTRADICTED every candidate had comparable neighbour evidence
//                          and none of it matched → a genuine duplicate;
//             INCONCLUSIVE no comparable evidence → collapse into the most
//                          recent candidate (the conservative direction: a bad
//                          merge costs one turn in one clip, a bad fork
//                          duplicates a turn in every later clip on the page).
//         - "Comparable evidence" means the neighbour's key belonged to an
//           entry that existed BEFORE this batch. A neighbour seen for the
//           first time is not evidence — it has no accumulated position to be
//           adjacent to.
//   Neighbours are compared by KEY, never by resolved id, so evidence to the
//   RIGHT is usable in one left-to-right pass — which is what makes chatgpt's
//   PREPENDED chunks resolvable at all, since they have no known left neighbour.
//
//   NEVER `data-testid`, NEVER a window index: both are window-relative on the
//   app pages this exists for (ROADMAP hard constraint, D-07.1-4 adjacent).
//
//   THE HONEST LIMIT: two identical turns that are never co-mounted AND never
//   mount beside an already-known turn are indistinguishable from one turn
//   re-mounting, by construction — there is no evidence left to read. They
//   collapse, and the clip loses one of them. Every other route out of that
//   (window index, testid, DOM position) is measurably WRONG on these pages,
//   which is why this is a limit rather than a bug.
//
// WHERE TURNS COME FROM — TWO SOURCES, ONE ENGINE (LIVE-09):
//   `scan()` reads the LIVE DOM. `ingestRecords()` reads the turns a mutation
//   batch carried. Both hand an ordered run of elements to `ingest()`, which is
//   the single identity + precedence engine; there is exactly one WeakMap, one
//   content-key index and one `disambiguate`, because two identity paths would
//   mean two sets of duplicate and re-mount semantics and that is a worse bug
//   than any it could fix.
//
//   WHY THE SECOND SOURCE EXISTS. `attach()` used to wire the observer as
//   `new Observer(() => { scan(); })`. The callback DISCARDED its
//   MutationRecords and asked the current DOM instead. Observer callbacks
//   arrive as batched microtasks and claude.ai evicts hard, so a turn that
//   mounts and unmounts inside one batch is already gone from the document by
//   the time `scan()` looks — it was in `record.addedNodes` the whole time.
//   The turns were not missed because they never appeared. They appeared, we
//   were notified, and we looked in the wrong place.
//
//   Measured live 2026-08-28 (WINDOWS #15): a SLOW scroll of a 24-turn thread
//   gave 24/24 correctly paired, while a FAST scroll of the same thread gave a
//   5-turn file — the opening answer plus the last four turns, turns 2..19
//   never accumulated, and nothing in the file saying it was partial.
//
//   ADJACENCY IS PER-OBSERVATION. Two elements seen in the same record were
//   observed beside each other, so their DOM order is precedence evidence and
//   their keys are neighbour evidence. Two elements from DIFFERENT records were
//   not, so neither applies. Across records the ONLY adjacency that survives an
//   eviction is `record.previousSibling` / `record.nextSibling`, captured at
//   mutation time; where those resolve to a turn we know, they become an edge,
//   and where they do not, NOTHING is recorded. A guessed edge is precisely the
//   false adjacency that welded a live clip's head to its tail.
//
// WHAT COUNTS AS A TURN (the nesting guard — CR-01):
//   A `turnSelector` match that CONTAINS another match is not a turn, it is a
//   container of turns, and it is rejected before identity is ever computed.
//   The innermost match wins.
//
//   This is a STRUCTURAL rule, not a per-site fix, because the mistake it
//   prevents is one a site config cannot be trusted not to make. Measured on
//   claude.ai: `CLAUDE_CAPTURE_CONFIG.turnSelector` included
//   `.font-claude-message`, the thread WRAPPER. Matching a wrapper is free for
//   `runScrollCapture`, which only consumes the DELTA of a count — it is not
//   free here, where every match is cloned, kept, ordered and RE-INSERTED. A
//   24-turn thread accumulated 44 entries, 20 of them whole-window blocks that
//   sorted ahead of the real turns, and re-insertion left 119 selector matches
//   in the user's page with turn text duplicated.
//
//   The selector was corrected too (`claude.ts`), but the guard is what makes
//   the bug class UNREPRESENTABLE: a future selector author who adds a wrapper
//   back gets it dropped instead of getting a corrupted clip. Rejections are
//   counted and exposed on `stats()` so the guard is observable rather than
//   silently eating elements — if `nestedRejected` starts climbing on a site
//   that used to report zero, that site's markup changed shape.
//
// ORDER (why a topological sort and not an array of insert positions):
//   Pagination is NON-MONOTONIC. The measured mounted set went {8,9,10,16..20},
//   and chatgpt PREPENDS older chunks above the existing window. A batch
//   therefore tells us only the RELATIVE order of the turns it holds, and
//   batches arrive in no useful sequence. Consecutive mounted pairs are
//   recorded as precedence edges and the conversation order is the topological
//   sort of that graph — which reconstructs 1..24 from windows observed in any
//   order, AS LONG AS THEY OVERLAP. A cycle (only reachable through a hash
//   collision) degrades to discovery order for the nodes involved rather than
//   throwing.
//
//   THE OVERLAP PROVISO IS NOT A FOOTNOTE — IT IS THE FAILURE MODE (LIVE-04):
//   when the windows do NOT all overlap the graph is DISCONNECTED, every
//   component root has indegree 0 at once, and the order BETWEEN components is
//   settled by the ready-heap's discovery-id tie-break. On these pages
//   discovery order is roughly REVERSE conversation order, because a clip
//   starts at the bottom of the thread and the user scrolls up.
//
//   Measured on a live claude.ai clip, 2026-08-27: a 5-component graph came out
//   as blocks in reverse order, each block internally correct, User/Claude
//   alternation intact in 22 of 23 adjacencies. Every turn was present and the
//   file read as a complete conversation — while pairing almost every question
//   with a different question's answer. That is strictly worse than a visibly
//   short clip, and nothing in the output said anything was wrong.
//
//   SO THE SORT DOES NOT TRY TO GUESS BETTER. Ordering disconnected components
//   by id, DOM position or timestamp is guessing dressed up as evidence and
//   would only rearrange the same silent scramble. `stats().componentCount`
//   reports the fragmentation instead, and `guided.ts` refuses to call a
//   multi-component graph complete — the honest moves are to OBTAIN the missing
//   edges (keep the user scrolling until the graph connects) or to DECLARE the
//   result incomplete. Connectivity is the real completeness signal; scroll
//   stability was only ever a proxy for it.
//
// COVERAGE IS A DIFFERENT QUESTION FROM ORDER (LIVE-10):
//   Every gate above asks whether the turns we HAVE are ordered from evidence.
//   None of them asks whether we have them all, and nothing in this system
//   knows how many turns the conversation actually contains.
//
//   Measured 2026-08-28: a fast scroll produced a 5-turn file out of a 24-turn
//   thread and satisfied EVERY gate — one component, zero seams, unambiguous —
//   because those five turns do form a clean chain. A false adjacency welded
//   the head to the tail when they were briefly co-mounted mid-scroll.
//
//   A CENSUS is the complete mounted set, which is what `scan()` reads. Two
//   censuses in a row sharing no turn cannot both be adjacent stretches of one
//   thread, so the user scrolled past content nobody ever saw. That boundary is
//   recorded, and an edge joining its two sides is treated as the co-mount it
//   is rather than as observed adjacency — see `stats().jumps` and
//   `crossesJumpBoundary`. It heals: scroll the gap shut and the boundary stops
//   being an adjacency in the emitted order.
//
// BOUNDEDNESS IS THE SECURITY PROPERTY (T-07.1-01, Denial of Service):
//   The page is untrusted and can mutate forever. Every loop here is bounded:
//     - `MAX_TURN_SCAN` caps the elements inspected per batch, and the batch is
//       copied out of the NodeList under that cap, so a page holding 200k
//       matches bounds our ALLOCATION and not merely our processing;
//     - the WeakMap fast path keeps a re-render from re-hashing everything;
//     - `maxEntries` (default `DEFAULT_MAX_ENTRIES`) caps retained turns; on
//       reaching it the accumulator DISCONNECTS its observer and reports
//       `isSaturated()` instead of growing without limit;
//     - `maxEdges` (default `DEFAULT_MAX_EDGES`) caps the PRECEDENCE-EDGE set
//       (WR-02). Entries used to saturate while edges did not: each scan can
//       record up to `MAX_TURN_SCAN - 1` edges, every new edge invalidates the
//       cached order, and `computeOrder()` is O(V + E) behind the next read —
//       so a page that keeps REORDERING its turns drove `successors` toward
//       O(maxEntries²) ≈ 25M entries with an O(E) sort behind every
//       `entries()` / `reinsert()` / completeness sample.
//
//       Past the cap, edges are DROPPED, never turns. Kahn's algorithm treats a
//       node with no surviving constraint as ready, so the order degrades
//       toward discovery order for the unconstrained nodes — the same failure
//       mode as a disjoint, unbridged block. This note used to call that
//       "graceful" and say the sort "already handles" it; LIVE-04 measured what
//       it actually produces (see ORDER above) and it is a silent scramble, not
//       a graceful degradation. Dropping edges is still the right trade against
//       a hang or a missing turn — a dropped constraint at least SHOWS UP, in
//       `componentCount` and in `edgesSaturated`, and the guided flow will not
//       call the result complete;
//     - the observer is scoped to the conversation container, not the document,
//       whenever the site config names one.
//
// TAMPERING (T-07.1-02): the ONLY nodes this file ever inserts or removes are
// its own. `reinsert()` adds `cloneNode(true)` copies of page content we
// already held, each marked `RECOVERED_TURN_ATTR`; `removeReinserted()` deletes
// exactly the nodes carrying that marker and nothing else. A live page node is
// never removed, moved or replaced — the page is the user's and is
// React-controlled. No markup is assembled from strings and no dynamic code
// evaluation of any kind occurs in this file.
//
// LEAVE THE PAGE AS WE FOUND IT (WR-03): the recovered clones exist only so
// that `serializeDom()` sees the whole thread. Nothing used to take them out
// again, so after a clip the user's own `chatgpt.com/c/<id>` tab showed
// duplicated turns until they reloaded — and the injected nodes changed the
// container's `scrollHeight`, so the scroll range a SECOND clip measured was
// not the page's own. `withReinserted()` is the paired API: it inserts, runs
// the caller's extraction, and removes in a `finally`, so the clones go away on
// the throwing path too. Callers that cannot use it must pair `reinsert()` with
// `removeReinserted()` themselves.
//
// TESTABILITY: the document is injected through `TurnAccumulatorEnv`, and
// `scan()` is public, so the whole identity/order engine runs deterministically
// against a synthetic paginating fixture without waiting on real mutation
// delivery.

import {
  RECOVERED_TURN_ATTR,
  normalizeTurnText,
  turnContentKey,
  type TurnRoleSelectors,
} from './turnIdentity';

/**
 * The slice of a site capture config the accumulator needs.
 * `ScrollCaptureConfig` satisfies this structurally.
 */
export interface TurnAccumulatorConfig {
  /** Selector whose matches ARE the mounted turns. */
  readonly turnSelector: string;
  /** Preferred observe roots, most specific first. */
  readonly containerSelectors?: readonly string[];
  /** How this site marks user vs assistant turns. */
  readonly roleSelectors?: TurnRoleSelectors;
  /** Retained-turn cap; defaults to DEFAULT_MAX_ENTRIES. */
  readonly maxEntries?: number;
  /** Precedence-edge cap; defaults to DEFAULT_MAX_EDGES. See WR-02 above. */
  readonly maxEdges?: number;
}

export interface TurnAccumulatorEnv {
  readonly doc: Document;
}

/**
 * The slice of a `MutationRecord` the accumulator reads (LIVE-09).
 *
 * Structural, not nominal, for two reasons. A real `MutationRecord` satisfies
 * it, so the observer callback hands its argument straight through. And a test
 * can hand over a plain object, which is what makes the mount-then-evict case
 * reproducible without racing a real observer's microtask delivery.
 *
 * `previousSibling` / `nextSibling` are adjacency captured AT MUTATION TIME —
 * the only adjacency evidence that survives an eviction, and the reason this
 * type carries more than `addedNodes`.
 */
export interface TurnMutationRecord {
  readonly addedNodes: ArrayLike<Node>;
  readonly previousSibling?: Node | null;
  readonly nextSibling?: Node | null;
}

export interface AccumulatedTurn {
  /** Discovery-order id. Stable for the life of the accumulator. */
  readonly id: number;
  /** Content key at the last observation. */
  readonly key: string;
  /** Whitespace-normalized text at the last observation. */
  readonly text: string;
  /** Deep clone of the turn as last seen. Never a live node. */
  readonly clone: Element;
}

/**
 * Observability surface. Everything here is a COUNTER or a FLAG — no element
 * references escape, so reading stats cannot keep page nodes alive.
 */
export interface TurnAccumulatorStats {
  /** Distinct turns retained. Same number as `size()`. */
  readonly entries: number;
  /**
   * Cumulative count of selector matches dropped for containing another match
   * (see the nesting guard in the file header). A healthy per-site config
   * reports 0 forever; anything else means the selector names a container.
   */
  readonly nestedRejected: number;
  /** Precedence edges currently recorded. Bounded by `maxEdges` (WR-02). */
  readonly edges: number;
  /** True once `maxEntries` was hit and observation stopped. */
  readonly saturated: boolean;
  /**
   * True once `maxEdges` was hit. ORDER has begun degrading toward discovery
   * order for the turns whose constraints were dropped; every turn is still
   * retained and every turn is still re-inserted.
   */
  readonly edgesSaturated: boolean;
  /**
   * Weakly-connected components of the precedence graph over the entries this
   * accumulator would emit right now. 0 when empty, 1 for a fully-observed
   * conversation, N for N unbridged blocks.
   *
   * WHY THIS IS THE COMPLETENESS SIGNAL (LIVE-04): the ORDER note above says
   * the topological sort reconstructs the conversation "as long as they
   * overlap". This number is that proviso, measured. One component means every
   * adjacency in the emitted order was actually OBSERVED. More than one means
   * the order BETWEEN components rests on nothing but the discovery-id
   * tie-break — which is roughly REVERSE conversation order on these pages,
   * because a clip starts at the bottom of the thread and the user scrolls up.
   *
   * The 2026-08-27 live clip emitted a 5-component graph as though it were a
   * conversation: 24 turns, all present, internally-correct blocks in reverse
   * order, User/Claude alternation intact in 22 of 23 places. It read as
   * complete and paired almost every question with a different question's
   * answer. Scroll position said "at the top and stable" throughout, because
   * scroll stability was only ever a PROXY for the property that matters.
   *
   * This is exposed rather than acted on here: the accumulator's job is to say
   * what it can justify, and the guided flow's job is to decide what to do
   * about it (`guided.ts`, clause 0b).
   */
  readonly componentCount: number;
  /**
   * How many ADJACENT PAIRS in the emitted order are not backed by an observed
   * edge — i.e. how many junctions in the output are a guess.
   *
   * WHY `componentCount` IS NOT ENOUGH (measured 2026-08-28). Weak connectivity
   * was the first gate this module shipped, and it does not work: it asks
   * whether the graph is in one piece, when the property that matters is
   * whether the graph pins down a TOTAL order. Those differ. Observe `U2 → A3`
   * and then `U1 → A3` — as happens whenever a later pair is seen before an
   * earlier one, which is every upward scroll — and the undirected view is one
   * component, so `componentCount === 1`. But `U1` and `U2` are both roots,
   * their relative order is decided by the discovery-id tie-break, and the
   * emitted order is `U2, U1, A3` when the truth is `U1, U2, A3`.
   *
   * Reproduced exactly that way before this field existed: `componentCount = 1`
   * with a demonstrably wrong order. The live symptom was a clip whose head was
   * correctly ordered (those windows overlapped) while its middle was not, with
   * the gate never firing because the graph was, technically, connected.
   *
   * Zero means every step in the emitted order was OBSERVED — the order is a
   * reconstruction rather than a guess. Anything above zero counts the seams.
   *
   * A JUMP BOUNDARY IS A SEAM TOO (LIVE-10). An edge is only evidence if the
   * two turns were genuinely beside each other; an edge recorded across a
   * boundary we know content was skipped over is a false adjacency wearing an
   * edge's clothes. Those junctions are counted here as well, which is why the
   * welded head+tail clip below no longer reads as complete. `jumps` keeps the
   * two causes distinguishable.
   */
  readonly unjustifiedJunctions: number;
  /**
   * How many DISCONTINUITIES were observed — consecutive DOM censuses sharing
   * no turn at all (LIVE-10).
   *
   * Measured 2026-08-28: a fast scroll of a 24-turn claude.ai thread produced a
   * 5-turn file — the opening answer plus the last four turns — and every
   * completeness gate passed, correctly by its own definition. Those five turns
   * DO form a clean chain: one component, zero seams, unambiguous. A false
   * adjacency welded the head to the tail when they were briefly co-mounted
   * mid-scroll, and nothing in the system knew how many turns the conversation
   * actually had.
   *
   * A census is the complete mounted set. Two of them sharing no turn cannot
   * both be adjacent stretches of the same thread, so the user scrolled past
   * content nobody ever saw. That is the COVERAGE signal the other three fields
   * cannot supply: they all ask whether the turns we HAVE are ordered from
   * evidence, and none of them asks whether we have them all.
   *
   * MONOTONIC — this counts discontinuities detected, not unresolved ones. The
   * SEAM a jump creates does heal: once the user scrolls back over the gap, the
   * boundary stops being an adjacency in the emitted order and drops out of
   * `unjustifiedJunctions`. Holding is never a dead end.
   *
   * Only `scan()` can raise it. A mutation batch is a DELTA, not a census —
   * consecutive deltas legitimately share no turn during a perfectly contiguous
   * slow scroll, and treating one as a discontinuity would hold every
   * well-behaved clip for ever.
   */
  readonly jumps: number;
  /**
   * True when the emitted order is NOT the only order the observed edges
   * allow — i.e. Kahn had a choice at some step and the discovery-id tie-break
   * made it. See the ambiguity note in `computeOrder`.
   *
   * This is THE completeness signal. `componentCount` and
   * `unjustifiedJunctions` are both weaker: a live clip satisfied both and was
   * still scrambled, because 32 edges over 24 turns admit several valid orders
   * and every step of the wrong one was still edge-backed.
   */
  readonly orderAmbiguous: boolean;
}

export interface TurnAccumulator {
  /** Attach the observer and take a first census. Idempotent. */
  start(): void;
  /** Detach the observer. Accumulated turns are kept. Idempotent. */
  stop(): void;
  /** Distinct turns seen so far — the live counter plan 02's banner reads. */
  size(): number;
  /** Accumulated turns in reconstructed conversation order. */
  entries(): readonly AccumulatedTurn[];
  /** Census the DOM now. Returns `size()`. Safe to call at any time. */
  scan(): number;
  /**
   * Census the turns carried by a batch of mutation records (LIVE-09).
   *
   * This is the path that catches a turn which mounted and was evicted again
   * before the observer callback ran: `scan()` asks the CURRENT DOM and finds
   * nothing, while the element is still sitting in `record.addedNodes`.
   *
   * ADDITIVE. `scan()` is unchanged and still runs on every batch; this only
   * adds the turns the DOM no longer holds. Returns `size()`.
   */
  ingestRecords(records: ArrayLike<TurnMutationRecord>): number;
  /**
   * Declare the next re-insertion PARTIAL, in the file itself (LIVE-11).
   *
   * `reinsert()` puts one paragraph carrying `text` above the recovered thread,
   * marked with `RECOVERED_TURN_ATTR` like every other node capture inserts —
   * so it is serialized with the turns, and it leaves with them.
   *
   * WHY THE FILE AND NOT ONLY THE BANNER. The banner is gone seconds after the
   * clip; the file is what the user has next week. A partial that says nothing
   * inside itself is indistinguishable from a complete conversation, which is
   * the exact failure this whole phase exists to eliminate.
   *
   * `null` clears it. The caller owns the lifetime — a declaration must never
   * be inherited by a later clip on the same page, or "explicit" decays into
   * "explicit once, then stamped on everything".
   */
  setPartialNotice(text: string | null): void;
  /** Put every accumulated turn the page has unmounted back into `doc`. */
  reinsert(doc?: Document): number;
  /**
   * Take our own recovered clones back out of `doc`, leaving the page as we
   * found it (WR-03). Removes exactly the nodes carrying `RECOVERED_TURN_ATTR`
   * — including any the D-45 sweep left behind, which share the marker — and
   * never a live page node. Returns how many were removed.
   */
  removeReinserted(doc?: Document): number;
  /**
   * `reinsert()` → `run()` → `removeReinserted()`, with the removal in a
   * `finally`. This is the API a clip should use: the clones have to be in the
   * DOM while serialization reads it and must be gone afterwards, on the
   * failure path as much as the happy one.
   */
  withReinserted<T>(run: () => T | Promise<T>, doc?: Document): Promise<T>;
  /** Subscribe to size changes. Returns an unsubscribe function. */
  onChange(cb: (size: number) => void): () => void;
  /** True once `maxEntries` was hit and observation stopped. */
  isSaturated(): boolean;
  isRunning(): boolean;
  /** Counters for the guards that would otherwise fail silently. */
  stats(): TurnAccumulatorStats;
}

/**
 * Retained-turn ceiling. A 24-turn conversation is the benchmark corpus; the
 * longest plausible real thread is in the hundreds. 5000 is far above any
 * honest conversation and far below "unbounded memory on a hostile page".
 */
export const DEFAULT_MAX_ENTRIES = 5000;

/**
 * Precedence-edge ceiling (WR-02).
 *
 * An honest 24-turn thread records ~23 edges; a heavily re-windowed 500-turn
 * thread stays in the low thousands, because an edge is only recorded once per
 * ORDERED PAIR. 50k is far above any real conversation and far below the
 * O(maxEntries²) ≈ 25M a page that reorders its turns forever would otherwise
 * reach — and O(50k) is a sort we can afford behind every read.
 */
export const DEFAULT_MAX_EDGES = 50_000;

/** Elements inspected per mutation batch. Bounds one batch's worst case. */
const MAX_TURN_SCAN = 2000;

/**
 * Selector matches examined before we stop looking for un-recovered ones.
 *
 * Higher than `MAX_TURN_SCAN` because our own recovered clones are skipped and
 * would otherwise eat the budget on a page that has already been clipped once,
 * but still a hard bound — the NodeList is never copied wholesale.
 */
const MAX_TURN_INSPECT = MAX_TURN_SCAN * 2;

/**
 * Mutation records examined per observer callback (T-07.1-35).
 *
 * A page that mutates continuously can deliver an unbounded batch, and each
 * record costs at least a `nodeType` read even when it adds nothing. The node
 * budget below bounds the DOM work; this bounds the per-record overhead that
 * budget cannot see.
 */
const MAX_MUTATION_RECORDS = 2000;

/**
 * Jump boundaries retained (LIVE-10, T-07.1-35).
 *
 * Each boundary holds the id sets on either side of a discontinuity, so the
 * memory is bounded by this times the census size. A page that thrashes its
 * mounted set can manufacture discontinuities without limit; past this cap the
 * boundary is not retained, which costs precision in the junction count and
 * never costs a turn. `jumps` still counts it, so the discontinuity is never
 * silently forgotten.
 */
const MAX_JUMP_BOUNDARIES = 64;

/**
 * How far from a candidate entry a mounted neighbor may sit and still count as
 * confirming a re-mount. See `disambiguate`.
 */
const ADJACENCY_WINDOW = 3;

function safeQueryAll(doc: Document | Element, selector: string): Element[] {
  try {
    return Array.from(doc.querySelectorAll(selector));
  } catch {
    return []; // a malformed selector must never break a clip
  }
}

/**
 * The static NodeList, NOT copied into an array.
 *
 * `safeQueryAll` materialises every match before any cap can be applied, which
 * bounds processing but not allocation (WR-02). Callers that only need a capped
 * prefix take the list and index it.
 */
function safeQueryList(
  doc: Document | Element,
  selector: string,
): ArrayLike<Element> | null {
  try {
    return doc.querySelectorAll(selector);
  } catch {
    return null; // a malformed selector must never break a clip
  }
}

function safeQuery(doc: Document | Element, selector: string): Element | null {
  try {
    return doc.querySelector(selector);
  } catch {
    return null;
  }
}

function safeMatches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false; // a malformed selector must never break a clip
  }
}

/** `Node.ELEMENT_NODE`, without depending on the constant being reachable. */
const ELEMENT_NODE = 1;

/**
 * Is this element still in a document?
 *
 * Load-bearing for the "two LIVE elements can never be one turn" rule (see
 * `disambiguate`). A DOM census only ever sees live elements, so the rule used
 * to need no such test. A mutation batch does not: a fast scroll mounts and
 * evicts several windows before the callback runs, so two elements in one batch
 * are routinely the same turn mounted twice, with the first long gone by the
 * time the second appears.
 *
 * Measured while building the fast-scroll harness: excluding a candidate that
 * a DEAD element had claimed forked every window-overlap turn, turning a
 * 24-turn thread into 29 entries. A fork is the expensive direction — it
 * duplicates a turn in this clip AND in every later clip on the page, because
 * the accumulator lives as long as the injection.
 */
function isLiveElement(el: Element | undefined): boolean {
  if (!el) return false;
  try {
    return el.isConnected === true;
  } catch {
    return false; // a hostile node that throws on a property read is not evidence
  }
}

/** Binary min-heap over entry ids — Kahn's ready set, without an O(n²) scan. */
class MinHeap {
  private readonly items: number[] = [];

  get size(): number {
    return this.items.length;
  }

  push(value: number): void {
    const items = this.items;
    items.push(value);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent]! <= items[i]!) break;
      [items[parent], items[i]] = [items[i]!, items[parent]!];
      i = parent;
    }
  }

  pop(): number | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0 && last !== undefined) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && items[left]! < items[smallest]!) smallest = left;
        if (right < items.length && items[right]! < items[smallest]!) smallest = right;
        if (smallest === i) break;
        [items[smallest], items[i]] = [items[i]!, items[smallest]!];
        i = smallest;
      }
    }
    return top;
  }
}

interface MutableEntry {
  readonly id: number;
  key: string;
  text: string;
  clone: Element;
}

/**
 * Create a persistent turn accumulator for one page.
 *
 * Nothing happens until `start()` (or `scan()`) is called — constructing this
 * touches no globals, so importing the module from the content script stays
 * side-effect free (Pitfall 8).
 */
export function createTurnAccumulator(
  config: TurnAccumulatorConfig,
  env: TurnAccumulatorEnv = { doc: document },
): TurnAccumulator {
  const maxEntries = Math.max(1, config.maxEntries ?? DEFAULT_MAX_ENTRIES);
  const maxEdges = Math.max(0, config.maxEdges ?? DEFAULT_MAX_EDGES);
  const roleSelectors = config.roleSelectors;

  const entries = new Map<number, MutableEntry>();
  const byKey = new Map<string, number[]>();
  const tagged = new WeakMap<Element, number>();
  /** id → ids that must come AFTER it (observed consecutive-mounted pairs). */
  const successors = new Map<number, Set<number>>();
  const listeners = new Set<(size: number) => void>();

  let nextId = 0;
  let cachedOrder: number[] | null = null;
  /** Cached alongside `cachedOrder`, invalidated by exactly the same events. */
  let cachedComponentCount: number | null = null;
  let cachedUnjustifiedJunctions: number | null = null;
  let cachedOrderAmbiguous: boolean | null = null;
  let saturated = false;
  let nestedRejected = 0;
  let edgeCount = 0;
  let edgesSaturated = false;
  let running = false;
  let observer: MutationObserver | null = null;
  let observeRoot: Node | null = null;
  /**
   * The entry ids the last NON-EMPTY census resolved (LIVE-10). An empty census
   * is not evidence of anything — claude evicts to nothing mid-navigation — so
   * it neither replaces this nor counts as a discontinuity.
   */
  let lastCensus: Set<number> | null = null;
  /** Discontinuities detected. Monotonic; see `TurnAccumulatorStats.jumps`. */
  let jumps = 0;
  /** Partial declaration for the NEXT re-insertion; see `setPartialNotice`. */
  let partialNotice: string | null = null;
  /** The id sets on either side of each retained discontinuity. */
  const jumpBoundaries: { before: Set<number>; after: Set<number> }[] = [];

  const keyOf = (id: number): string | undefined => entries.get(id)?.key;

  function indexEntryKey(id: number, key: string): void {
    const bucket = byKey.get(key);
    if (bucket) bucket.push(id);
    else byKey.set(key, [id]);
  }

  function unindexEntryKey(id: number, key: string): void {
    const bucket = byKey.get(key);
    if (!bucket) return;
    const at = bucket.indexOf(id);
    if (at >= 0) bucket.splice(at, 1);
    if (bucket.length === 0) byKey.delete(key);
  }

  /**
   * Record "`from` was mounted immediately before `to`".
   *
   * Past `maxEdges` the edge is dropped rather than stored (WR-02). Dropping a
   * CONSTRAINT is safe in a way that dropping a turn would not be: `computeOrder`
   * treats an unconstrained node as ready and emits it in discovery order, which
   * is the same path an unbridged block already takes. Nothing throws, and no
   * turn leaves the accumulator.
   */
  function addEdge(from: number, to: number): void {
    if (from === to) return;
    const set = successors.get(from);
    if (set?.has(to)) return;
    if (edgeCount >= maxEdges) {
      edgesSaturated = true;
      return;
    }
    if (set) set.add(to);
    else successors.set(from, new Set([to]));
    edgeCount += 1;
    invalidateOrder();
  }

  /**
   * A new turn or a new constraint changes BOTH derived views of the graph.
   * They are invalidated together so a stale component count can never report
   * "connected" while an unbridged block sits in the entry set.
   */
  function invalidateOrder(): void {
    cachedOrder = null;
    cachedComponentCount = null;
    cachedUnjustifiedJunctions = null;
    cachedOrderAmbiguous = null;
  }

  /**
   * Conversation order = topological sort of the observed precedence edges,
   * ties broken by discovery order (smallest id first).
   *
   * Nodes left over after Kahn's algorithm are in a cycle — only reachable via
   * a content-hash collision that made A precede B and B precede A. They are
   * appended in discovery order rather than dropped: a slightly wrong ORDER is
   * a far better failure than a missing turn.
   */
  function computeOrder(): number[] {
    const ids = Array.from(entries.keys());
    const indegree = new Map<number, number>();
    for (const id of ids) indegree.set(id, 0);
    for (const [from, tos] of successors) {
      if (!indegree.has(from)) continue;
      for (const to of tos) {
        const current = indegree.get(to);
        if (current !== undefined) indegree.set(to, current + 1);
      }
    }

    const ready = new MinHeap();
    for (const id of ids) if (indegree.get(id) === 0) ready.push(id);

    // ORDER AMBIGUITY (LIVE-07, measured 2026-08-28).
    //
    // A topological order is UNIQUE if and only if exactly one node has
    // in-degree zero at every step. The moment two are ready together, the
    // heap's discovery-id tie-break picks one — and that choice is invented
    // information, not evidence.
    //
    // This is the criterion two earlier gates were groping for and missed.
    // Connectivity asks "is the graph in one piece"; the junction count asks
    // "is every emitted step backed by an edge". A live claude.ai clip
    // satisfied BOTH and still came out scrambled: 24 turns, one component,
    // zero unjustified junctions — and 32 edges where a 24-node chain needs
    // 23. The nine extra edges are false ADJACENCIES (claude's evicting window
    // mounts turns with holes, so two DOM neighbours that are not conversation
    // neighbours get an edge). They make the graph branch, so several valid
    // orders exist; Kahn walked one, every consecutive pair genuinely had an
    // edge, and the answer was still wrong.
    //
    // Uniqueness catches all three failures at once, and it does NOT fire on
    // the benign case: a false edge 1->5 alongside the true chain 1->2->3->4->5
    // leaves 5 with in-degree 1 until 4 is emitted, so exactly one node is ever
    // ready and the order stays forced.
    let ambiguous = false;

    const out: number[] = [];
    const emitted = new Set<number>();
    while (ready.size > 0) {
      if (ready.size > 1) ambiguous = true;
      const id = ready.pop()!;
      out.push(id);
      emitted.add(id);
      const tos = successors.get(id);
      if (!tos) continue;
      for (const to of tos) {
        const current = indegree.get(to);
        if (current === undefined) continue;
        const next = current - 1;
        indegree.set(to, next);
        if (next === 0) ready.push(to);
      }
    }

    if (out.length < ids.length) {
      // Nodes left in a cycle. Their order is discovery order, which is by
      // definition not derived from the edges — ambiguous, whatever the walk
      // above found.
      ambiguous = true;
      for (const id of ids.sort((a, b) => a - b)) {
        if (!emitted.has(id)) out.push(id);
      }
    }
    cachedOrderAmbiguous = ambiguous;
    return out;
  }

  function orderOf(): number[] {
    if (cachedOrder === null) cachedOrder = computeOrder();
    return cachedOrder;
  }

  /**
   * How many weakly-connected components the precedence graph has (LIVE-04).
   *
   * The UNDIRECTED view: direction is what the topological sort consumes, but
   * the question here is only "was this adjacency ever observed at all", and an
   * observed pair connects its turns whichever way round it was seen.
   *
   * Union-find with union-by-rank and PATH HALVING. The halving loop is
   * iterative on purpose — the recursive formulation of path compression
   * recurses once per link, and a page that mounted thousands of turns in one
   * chain would blow the stack on a purely observational read (T-07.1-33).
   *
   * BOUNDED like everything else in this module: it visits each entry once
   * (`maxEntries`) and each recorded edge once (`maxEdges`), touches no DOM,
   * and allocates two maps the size of the entry set. It runs behind the same
   * cache as the order, so a completeness sample every 250ms does not recompute
   * it while nothing is changing.
   */
  function computeComponentCount(): number {
    const ids = Array.from(entries.keys());
    if (ids.length === 0) return 0;

    const parent = new Map<number, number>();
    const rank = new Map<number, number>();
    for (const id of ids) {
      parent.set(id, id);
      rank.set(id, 0);
    }

    const find = (start: number): number => {
      let node = start;
      for (;;) {
        const up = parent.get(node)!;
        if (up === node) return node;
        const grandparent = parent.get(up)!;
        parent.set(node, grandparent);
        node = grandparent;
      }
    };

    // Every turn starts as its own component; each edge that joins two distinct
    // ones removes exactly one.
    let components = ids.length;
    for (const [from, tos] of successors) {
      if (!parent.has(from)) continue;
      for (const to of tos) {
        if (!parent.has(to)) continue;
        const a = find(from);
        const b = find(to);
        if (a === b) continue;
        const rankA = rank.get(a)!;
        const rankB = rank.get(b)!;
        if (rankA < rankB) {
          parent.set(a, b);
        } else if (rankA > rankB) {
          parent.set(b, a);
        } else {
          parent.set(b, a);
          rank.set(a, rankA + 1);
        }
        components -= 1;
      }
    }
    return components;
  }

  function componentCountOf(): number {
    if (cachedComponentCount === null) {
      cachedComponentCount = computeComponentCount();
    }
    return cachedComponentCount;
  }

  /**
   * Count the seams in the emitted order: adjacent pairs with no observed edge
   * between them. See `TurnAccumulatorStats.unjustifiedJunctions` for why this
   * supersedes `componentCount` as the completeness signal.
   *
   * Bounded by the order length, which is bounded by `maxEntries`.
   */
  /**
   * Does this adjacency step over a boundary we know content was skipped
   * across (LIVE-10)?
   *
   * The two sides of a discontinuity are, by construction, stretches of the
   * conversation with unseen turns between them. An edge joining them was
   * recorded from a momentary CO-MOUNT — claude's window holding the head and
   * the tail at once, with everything between it evicted — and a co-mount is
   * not adjacency. Live, exactly one such edge welded a 5-turn fragment into
   * something that read as a whole conversation.
   *
   * Direction is not read: a false adjacency is false whichever way round the
   * two turns were observed.
   */
  function crossesJumpBoundary(from: number, to: number): boolean {
    for (const boundary of jumpBoundaries) {
      if (boundary.before.has(from) && boundary.after.has(to)) return true;
      if (boundary.after.has(from) && boundary.before.has(to)) return true;
    }
    return false;
  }

  function computeUnjustifiedJunctions(): number {
    const ordered = orderOf();
    if (ordered.length < 2) return 0;
    let seams = 0;
    for (let i = 0; i + 1 < ordered.length; i += 1) {
      const from = ordered[i]!;
      const to = ordered[i + 1]!;
      if (!successors.get(from)?.has(to)) {
        seams += 1;
        continue;
      }
      // Edge-backed, but the edge spans a jump — so it is a co-mount, not an
      // adjacency. Counting it here is what HEALS: once the user scrolls back
      // over the gap, the two turns stop being adjacent in the emitted order
      // and this stops firing.
      if (crossesJumpBoundary(from, to)) seams += 1;
    }
    return seams;
  }

  function orderAmbiguousOf(): boolean {
    if (cachedOrderAmbiguous === null) orderOf(); // computeOrder sets it
    return cachedOrderAmbiguous ?? false;
  }

  function unjustifiedJunctionsOf(): number {
    if (cachedUnjustifiedJunctions === null) {
      cachedUnjustifiedJunctions = computeUnjustifiedJunctions();
    }
    return cachedUnjustifiedJunctions;
  }

  function notify(): void {
    const size = entries.size;
    for (const listener of listeners) {
      try {
        listener(size);
      } catch {
        /* a bad subscriber must never break capture */
      }
    }
  }

  function saturate(): void {
    if (saturated) return;
    saturated = true;
    detach();
  }

  function createEntry(el: Element, key: string, text: string): number | null {
    if (entries.size >= maxEntries) {
      saturate();
      return null;
    }
    const id = nextId;
    nextId += 1;
    entries.set(id, { id, key, text, clone: el.cloneNode(true) as Element });
    indexEntryKey(id, key);
    invalidateOrder();
    return id;
  }

  /**
   * Refresh an entry from the element that currently represents it.
   * Called on re-mount and on in-place edits (streaming answers), so the clone
   * that ends up in the clip is the LAST state the turn was seen in.
   */
  function refreshEntry(id: number, el: Element, key: string, text: string): void {
    const entry = entries.get(id);
    if (!entry) return;
    if (entry.key !== key) {
      unindexEntryKey(id, entry.key);
      entry.key = key;
      indexEntryKey(id, key);
    }
    entry.text = text;
    entry.clone = el.cloneNode(true) as Element;
  }

  /**
   * Decide whether a mounted element carrying a known content key is a RE-MOUNT
   * of one of the entries with that key, or a genuine second turn that happens
   * to say the same thing.
   *
   * The caller has already eliminated every candidate CLAIMED by another live
   * element in this batch — two live elements can never be one turn, which
   * settles two identical turns mounted side by side without any of the below.
   * What is left is the hard case: the first "yes" is not on the page when the
   * second one mounts, so the only evidence is what sits AROUND each of them.
   *
   * ONE RULE, applied everywhere:
   *
   *   CONFIRMED    — a mounted neighbor's key equals the key of an accumulated
   *                  entry within ADJACENCY_WINDOW of the candidate, on the
   *                  matching side → re-mount of that candidate.
   *   CONTRADICTED — every candidate had a comparable accumulated neighbor and
   *                  not one of them matched → a genuine duplicate; the caller
   *                  creates a new entry, whose place in the conversation comes
   *                  from the precedence edges this batch is about to record.
   *   INCONCLUSIVE — no comparable neighbor evidence at all: the element is
   *                  alone in its batch, or the candidate sits at an end of the
   *                  accumulated order with nothing beside it → collapse into
   *                  the most recently discovered candidate.
   *
   * A mounted neighbor is EVIDENCE only if we had already accumulated a turn
   * with its key BEFORE this batch. A neighbor we are seeing for the first time
   * says nothing about where the candidate belongs — and treating it as
   * contradiction is a real bug, not a theoretical one: chatgpt's gap-filling
   * chunk mounts {10,11,12,13,14,15,16} where only 10 and 16 were known, so
   * turn 10's brand-new right-hand neighbour would have "contradicted" turn 10
   * into a second copy of itself.
   *
   * Collapsing is the conservative default on purpose. A wrongly merged pair
   * costs one turn out of a clip the user can re-take; a wrongly forked entry
   * duplicates a turn in this clip AND in every later clip on the same page,
   * because the accumulator lives as long as the injection.
   *
   * ONCE `edgesSaturated` IS SET, CONTRADICTION IS DISABLED (WR-02). The
   * CONTRADICTED verdict is derived entirely from the accumulated ORDER — it
   * means "this candidate has accumulated neighbours and none of them is the
   * one beside me". Past the edge cap we have deliberately stopped maintaining
   * that order, so `snapshot[pos ± d]` is no longer the candidate's real
   * neighbour and every comparison reads as a mismatch. Measured: capping edges
   * without this turned a 24-turn thread into 31 entries — the edge bound would
   * have traded a DoS ceiling for duplicated turns in every later clip, which is
   * the more expensive of the two failures. CONFIRMED still stands (a positive
   * key match at a nearby position is real evidence either way); only the
   * inference from ABSENCE is withdrawn.
   *
   * Neighbors are compared by KEY, never by resolved id. That is what makes the
   * evidence to the RIGHT of an element usable in a single left-to-right pass —
   * the next element has not been resolved yet, but its key is already known —
   * and the right-hand evidence is exactly what chatgpt's PREPENDED older
   * chunks depend on, since they have no known neighbor to their left at all.
   *
   * ADJACENCY_WINDOW is not 1 because real windows have holes: the measured
   * mounted set was {8,9,10,16..20}, so the element sitting after turn 10 in
   * the DOM was turn 16 — five entries away in conversation order.
   *
   * Nothing here reads a `data-testid`, a window index, or a React internal
   * (ROADMAP hard constraint, D-07.1-4).
   *
   * THE CALLER SUPPLIES THE NEIGHBOUR KEYS rather than an index into a mounted
   * array (LIVE-09). There is now more than one source of candidates — the live
   * DOM and a batch of mutation records — and only the caller knows whether the
   * element beside this one was ever actually beside it. Two elements from
   * DIFFERENT records were never observed adjacent, so their keys are not
   * evidence and the caller passes `null`. There is still exactly ONE
   * disambiguation rule; only the question of what counts as a neighbour moved
   * to where the answer is known.
   */
  function disambiguate(
    prevRaw: string | null,
    nextRaw: string | null,
    candidates: readonly number[],
    snapshot: readonly number[],
    positionOf: ReadonlyMap<number, number>,
  ): number | null {
    if (candidates.length === 0) return null;

    /**
     * True when some entry with this key already existed before this batch —
     * i.e. it has a position in `snapshot` to be adjacent (or not) to.
     * Entries created earlier in THIS batch are deliberately excluded: they
     * have no accumulated position yet, so they cannot corroborate or refute
     * anything about the frame we are reading.
     */
    const isEvidence = (key: string | null): boolean => {
      if (key === null) return false;
      const ids = byKey.get(key);
      if (!ids) return false;
      for (const id of ids) if (positionOf.has(id)) return true;
      return false;
    };

    const prevKey = isEvidence(prevRaw) ? prevRaw : null;
    const nextKey = isEvidence(nextRaw) ? nextRaw : null;

    let inconclusive: number | null = null;

    for (const candidate of candidates) {
      const pos = positionOf.get(candidate);
      if (pos === undefined) {
        // Created in this very batch — nothing accumulated to compare against.
        inconclusive = candidate;
        continue;
      }

      let comparable = false;

      if (prevKey !== null) {
        for (let d = 1; d <= ADJACENCY_WINDOW; d += 1) {
          const neighborId = snapshot[pos - d];
          if (neighborId === undefined) break;
          comparable = true;
          if (keyOf(neighborId) === prevKey) return candidate;
        }
      }
      if (nextKey !== null) {
        for (let d = 1; d <= ADJACENCY_WINDOW; d += 1) {
          const neighborId = snapshot[pos + d];
          if (neighborId === undefined) break;
          comparable = true;
          if (keyOf(neighborId) === nextKey) return candidate;
        }
      }

      if (!comparable) inconclusive = candidate;
    }

    // No candidate was confirmed. If any of them had nothing to compare
    // against, the evidence is absent/inconclusive → collapse. Otherwise every
    // candidate was actively contradicted → genuine duplicate.
    //
    // ...unless the order the contradiction was read against is no longer
    // maintained, in which case there is no contradiction to be had — only an
    // unreliable frame. Collapse into the most recent candidate instead.
    if (edgesSaturated) return inconclusive ?? candidates[candidates.length - 1]!;
    return inconclusive;
  }

  /**
   * Drop every candidate that CONTAINS another candidate — a container of turns
   * is not a turn (CR-01; see the nesting guard in the file header).
   *
   * `querySelectorAll` yields DOCUMENT ORDER, so a single pass with a stack of
   * still-open ancestors settles this in O(n) amortized `contains` calls rather
   * than the O(n²) of comparing every pair. That matters: `MAX_TURN_SCAN` is
   * 2000, and the pairwise form would be four million DOM calls per batch on a
   * page that is already hostile enough to have mounted 2000 matches.
   */
  function nestedContainers(candidates: readonly Element[]): Set<Element> {
    const containers = new Set<Element>();
    if (candidates.length < 2) return containers;

    const open: Element[] = [];
    for (const el of candidates) {
      while (open.length > 0 && !open[open.length - 1]!.contains(el)) open.pop();
      const ancestor = open[open.length - 1];
      if (ancestor !== undefined) containers.add(ancestor);
      open.push(el);
    }
    nestedRejected += containers.size;
    return containers;
  }

  function rejectNested(candidates: readonly Element[]): Element[] {
    const containers = nestedContainers(candidates);
    if (containers.size === 0) return candidates.slice();
    return candidates.filter((el) => !containers.has(el));
  }

  /**
   * THE identity + precedence engine. One implementation, two callers.
   *
   * `mounted` is an ordered run of turn elements; `groupOf` says which
   * OBSERVATION each one came from. Two elements in the same group were seen
   * beside each other, so their DOM order is precedence evidence and their keys
   * are neighbour evidence. Two elements in different groups were not, so
   * neither applies and no edge is recorded between them — a guessed edge is
   * exactly the false adjacency that welded a live clip's head to its tail.
   *
   * `groupOf === null` means "one group", which is what a DOM census is.
   *
   * Returns the resolved entry id per index (null where saturation stopped us),
   * so a caller with adjacency evidence of its own — mutation-time siblings —
   * can turn it into edges.
   */
  function ingest(
    mounted: readonly Element[],
    groupOf: readonly number[] | null,
  ): (number | null)[] {
    const resolved: (number | null)[] = new Array(mounted.length).fill(null);
    if (mounted.length === 0) return resolved;

    const sameGroup = (a: number, b: number): boolean =>
      groupOf === null || groupOf[a] === groupOf[b];

    // Order as it stood BEFORE this batch — the frame the neighbor evidence is
    // read against. Recomputed once per batch, never per element.
    const snapshot = orderOf();
    const positionOf = new Map<number, number>();
    for (let i = 0; i < snapshot.length; i += 1) positionOf.set(snapshot[i]!, i);

    /** Entry id → the element in THIS batch that resolved to it. */
    const claimedBy = new Map<number, Element>();
    const keyCache: (string | null)[] = new Array(mounted.length).fill(null);
    const textCache: (string | null)[] = new Array(mounted.length).fill(null);

    const textAt = (index: number): string => {
      const cached = textCache[index] ?? null;
      if (cached !== null) return cached;
      const text = normalizeTurnText(mounted[index]!.textContent);
      textCache[index] = text;
      return text;
    };
    const keyAt = (index: number): string => {
      const cached = keyCache[index] ?? null;
      if (cached !== null) return cached;
      const key = turnContentKey(mounted[index]!, { roleSelectors });
      keyCache[index] = key;
      return key;
    };

    // (a) WeakMap fast path — an element we already know IS its entry. No
    // hashing, no candidate search, no neighbor analysis (T-07.1-01).
    for (let i = 0; i < mounted.length; i += 1) {
      const known = tagged.get(mounted[i]!);
      if (known === undefined || !entries.has(known)) continue;
      resolved[i] = known;
      claimedBy.set(known, mounted[i]!);
      // Streaming / in-place edits: re-clone only when the text actually moved.
      const entry = entries.get(known)!;
      const text = textAt(i);
      if (text !== entry.text) refreshEntry(known, mounted[i]!, keyAt(i), text);
    }

    // (b)/(c) Everything else, left to right.
    for (let i = 0; i < mounted.length; i += 1) {
      if (resolved[i] !== null) continue;
      const el = mounted[i]!;
      const key = keyAt(i);

      // Two LIVE elements can never be the same turn: eliminate any entry
      // already claimed in this batch before weighing anything else.
      //
      // "Live" is the whole of it. A claimant that has already left the
      // document is not a second copy of this turn, it is THIS turn, seen
      // earlier in the same batch and evicted since — which is the ordinary
      // case on a fast scroll and must collapse rather than fork.
      const bucket = byKey.get(key) ?? [];
      const candidates: number[] = [];
      for (const id of bucket) {
        if (isLiveElement(claimedBy.get(id))) continue;
        candidates.push(id);
      }

      const prevRaw = i > 0 && sameGroup(i - 1, i) ? keyAt(i - 1) : null;
      const nextRaw =
        i + 1 < mounted.length && sameGroup(i, i + 1) ? keyAt(i + 1) : null;

      const chosen = disambiguate(
        prevRaw,
        nextRaw,
        candidates,
        snapshot,
        positionOf,
      );

      if (chosen !== null) {
        tagged.set(el, chosen);
        resolved[i] = chosen;
        claimedBy.set(chosen, el);
        refreshEntry(chosen, el, key, textAt(i));
        continue;
      }

      const created = createEntry(el, key, textAt(i));
      if (created === null) break; // saturated — stop growing, keep what we have
      tagged.set(el, created);
      resolved[i] = created;
      claimedBy.set(created, el);
    }

    // Precedence edges from this batch's DOM order — the raw material the
    // conversation order is reconstructed from.
    for (let i = 0; i + 1 < mounted.length; i += 1) {
      if (!sameGroup(i, i + 1)) continue;
      const from = resolved[i] ?? null;
      const to = resolved[i + 1] ?? null;
      if (from === null || to === null) continue;
      addEdge(from, to);
    }

    return resolved;
  }

  function scan(): number {
    const doc = env.doc;
    const before = entries.size;

    // Indexed off the NodeList under a hard cap: a page with 200k matches must
    // not get us to allocate a 200k-element array before the cap applies (WR-02).
    const found = safeQueryList(doc, config.turnSelector);
    const inspect = Math.min(found?.length ?? 0, MAX_TURN_INSPECT);
    const candidates: Element[] = [];
    for (let i = 0; i < inspect && candidates.length < MAX_TURN_SCAN; i += 1) {
      const el = found![i];
      if (!el) continue;
      // Our own recovered clones are output, not page content.
      if (el.hasAttribute(RECOVERED_TURN_ATTR)) continue;
      candidates.push(el);
    }
    // A wrapper must never become a turn, whatever the site config says.
    const mounted = rejectNested(candidates);
    if (mounted.length === 0) return entries.size;

    const resolved = ingest(mounted, null);

    // LIVE-10 — COVERAGE. This is a CENSUS: `mounted` is everything the page
    // currently holds. Two censuses in a row that share no turn cannot both be
    // adjacent stretches of one thread, so the user scrolled past content
    // nobody ever saw.
    const census = new Set<number>();
    for (const id of resolved) if (id !== null) census.add(id);
    if (census.size > 0) {
      if (lastCensus !== null) {
        let overlaps = false;
        for (const id of census) {
          if (lastCensus.has(id)) {
            overlaps = true;
            break;
          }
        }
        if (!overlaps) {
          jumps += 1;
          if (jumpBoundaries.length < MAX_JUMP_BOUNDARIES) {
            jumpBoundaries.push({ before: lastCensus, after: census });
          }
          invalidateOrder(); // the junction count reads the boundaries
        }
      }
      lastCensus = census;
    }

    if (entries.size !== before) notify();
    return entries.size;
  }

  /**
   * Resolve a mutation-time sibling to a turn we already know (LIVE-09).
   *
   * The sibling recorded beside an added subtree is usually a wrapper rather
   * than a turn, so this looks at the node itself and then INSIDE it, taking
   * the match nearest the boundary — the last turn in a left-hand sibling, the
   * first in a right-hand one.
   *
   * Returns null unless the element is one we have already tagged. An untagged
   * element tells us nothing: it may be a turn we have never seen, in which case
   * an edge to it would be an invention. NO EDGE IS THE ANSWER when the evidence
   * is absent, and the whole point of this plan is that a guessed adjacency is
   * worse than a missing one.
   */
  function resolveSiblingTurn(
    node: Node | null | undefined,
    side: 'last' | 'first',
  ): number | null {
    if (!node || node.nodeType !== ELEMENT_NODE) return null;
    const el = node as Element;
    const direct = tagged.get(el);
    if (direct !== undefined && entries.has(direct)) return direct;

    const inner = safeQueryList(el, config.turnSelector);
    const length = Math.min(inner?.length ?? 0, MAX_TURN_SCAN);
    if (length === 0) return null;
    if (side === 'first') {
      for (let i = 0; i < length; i += 1) {
        const found = inner![i];
        if (!found) continue;
        const id = tagged.get(found);
        if (id !== undefined && entries.has(id)) return id;
      }
      return null;
    }
    for (let i = length - 1; i >= 0; i -= 1) {
      const found = inner![i];
      if (!found) continue;
      const id = tagged.get(found);
      if (id !== undefined && entries.has(id)) return id;
    }
    return null;
  }

  /**
   * Census the turns a batch of mutation records carries (LIVE-09).
   *
   * WHY THIS EXISTS. `attach()` used to wire the observer as
   * `new Observer(() => { scan(); })` — the callback threw its records away and
   * asked the CURRENT DOM instead. Observer callbacks arrive as batched
   * microtasks and claude.ai evicts hard, so a turn that mounts and unmounts
   * inside one batch is already gone from the document by the time `scan()`
   * looks. It was in `record.addedNodes` the whole time. Measured 2026-08-28: a
   * FAST scroll of a 24-turn thread produced a 5-turn file.
   *
   * The added NODE is often not the turn — React mounts a chunk wrapper with
   * several turns inside it — so both the node and its matching descendants are
   * candidates, and the nesting guard settles which of them is a turn.
   *
   * BOUNDED exactly like `scan()` (T-07.1-35): records, inspected nodes and
   * retained candidates all have caps, and `maxEntries` / `maxEdges` still
   * apply underneath.
   */
  function ingestRecords(records: ArrayLike<TurnMutationRecord>): number {
    const before = entries.size;
    const recordCount = Math.min(records.length ?? 0, MAX_MUTATION_RECORDS);
    if (recordCount === 0) return entries.size;

    const candidates: Element[] = [];
    const candidateGroup: number[] = [];
    const seen = new Set<Element>();
    let inspected = 0;

    const consider = (el: Element, group: number): void => {
      // Our own recovered clones are output, not page content.
      if (el.hasAttribute(RECOVERED_TURN_ATTR)) return;
      // The same element can be carried by two records in one batch; two
      // occurrences would claim each other's entry and fork a duplicate.
      if (seen.has(el)) return;
      seen.add(el);
      candidates.push(el);
      candidateGroup.push(group);
    };

    for (let r = 0; r < recordCount; r += 1) {
      if (candidates.length >= MAX_TURN_SCAN || inspected >= MAX_TURN_INSPECT) {
        break;
      }
      const record = records[r];
      const added = record?.addedNodes;
      const addedCount = added?.length ?? 0;
      for (let n = 0; n < addedCount; n += 1) {
        if (candidates.length >= MAX_TURN_SCAN || inspected >= MAX_TURN_INSPECT) {
          break;
        }
        const node = added![n];
        if (!node || node.nodeType !== ELEMENT_NODE) continue;
        const el = node as Element;
        inspected += 1;
        // Self first, then descendants: `nestedContainers` reads DOCUMENT
        // ORDER, and an added node that is itself a turn precedes its own.
        if (safeMatches(el, config.turnSelector)) consider(el, r);
        const inner = safeQueryList(el, config.turnSelector);
        const innerCount = inner?.length ?? 0;
        for (let i = 0; i < innerCount; i += 1) {
          if (
            candidates.length >= MAX_TURN_SCAN ||
            inspected >= MAX_TURN_INSPECT
          ) {
            break;
          }
          const found = inner![i];
          if (!found) continue;
          inspected += 1;
          consider(found, r);
        }
      }
    }

    if (candidates.length === 0) return entries.size;

    // A wrapper must never become a turn, whatever the site config says — the
    // guard applies to record-sourced candidates exactly as to DOM-sourced ones.
    const containers = nestedContainers(candidates);
    const mounted: Element[] = [];
    const groupOf: number[] = [];
    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i]!;
      if (containers.has(el)) continue;
      mounted.push(el);
      groupOf.push(candidateGroup[i]!);
    }
    if (mounted.length === 0) return entries.size;

    const resolved = ingest(mounted, groupOf);

    // ACROSS records, the only adjacency that survives an eviction is the one
    // the record itself captured. Use it where the sibling resolves to a turn
    // we know; where it does not, record NOTHING.
    let cursor = 0;
    while (cursor < mounted.length) {
      const group = groupOf[cursor]!;
      let end = cursor;
      while (end + 1 < mounted.length && groupOf[end + 1] === group) end += 1;

      const record = records[group];
      const head = resolved[cursor] ?? null;
      const tail = resolved[end] ?? null;
      if (head !== null) {
        const before_ = resolveSiblingTurn(record?.previousSibling, 'last');
        if (before_ !== null) addEdge(before_, head);
      }
      if (tail !== null) {
        const after = resolveSiblingTurn(record?.nextSibling, 'first');
        if (after !== null) addEdge(tail, after);
      }
      cursor = end + 1;
    }

    if (entries.size !== before) notify();
    return entries.size;
  }

  /**
   * Put every accumulated turn the page has since unmounted back into the DOM,
   * in conversation order, so `serializeDom()` sees the whole thread.
   *
   * INSERT-ONLY (T-07.1-02). Anchors on the previous live turn when there is
   * one, and on the NEXT live turn when there is not — the second anchor is
   * load-bearing on chatgpt.com, which prepends older chunks ABOVE the mounted
   * window, so the turns being recovered belong before everything that is live.
   *
   * Idempotent: turns recovered by an earlier call are recognised by
   * RECOVERED_TURN_ATTR + content key and reused as anchors instead of being
   * inserted twice.
   */
  function reinsert(target: Document = env.doc): number {
    scan();

    const ordered = orderOf();
    if (ordered.length === 0) return 0;

    // LIVE-08 — PURGE BEFORE REBUILDING. Re-insertion is AUTHORITATIVE: the DOM
    // it leaves behind must match `ordered`, and the only way to guarantee that
    // is to start from a page with none of our nodes in it.
    //
    // What this replaces, measured on a live claude.ai clip 2026-08-28: the old
    // code ADOPTED a pre-existing recovered clone as its anchor
    // (`anchorEl = spares.shift(); continue;`) and never repositioned it. Two
    // faults compounded. Clones survived the previous clip — so a second clip
    // found 19 of them already in the page. And because adoption preserves
    // whatever position a clone already had, the previous clip's arrangement
    // was inherited wholesale and then built around.
    //
    // The measurement that isolated it: `recovered=0 liveAnchors=5
    // domMatches=24` — this call inserted NOTHING, yet the document held 19
    // recovered clones in an order that ran backwards in blocks, while the
    // accumulator's own order was provably correct both before and after the
    // sweep. Three completeness gates were built on the assumption that the
    // ORDER was wrong. It never was; nothing reconciled the DOM to it.
    //
    // Purging is cheap (bounded by the nodes we ourselves inserted) and makes
    // the function idempotent: calling it twice leaves the same DOM, which the
    // adoption path could not promise.
    removeReinserted(target);

    // LIVE-11 — DECLARE A PARTIAL IN THE FILE, not only on the banner.
    //
    // Placed above the whole thread and marked like every other node capture
    // inserts, so `removeReinserted()` takes it away again with the clones and
    // the user's page is left as we found it (WR-03). Insert it FIRST: the
    // clones below anchor on live turns, so anything inserted before the first
    // one stays above them.
    if (partialNotice) {
      try {
        // A blockquote, not a bare paragraph: extraction scores a short
        // standalone paragraph as boilerplate and can drop it, and a
        // declaration that gets dropped is the silence this exists to end.
        // Turndown renders it as `> …`, which also reads as an aside rather
        // than as part of the conversation.
        const notice = target.createElement('blockquote');
        notice.setAttribute(RECOVERED_TURN_ATTR, '');
        const line = target.createElement('p');
        // textContent, never innerHTML: no markup is ever assembled from a
        // string in this file (T-07.1-02).
        line.textContent = partialNotice;
        notice.appendChild(line);
        const firstTurn = safeQuery(target, config.turnSelector);
        if (firstTurn?.parentNode) {
          firstTurn.parentNode.insertBefore(notice, firstTurn);
        } else {
          target.body?.appendChild(notice);
        }
      } catch {
        /* a declaration we could not place must never fail the clip */
      }
    }

    const liveByEntry = new Map<number, Element>();
    for (const el of safeQueryAll(target, config.turnSelector)) {
      if (el.hasAttribute(RECOVERED_TURN_ATTR)) continue;
      const id = tagged.get(el);
      if (id !== undefined && entries.has(id) && !liveByEntry.has(id)) {
        liveByEntry.set(id, el);
      }
    }

    const liveEls: (Element | null)[] = ordered.map(
      (id) => liveByEntry.get(id) ?? null,
    );

    let anchorEl: Element | null = null;
    let recovered = 0;

    for (let i = 0; i < ordered.length; i += 1) {
      const live = liveEls[i];
      if (live) {
        anchorEl = live;
        continue;
      }
      const entry = entries.get(ordered[i]!);
      if (!entry) continue;

      const clone = entry.clone.cloneNode(true) as Element;
      clone.setAttribute(RECOVERED_TURN_ATTR, '');
      try {
        if (anchorEl?.parentNode) {
          anchorEl.parentNode.insertBefore(clone, anchorEl.nextSibling);
        } else {
          let nextLive: Element | null = null;
          for (let j = i + 1; j < ordered.length; j += 1) {
            const candidate = liveEls[j];
            if (candidate) {
              nextLive = candidate;
              break;
            }
          }
          if (nextLive?.parentNode) {
            nextLive.parentNode.insertBefore(clone, nextLive);
          } else {
            const first = safeQuery(target, config.turnSelector);
            if (first?.parentNode) first.parentNode.insertBefore(clone, first);
            else target.body?.appendChild(clone);
          }
        }
      } catch {
        continue; // a detached or hostile node must not abort the clip
      }
      anchorEl = clone;
      recovered += 1;
    }

    return recovered;
  }

  /**
   * Take our own clones back out (WR-03).
   *
   * Scoped by the `RECOVERED_TURN_ATTR` marker, which ONLY appears on nodes
   * capture inserted — `reinsert()` sets it here and `reinsertMissingTurns()`
   * sets it in the D-45 sweep. Both are ours and both were being left behind, so
   * both are cleaned up. A live page node has no way to acquire the marker, so
   * this cannot delete the user's content.
   *
   * Cheap to undo: `reinsert()` re-materialises every clone from the retained
   * entries, so removing them costs nothing but the next insert.
   */
  function removeReinserted(target: Document = env.doc): number {
    let removed = 0;
    for (const el of safeQueryAll(target, `[${RECOVERED_TURN_ATTR}]`)) {
      // A clone nested inside an already-removed clone is gone with its parent.
      if (!el.isConnected) continue;
      try {
        el.remove();
        removed += 1;
      } catch {
        /* a detached or hostile node must not abort the clip */
      }
    }
    return removed;
  }

  /**
   * Insert, extract, remove — with the removal in a `finally`.
   *
   * The `finally` is the whole point. WR-03 was not "we forgot to clean up", it
   * was "cleanup only existed on the happy path", and a clip that throws is
   * exactly when the user is most likely to still be looking at the page.
   */
  async function withReinserted<T>(
    run: () => T | Promise<T>,
    target: Document = env.doc,
  ): Promise<T> {
    try {
      reinsert(target);
      return await run();
    } finally {
      removeReinserted(target);
    }
  }

  /**
   * Where to watch. The conversation container when the site config names one
   * that actually holds turns (bounded work, T-07.1-01), the first turn's
   * parent when every selector has rotted, `body` as the last resort.
   */
  function resolveObserveRoot(): Node | null {
    const doc = env.doc;
    for (const selector of config.containerSelectors ?? []) {
      const el = safeQuery(doc, selector);
      if (el && safeQuery(el, config.turnSelector)) return el;
    }
    const firstTurn = safeQuery(doc, config.turnSelector);
    if (firstTurn?.parentElement) return firstTurn.parentElement;
    return doc.body ?? doc.documentElement ?? null;
  }

  function attach(): void {
    if (saturated || observer) return;
    const view = env.doc.defaultView;
    const Observer = view?.MutationObserver;
    if (typeof Observer !== 'function') return; // manual scan() still works
    const root = resolveObserveRoot();
    if (!root) return;
    try {
      // LIVE-09 — READ THE RECORDS FIRST, then the DOM.
      //
      // The records hold turns the document may no longer have; the DOM holds
      // turns no record in this batch mentioned. Both are needed, and the
      // records go first so discovery ids follow the order things actually
      // mounted rather than the order they happened to survive in.
      const created = new Observer((records) => {
        ingestRecords(records);
        scan();
      });
      created.observe(root, { childList: true, subtree: true });
      observer = created;
      observeRoot = root;
    } catch {
      observer = null;
      observeRoot = null;
    }
  }

  function detach(): void {
    if (!observer) return;
    try {
      observer.disconnect();
    } catch {
      /* already gone */
    }
    observer = null;
    observeRoot = null;
  }

  return {
    start(): void {
      if (running) {
        // Re-attach if the SPA replaced the container we were watching.
        if (!saturated && observeRoot && !(observeRoot as Element).isConnected) {
          detach();
          attach();
        }
        return;
      }
      running = true;
      scan();
      attach();
    },
    stop(): void {
      running = false;
      detach();
    },
    size: () => entries.size,
    entries: () =>
      orderOf()
        .map((id) => entries.get(id))
        .filter((entry): entry is MutableEntry => entry !== undefined),
    scan(): number {
      // A container swap makes the old observer deaf; notice it here, where we
      // are already touching the DOM, rather than adding a timer.
      if (
        running &&
        !saturated &&
        observeRoot !== null &&
        !(observeRoot as Element).isConnected
      ) {
        detach();
        attach();
      }
      return scan();
    },
    ingestRecords,
    setPartialNotice(text: string | null): void {
      const trimmed = typeof text === 'string' ? text.trim() : '';
      partialNotice = trimmed.length > 0 ? trimmed : null;
    },
    reinsert,
    removeReinserted,
    withReinserted,
    onChange(cb: (size: number) => void): () => void {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    isSaturated: () => saturated,
    isRunning: () => running,
    stats: (): TurnAccumulatorStats => ({
      entries: entries.size,
      nestedRejected,
      edges: edgeCount,
      saturated,
      edgesSaturated,
      componentCount: componentCountOf(),
      unjustifiedJunctions: unjustifiedJunctionsOf(),
      jumps,
      orderAmbiguous: orderAmbiguousOf(),
    }),
  };
}
